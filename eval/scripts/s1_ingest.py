#!/usr/bin/env python3
"""S1 入库（评测合同）：traditional-rag 走 /files 平台文件库，graph-rag 直连模块路径。

用法（项目根目录）：
  EVAL_ADMIN_PASSWORD=<admin密码> python eval/scripts/s1_ingest.py --phase both

- admin 密码仅经环境变量传入，不落盘。
- 按 upload_manifest.csv 串行入库 40 份：
  traditional：upload_as_account 分身份上传 /files（visibility 三档）→ admin process → complete；
  graph：company→public 源、team→team-<team_id> 源（admin 幂等建）、private→demo_wang 私有源；
         21 份 docx/pdf 上传 md_mirror 镜像，19 份原生直灌。
- 逐份核对平台侧归属（source kind/team ↔ manifest），产出 owner-mismatch 清单。
- 交付：eval/runs/ingest-report.json。
"""
import argparse
import csv
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

BASE = os.environ.get("FF_SMOKE_BASE_URL", "http://127.0.0.1:3001")
ADMIN_USERNAME = os.environ.get("EVAL_ADMIN_USERNAME", "admin")
DEMO_PASSWORD = "demo123456"  # seed 默认（见 eval/docs/api-map.md §0）

TEAM_MAP = {"默认": "default-team", "人事部": "default-team", "销售": "sales", "产品": "product"}
TEAM_SOURCE_NAMES = {"sales": "销售团队图谱", "product": "产品团队图谱", "default-team": "默认团队图谱"}
NATIVE_EXT = {".md", ".txt", ".csv", ".xlsx"}

MANIFEST = "corpus/index/upload_manifest.csv"
OUT_REPORT = "eval/runs/ingest-report.json"


def call(method, path, token=None, json_body=None, multipart=None, timeout=180):
    url = BASE + path
    headers = {}
    if token:
        headers["Authorization"] = "Bearer " + token
    data = None
    if multipart is not None:
        data, ct = multipart
        headers["Content-Type"] = ct
    elif json_body is not None:
        data = json.dumps(json_body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            try:
                return r.status, json.loads(raw)
            except Exception:
                return r.status, raw.decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, raw.decode("utf-8", "replace")
    except Exception as e:
        return None, f"{type(e).__name__}: {e}"


def login(username, password):
    st, b = call("POST", "/auth/login", json_body={"username": username, "password": password})
    if st == 200 and isinstance(b, dict) and b.get("token"):
        return b["token"]
    raise RuntimeError(f"login {username} failed: HTTP {st} {str(b)[:200]}")


def build_multipart(fields, file_bytes, filename_utf8):
    boundary = uuid.uuid4().hex
    out = bytearray()
    for k, v in fields.items():
        out += f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode("utf-8")
    # 实测(Hono undici / FastAPI python-multipart)：filename* 被忽略、ascii 兜底名会落库。
    # 裸 UTF-8 filename= 两模块均正确解析中文名。
    out += (
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; '
        f'filename="{filename_utf8}"\r\n'
        f"Content-Type: application/octet-stream\r\n\r\n"
    ).encode("utf-8")
    out += file_bytes
    out += f"\r\n--{boundary}--\r\n".encode("ascii")
    return bytes(out), f"multipart/form-data; boundary={boundary}"


def qid(x):
    return urllib.parse.quote(str(x), safe="")


def list_entries(b):
    if isinstance(b, dict):
        for key in ("sources", "documents", "files"):
            if isinstance(b.get(key), list):
                return b[key]
    if isinstance(b, list):
        return b
    return []


# ---------------------------------------------------------------- cleanup

def phase_cleanup(admin_tok):
    out = {"files": [], "traditional_docs": [], "graph_docs": [], "graph_team_sources": []}
    st, b = call("GET", "/files", admin_tok)
    for f in list_entries(b):
        st2, b2 = call("DELETE", f"/files/{qid(f.get('id'))}", admin_tok)
        out["files"].append({"name": f.get("name"), "ok": st2 in (200, 204), "http": st2})
        print(f"  del file {f.get('name')}: HTTP {st2}")
    for mod in ("traditional", "graph"):
        st, b = call("GET", f"/{mod}/documents", admin_tok)
        for d in list_entries(b):
            if d.get("status") == "archived":
                continue
            st2, b2 = call("DELETE", f"/{mod}/documents/{qid(d.get('id'))}?purge=true", admin_tok)
            out[f"{mod}_docs"].append({"name": d.get("original_filename") or d.get("id"), "ok": st2 in (200, 204), "http": st2})
            print(f"  del {mod} doc {d.get('original_filename') or d.get('id')}: HTTP {st2}")
    st, b = call("GET", "/graph/sources", admin_tok)
    for s in list_entries(b):
        if s.get("kind") == "team":
            st2, b2 = call("DELETE", f"/graph/sources/{qid(s.get('id'))}", admin_tok)
            out["graph_team_sources"].append({"id": s.get("id"), "team_id": s.get("team_id"), "ok": st2 in (200, 204), "http": st2})
            print(f"  del graph team source {s.get('team_id')} ({s.get('id')}): HTTP {st2}")
    return out


def zero_state(admin_tok):
    counts = {}
    for path in ("/files", "/traditional/documents", "/graph/documents"):
        st, b = call("GET", path, admin_tok)
        counts[path] = len(list_entries(b))
    return counts


# ---------------------------------------------------------------- traditional

def ingest_traditional(rows, tokens, admin_tok):
    records = {}
    for i, row in enumerate(rows, 1):
        rec = {"doc_id": row["doc_id"], "filename": row["filename"], "visibility": row["visibility"],
               "upload_as_account": row["upload_as_account"], "status": "pending", "detail": ""}
        try:
            tok = tokens[row["upload_as_account"]]
            fpath = os.path.join("corpus", row["dept"], row["filename"])
            with open(fpath, "rb") as fh:
                data = fh.read()
            st, b = call("POST", "/files", tok, multipart=build_multipart({"visibility": row["visibility"]}, data, row["filename"]), timeout=120)
            if st not in (200, 201) or not isinstance(b, dict) or not b.get("file"):
                raise RuntimeError(f"upload HTTP {st} {str(b)[:200]}")
            f = b["file"]
            rec["file_id"] = f.get("id")
            rec["module_document_id"] = f.get("module_document_id")
            rec["visibility_echo"] = f.get("visibility")
            if rec["visibility_echo"] != row["visibility"]:
                rec["detail"] += f"visibility echo {rec['visibility_echo']} != {row['visibility']}; "
            st, b = call("POST", f"/files/{qid(rec['file_id'])}/process", admin_tok, json_body={"engine": "traditional"}, timeout=120)
            if st not in (200, 201):
                raise RuntimeError(f"process HTTP {st} {str(b)[:200]}")
            deadline = time.time() + 150
            status = None
            while time.time() < deadline:
                st, b = call("GET", f"/traditional/documents/{qid(rec['module_document_id'])}", admin_tok)
                doc = b.get("document", b) if isinstance(b, dict) else {}
                status = doc.get("status")
                if status in ("awaiting_review", "ready"):
                    break
                if status in ("failed", "rejected"):
                    raise RuntimeError(f"doc status {status}")
                time.sleep(2)
            if status not in ("awaiting_review", "ready"):
                raise RuntimeError(f"process timeout, last status {status}")
            st, b = call("POST", f"/files/{qid(rec['file_id'])}/complete", admin_tok, timeout=120)
            if st not in (200, 201) or not isinstance(b, dict) or not b.get("file"):
                raise RuntimeError(f"complete HTTP {st} {str(b)[:200]}")
            review = b["file"].get("review_status")
            rec["review_status"] = review
            if review != "ready":
                raise RuntimeError(f"review_status {review}")
            rec["status"] = "ready"
        except Exception as e:
            rec["status"] = "failed"
            rec["detail"] = (rec["detail"] or "") + str(e)[:300]
        records[row["doc_id"] + "@" + row["filename"]] = rec
        print(f"[trad {i}/40] {row['doc_id']} {rec['status']}" + (f" — {rec['detail']}" if rec["status"] != "ready" else ""))
    return records


# ---------------------------------------------------------------- graph

def ensure_graph_sources(admin_tok):
    st, b = call("GET", "/graph/sources", admin_tok)
    sources = list_entries(b)
    pub = next((s for s in sources if s.get("kind") == "public"), None)
    if pub is None:
        st, b = call("POST", "/graph/sources", admin_tok, json_body={"kind": "public", "name": "公司知识图谱空间"})
        if st not in (200, 201) or not isinstance(b, dict) or not b.get("source"):
            raise RuntimeError(f"create graph public source failed: HTTP {st} {str(b)[:200]}")
        pub = b["source"]
        print(f"  graph public source created: {pub.get('id')}")
    else:
        print(f"  graph public source exists: {pub.get('id')}")
    team_srcs = {}
    for team_id, name in TEAM_SOURCE_NAMES.items():
        existing = next((s for s in sources if s.get("kind") == "team" and s.get("team_id") == team_id), None)
        if existing is not None:
            team_srcs[team_id] = existing
            print(f"  graph team source {team_id} exists: {existing.get('id')}")
            continue
        st, b = call("POST", "/graph/sources", admin_tok, json_body={"kind": "team", "name": name, "team_id": team_id})
        if st not in (200, 201) or not isinstance(b, dict) or not b.get("source"):
            raise RuntimeError(f"create graph team source {team_id} failed: HTTP {st} {str(b)[:200]}")
        team_srcs[team_id] = b["source"]
        print(f"  graph team source {team_id} created: {b['source'].get('id')}")
    return pub, team_srcs


def ingest_graph(rows, admin_tok, wang_tok, pub_src, team_srcs):
    st, b = call("GET", "/graph/sources", wang_tok)
    priv = next((s for s in list_entries(b) if s.get("kind") == "private"), None)
    if priv is None:
        raise RuntimeError("demo_wang private graph source not found (GET /graph/sources should auto-create)")
    print(f"  graph private source (demo_wang): {priv.get('id')}")
    records = {}
    for i, row in enumerate(rows, 1):
        rec = {"doc_id": row["doc_id"], "filename": row["filename"], "visibility": row["visibility"],
               "status": "pending", "detail": ""}
        try:
            if row["mirror_of"]:
                fpath = os.path.join("corpus", row["mirror_of"].replace("/", os.sep))
                rec["path"] = "mirror"
                rec["mirror_of"] = row["mirror_of"]
            else:
                fpath = os.path.join("corpus", row["dept"], row["filename"])
                rec["path"] = "native"
            with open(fpath, "rb") as fh:
                data = fh.read()
            if row["visibility"] == "company":
                src_id, tok = pub_src["id"], admin_tok
            elif row["visibility"] == "team":
                src_id, tok = team_srcs[TEAM_MAP[row["owner_team"]]]["id"], admin_tok
            else:
                src_id, tok = priv["id"], wang_tok
            rec["target_source_id"] = src_id
            st, b = call("POST", "/graph/documents/upload", tok,
                         multipart=build_multipart({"source_id": src_id}, data, os.path.basename(fpath)), timeout=120)
            if st not in (200, 201) or not isinstance(b, dict) or not b.get("document"):
                raise RuntimeError(f"upload HTTP {st} {str(b)[:200]}")
            doc = b["document"]
            rec["document_id"] = doc.get("id")
            rec["file_type"] = doc.get("file_type")
            deadline = time.time() + 240
            status = doc.get("status")
            while status not in ("ready", "failed"):
                if time.time() > deadline:
                    raise RuntimeError(f"ingest timeout, last status {status}")
                time.sleep(3)
                st, b = call("GET", f"/graph/documents/{qid(rec['document_id'])}", admin_tok)
                d2 = b.get("document", b) if isinstance(b, dict) else {}
                status = d2.get("status")
            if status != "ready":
                raise RuntimeError(f"doc status {status}")
            rec["status"] = "ready"
        except Exception as e:
            rec["status"] = "failed"
            rec["detail"] = (rec["detail"] or "") + str(e)[:300]
        records[row["doc_id"] + "@" + row["filename"]] = rec
        print(f"[graph {i}/40] {row['doc_id']} ({rec['path']}) {rec['status']}" + (f" — {rec['detail']}" if rec["status"] != "ready" else ""))
    return records


# ---------------------------------------------------------------- verify + report

def expected_source(visibility, owner_team):
    if visibility == "company":
        return {"kind": "public"}
    if visibility == "team":
        return {"kind": "team", "team_id": TEAM_MAP[owner_team]}
    return {"kind": "private", "owner": "demo_wang"}


def src_team_id(s):
    if s.get("team_id"):
        return s["team_id"]
    # traditional team source 无 team_id 字段：id="team-default-team" / name="team/default-team"
    m = re.search(r"team[-/]([\w-]+)", s.get("id", "") or "")
    if m:
        return m.group(1)
    m = re.search(r"team[-/]([\w-]+)", s.get("name", "") or "")
    return m.group(1) if m else None


def verify(rows, trad_records, graph_records, admin_tok):
    mismatch = []
    # traditional
    st, b = call("GET", "/traditional/sources", admin_tok)
    t_sources = {s.get("id"): s for s in list_entries(b)}
    st, b = call("GET", "/traditional/documents", admin_tok)
    t_docs = {d.get("id"): d for d in list_entries(b)}
    for row in rows:
        key = row["doc_id"] + "@" + row["filename"]
        rec = trad_records[key]
        exp = expected_source(row["visibility"], row["owner_team"])
        if rec["status"] != "ready":
            mismatch.append({"chain": "traditional", "doc_id": row["doc_id"], "kind": "not-ready", "detail": rec["detail"]})
            continue
        doc = t_docs.get(rec.get("module_document_id"))
        if doc is None:
            mismatch.append({"chain": "traditional", "doc_id": row["doc_id"], "kind": "doc-missing", "detail": "module doc not in list"})
            rec["owner_ok"] = False
            continue
        rec["final_status"] = doc.get("status")
        rec["final_file_type"] = doc.get("file_type")
        src = t_sources.get(doc.get("source_id"), {})
        rec["source_id"] = doc.get("source_id")
        rec["source_kind"] = src.get("kind")
        rec["source_name"] = src.get("name")
        rec["source_team"] = src_team_id(src)
        ok, why = True, []
        if src.get("kind") != exp["kind"]:
            ok = False
            why.append(f"kind {src.get('kind')} != {exp['kind']}")
        if exp["kind"] == "team" and src_team_id(src) != exp["team_id"]:
            ok = False
            why.append(f"team {src_team_id(src)} != {exp['team_id']}")
        if exp["kind"] == "private":
            owner = src.get("owner") or src.get("owner_account") or (re.sub(r"^user/", "", src.get("name", "")) if src.get("name", "").startswith("user/") else None)
            rec["source_owner"] = owner
            if owner and owner != "demo_wang":
                ok = False
                why.append(f"owner {owner} != demo_wang")
        if doc.get("status") != "ready":
            ok = False
            why.append(f"doc status {doc.get('status')}")
        rec["owner_ok"] = ok
        if not ok:
            mismatch.append({"chain": "traditional", "doc_id": row["doc_id"], "kind": "owner", "detail": "; ".join(why),
                             "expected": exp, "actual": {"source_id": rec.get("source_id"), "kind": src.get("kind"), "team": src_team_id(src)}})
    # graph
    st, b = call("GET", "/graph/sources", admin_tok)
    g_sources = {s.get("id"): s for s in list_entries(b)}
    st, b = call("GET", "/graph/documents", admin_tok)
    g_docs = {d.get("id"): d for d in list_entries(b)}
    for row in rows:
        key = row["doc_id"] + "@" + row["filename"]
        rec = graph_records[key]
        exp = expected_source(row["visibility"], row["owner_team"])
        if rec["status"] != "ready":
            mismatch.append({"chain": "graph", "doc_id": row["doc_id"], "kind": "not-ready", "detail": rec["detail"]})
            continue
        doc = g_docs.get(rec.get("document_id"))
        if doc is None:
            mismatch.append({"chain": "graph", "doc_id": row["doc_id"], "kind": "doc-missing", "detail": "module doc not in list"})
            rec["owner_ok"] = False
            continue
        rec["final_status"] = doc.get("status")
        src = g_sources.get(doc.get("source_id"), {})
        rec["source_id"] = doc.get("source_id")
        rec["source_kind"] = src.get("kind")
        rec["source_name"] = src.get("name")
        rec["source_team"] = src.get("team_id")
        ok, why = True, []
        if src.get("kind") != exp["kind"]:
            ok = False
            why.append(f"kind {src.get('kind')} != {exp['kind']}")
        if exp["kind"] == "team" and src.get("team_id") != exp["team_id"]:
            ok = False
            why.append(f"team {src.get('team_id')} != {exp['team_id']}")
        if exp["kind"] == "private":
            owner = src.get("owner") or src.get("owner_account")
            rec["source_owner"] = owner
            if owner and owner != "demo_wang":
                ok = False
                why.append(f"owner {owner} != demo_wang")
        if doc.get("status") != "ready":
            ok = False
            why.append(f"doc status {doc.get('status')}")
        rec["owner_ok"] = ok
        if not ok:
            mismatch.append({"chain": "graph", "doc_id": row["doc_id"], "kind": "owner", "detail": "; ".join(why),
                             "expected": exp, "actual": {"source_id": rec.get("source_id"), "kind": src.get("kind"), "team": src.get("team_id")}})
    return mismatch


def build_report(rows, cleanup_report, zero_counts, trad_records, graph_records, mismatch, started):
    def fmt_coverage(records, key_fmt):
        out = {}
        for row in rows:
            rec = records[row["doc_id"] + "@" + row["filename"]]
            fmt = row["format"]
            bucket = out.setdefault(fmt, {"total": 0, "ready": 0, "failed": 0})
            bucket["total"] += 1
            bucket[rec["status"]] = bucket.get(rec["status"], 0) + 1
        return out

    def fmt_by_vis(records):
        out = {}
        for row in rows:
            rec = records[row["doc_id"] + "@" + row["filename"]]
            v = out.setdefault(row["visibility"], {"total": 0, "ready": 0, "failed": 0})
            v["total"] += 1
            v[rec["status"]] = v.get(rec["status"], 0) + 1
        return out

    graph_native = {row["doc_id"] + "@" + row["filename"]: {"status": "ready", "detail": ""} for row in rows}
    graph_by_path = {}
    for row in rows:
        rec = graph_records[row["doc_id"] + "@" + row["filename"]]
        p = graph_by_path.setdefault(rec.get("path", "?"), {"total": 0, "ready": 0, "failed": 0})
        p["total"] += 1
        p[rec["status"]] = p.get(rec["status"], 0) + 1
    files_out = []
    for row in rows:
        key = row["doc_id"] + "@" + row["filename"]
        files_out.append({
            "doc_id": row["doc_id"], "filename": row["filename"], "dept": row["dept"], "format": row["format"],
            "version": row["version"], "visibility": row["visibility"], "owner_team": row["owner_team"],
            "upload_as_account": row["upload_as_account"],
            "traditional": trad_records[key],
            "graph": graph_records[key],
        })
    report = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "eval_now": "2026-12-14T00:00:00+08:00",
        "phase": {"cleanup": cleanup_report, "zero_state_after_cleanup": zero_counts},
        "summary": {
            "traditional": {"total": len(rows), "ready": sum(1 for r in rows if trad_records[r["doc_id"] + "@" + r["filename"]]["status"] == "ready"),
                            "failed": sum(1 for r in rows if trad_records[r["doc_id"] + "@" + r["filename"]]["status"] != "ready"),
                            "by_format": fmt_coverage(trad_records, "format"), "by_visibility": fmt_by_vis(trad_records)},
            "graph": {"total": len(rows), "ready": sum(1 for r in rows if graph_records[r["doc_id"] + "@" + r["filename"]]["status"] == "ready"),
                      "failed": sum(1 for r in rows if graph_records[r["doc_id"] + "@" + r["filename"]]["status"] != "ready"),
                      "by_path": graph_by_path, "by_format": fmt_coverage(graph_records, "format"),
                      "by_visibility": fmt_by_vis(graph_records)},
        },
        "owner_mismatch": mismatch,
        "files": files_out,
        "duration_seconds": round(time.time() - started, 1),
    }
    return report


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--phase", choices=["traditional", "graph", "both"], default="both")
    ap.add_argument("--skip-cleanup", action="store_true")
    args = ap.parse_args()

    admin_pw = os.environ.get("EVAL_ADMIN_PASSWORD")
    if not admin_pw:
        sys.exit("缺少 EVAL_ADMIN_PASSWORD 环境变量")
    os.makedirs("eval/runs", exist_ok=True)

    with open(MANIFEST, encoding="utf-8-sig") as fh:
        rows = list(csv.DictReader(fh))
    print(f"manifest: {len(rows)} 行")

    admin_tok = login(ADMIN_USERNAME, admin_pw)
    tokens = {acct: login(acct, DEMO_PASSWORD) for acct in ("demo_wang", "demo_zhang", "demo_li")}
    tokens["admin"] = admin_tok
    print("全部账号登录成功")

    started = time.time()
    cleanup_report = None
    zero_counts = None
    if not args.skip_cleanup:
        print("== 清理 ==")
        cleanup_report = phase_cleanup(admin_tok)
        zero_counts = zero_state(admin_tok)
        print("清理后状态:", zero_counts)

    trad_records = graph_records = {}
    if args.phase in ("traditional", "both"):
        print("== traditional-rag 入库（/files 平台文件库）==")
        trad_records = ingest_traditional(rows, tokens, admin_tok)
    if args.phase in ("graph", "both"):
        print("== graph-rag 入库（直连模块路径）==")
        pub_src, team_srcs = ensure_graph_sources(admin_tok)
        graph_records = ingest_graph(rows, admin_tok, tokens["demo_wang"], pub_src, team_srcs)

    print("== 归属核对 ==")
    mismatch = verify(rows, trad_records, graph_records, admin_tok)
    report = build_report(rows, cleanup_report, zero_counts, trad_records, graph_records, mismatch, started)
    with open(OUT_REPORT, "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=2)
    print(f"报告: {OUT_REPORT}")
    print(json.dumps({"summary": report["summary"], "owner_mismatch": mismatch}, ensure_ascii=False, indent=2))
    failed = report["summary"]["traditional"]["failed"] + report["summary"]["graph"]["failed"] + len(mismatch)
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()

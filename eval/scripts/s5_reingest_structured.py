#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""S5 单杠杆（graph 证据锚定）：重灌 graph 结构化文件（csv/xlsx），行 chunk 已前置文档编号。

- 只重灌 csv/xlsx（结构化直灌 0 LLM，仅 embedding；md 文件已由 file_path 锚定解决）。
- 每份：DELETE ?purge=true（清旧实体）→ POST /graph/documents/upload → 等 ready。
- 归属：company→public、team→team-<team_id>、private→demo_wang 私有源（与 S1 一致）。
用法：
  EVAL_ADMIN_PASSWORD=<admin密码> python -u eval/scripts/s5_reingest_structured.py
"""
import csv
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from s1_ingest import call, login, build_multipart, qid, list_entries, TEAM_MAP, MANIFEST  # noqa: E402

STRUCT_EXT = {".csv", ".xlsx"}


def main():
    admin_tok = login("admin", os.environ["EVAL_ADMIN_PASSWORD"])
    wang_tok = login("demo_wang", "demo123456")

    with open(MANIFEST, encoding="utf-8-sig") as fh:
        rows = list(csv.DictReader(fh))
    rows = [r for r in rows if os.path.splitext(r["filename"])[1].lower() in STRUCT_EXT]
    print(f"结构化文件: {len(rows)} 份", flush=True)

    # 现有 sources
    st, b = call("GET", "/graph/sources", admin_tok)
    srcs = list_entries(b)
    pub_src = next((s for s in srcs if s.get("kind") == "public"), None)
    if pub_src is None:
        raise RuntimeError("graph public source not found")
    team_srcs = {}
    for s in srcs:
        if s.get("kind") == "team" and s.get("team_id"):
            team_srcs[s["team_id"]] = s
    st, b = call("GET", "/graph/sources", wang_tok)
    priv = next((s for s in list_entries(b) if s.get("kind") == "private"), None)
    if priv is None:
        raise RuntimeError("demo_wang private source not found")

    # 现有 documents（按文件名匹配删除）
    st, b = call("GET", "/graph/documents", admin_tok)
    docs_by_name = {}
    for d in list_entries(b):
        fn = d.get("original_filename") or ""
        docs_by_name.setdefault(fn, []).append(d)

    results = []
    for row in rows:
        filename = row["filename"]
        fpath = os.path.join("corpus", row["dept"], filename)
        if not os.path.exists(fpath):
            results.append({"doc_id": row["doc_id"], "filename": filename, "status": "missing_file"})
            print(f"[skip] {row['doc_id']} {filename}: 文件不存在", flush=True)
            continue
        # 删除旧文档（purge 清实体）
        deleted = 0
        for d in docs_by_name.get(filename, []):
            st, _ = call("DELETE", f"/graph/documents/{qid(d.get('id'))}?purge=true", admin_tok, timeout=120)
            deleted += 1
        # 目标 source
        if row["visibility"] == "company":
            src_id, tok = pub_src["id"], admin_tok
        elif row["visibility"] == "team":
            src_id, tok = team_srcs[TEAM_MAP[row["owner_team"]]]["id"], admin_tok
        else:
            src_id, tok = priv["id"], wang_tok
        # 重新上传
        with open(fpath, "rb") as fh:
            data = fh.read()
        st, b = call("POST", "/graph/documents/upload", tok,
                     multipart=build_multipart({"source_id": src_id}, data, filename), timeout=180)
        if st not in (200, 201) or not isinstance(b, dict) or not b.get("document"):
            results.append({"doc_id": row["doc_id"], "filename": filename, "status": f"upload_http{st}"})
            print(f"[fail] {row['doc_id']} upload HTTP {st} {str(b)[:150]}", flush=True)
            continue
        doc = b["document"]
        deadline = time.time() + 240
        status = doc.get("status")
        while status not in ("ready", "failed"):
            if time.time() > deadline:
                status = "timeout"
                break
            time.sleep(3)
            st, b = call("GET", f"/graph/documents/{qid(doc.get('id'))}", admin_tok)
            d2 = b.get("document", b) if isinstance(b, dict) else {}
            status = d2.get("status")
        results.append({"doc_id": row["doc_id"], "filename": filename,
                        "status": status, "deleted_old": deleted, "document_id": doc.get("id")})
        print(f"[{row['doc_id']}] del={deleted} → {status}", flush=True)

    ok = sum(1 for r in results if r["status"] == "ready")
    print(f"\n完成: {ok}/{len(results)} ready", flush=True)
    if ok != len(results):
        sys.exit(1)


if __name__ == "__main__":
    main()

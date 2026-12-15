"""杠杆 2 重灌：只重灌 traditional 链路 csv/xlsx 文档（逐行 chunk 化生效）。

- 复用 s1_ingest 的 call/login/build_multipart/qid。
- 按 upload_manifest.csv 过滤 format in {csv,xlsx}（11 份）。
- 每份：平台删除旧文件记录 → 原账号原 visibility 重新上传 → admin process(traditional)
  → 轮询 awaiting_review → admin complete → 校验模块 chunks 含 table_row。
- graph 链路与其余 29 份文档不动。

用法（仓库根目录）：
  set -a; source .env; set +a
  python eval/scripts/lever2_reingest.py
"""
import csv
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from s1_ingest import build_multipart, call, login, qid  # noqa: E402

API = os.environ.get("VERIFY_API", "http://127.0.0.1:3001")
DEMO_PASSWORD = "demo123456"
MANIFEST = "corpus/index/upload_manifest.csv"
FORMATS = {"csv", "xlsx"}


def main() -> int:
    admin_pw = os.environ.get("EVAL_ADMIN_PASSWORD") or os.environ.get("ADMIN_PASSWORD")
    if not admin_pw:
        sys.exit("缺少 EVAL_ADMIN_PASSWORD / ADMIN_PASSWORD")

    rows = [r for r in csv.DictReader(open(MANIFEST, encoding="utf-8-sig")) if r["format"] in FORMATS]
    tokens = {"admin": login("admin", admin_pw)}
    for account in {"demo_li", "demo_wang", "demo_zhang"}:
        tokens[account] = login(account, DEMO_PASSWORD)

    records = {}
    for i, row in enumerate(rows, 1):
        rec = {"doc_id": row["doc_id"], "filename": row["filename"], "account": row["upload_as_account"],
               "status": "pending", "detail": ""}
        key = row["doc_id"] + "@" + row["filename"]
        try:
            # 1) 删除旧平台文件记录（软归档）
            st, b = call("GET", "/files", tokens["admin"])
            old = next((f for f in (b or {}).get("files", []) if f.get("name") == row["filename"]), None)
            if old:
                st2, _ = call("DELETE", f"/files/{qid(old['id'])}", tokens["admin"])
                if st2 not in (200, 204):
                    raise RuntimeError(f"delete old file HTTP {st2}")
            # 2) 原账号原 visibility 重新上传
            fpath = os.path.join("corpus", row["dept"], row["filename"])
            with open(fpath, "rb") as fh:
                data = fh.read()
            st3, b3 = call("POST", "/files", tokens[row["upload_as_account"]],
                           multipart=build_multipart({"visibility": row["visibility"]}, data, row["filename"]), timeout=120)
            if st3 not in (200, 201) or not isinstance(b3, dict) or not b3.get("file"):
                raise RuntimeError(f"upload HTTP {st3} {str(b3)[:200]}")
            f = b3["file"]
            rec["file_id"] = f.get("id")
            rec["module_document_id"] = f.get("module_document_id")
            # 3) admin 触发 traditional 处理
            st4, b4 = call("POST", f"/files/{qid(f['id'])}/process", tokens["admin"],
                           json_body={"engine": "traditional"}, timeout=120)
            if st4 not in (200, 201):
                raise RuntimeError(f"process HTTP {st4} {str(b4)[:200]}")
            # 4) 轮询文档状态
            deadline = time.time() + 240
            status = None
            while time.time() < deadline:
                st5, b5 = call("GET", f"/traditional/documents/{qid(rec['module_document_id'])}", tokens["admin"])
                doc = b5.get("document", b5) if isinstance(b5, dict) else {}
                status = doc.get("status")
                if status in ("awaiting_review", "ready"):
                    break
                if status in ("failed", "rejected"):
                    raise RuntimeError(f"doc status {status}")
                time.sleep(3)
            if status not in ("awaiting_review", "ready"):
                raise RuntimeError(f"process timeout, last status {status}")
            # 5) admin complete
            st6, b6 = call("POST", f"/files/{qid(f['id'])}/complete", tokens["admin"], timeout=120)
            if st6 not in (200, 201) or not isinstance(b6, dict) or not b6.get("file"):
                raise RuntimeError(f"complete HTTP {st6} {str(b6)[:200]}")
            review = b6["file"].get("review_status")
            if review != "ready":
                raise RuntimeError(f"review_status {review}")
            rec["review_status"] = review
            # 6) 校验逐行 chunk 已入库
            st7, b7 = call("GET", f"/traditional/documents/{qid(rec['module_document_id'])}/chunks", tokens["admin"])
            chunks = (b7 or {}).get("chunks", []) if isinstance(b7, dict) else []
            row_chunks = [c for c in chunks if (c.get("metadata") or {}).get("kind") == "table_row"]
            rec["chunk_count"] = len(chunks)
            rec["row_chunk_count"] = len(row_chunks)
            if not row_chunks:
                raise RuntimeError(f"无 table_row chunk（st={st7} chunks={len(chunks)}）")
            rec["status"] = "ready"
        except Exception as exc:
            rec["status"] = "failed"
            rec["detail"] = str(exc)[:300]
        records[key] = rec
        print(f"[lever2 {i}/{len(rows)}] {row['doc_id']} {rec['status']} chunks={rec.get('chunk_count')} "
              f"row_chunks={rec.get('row_chunk_count')}" + (f" — {rec['detail']}" if rec["status"] != "ready" else ""))
        time.sleep(0.5)

    os.makedirs("eval/runs", exist_ok=True)
    with open("eval/runs/lever2-reingest.json", "w", encoding="utf-8") as fh:
        json.dump(records, fh, ensure_ascii=False, indent=1)
    failed = [k for k, v in records.items() if v["status"] != "ready"]
    print(f"\n完成：ready {len(records) - len(failed)}/{len(records)}" + (f"，失败：{failed}" if failed else ""))
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())

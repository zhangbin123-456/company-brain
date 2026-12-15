#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""S5 单杠杆（graph 证据锚定）：graph 全量重建——删全部 sources 清 workspace → 重建 → 重灌 40 份。

原因：LightRAG adelete_by_doc_id 对 custom_kg 结构化直灌路径不彻底（删除依赖
full_entities/full_relations 索引，直灌不写这些索引）→ 三代残留 chunk 并存，检索
top-k 被旧 chunk 占满。清 source（整 workspace）是唯一干净的清除路径。
用法：
  EVAL_ADMIN_PASSWORD=<admin密码> python -u eval/scripts/s5_rebuild_graph.py
"""
import csv
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from s1_ingest import (  # noqa: E402
    call, login, qid, list_entries, ensure_graph_sources, ingest_graph,
    TEAM_MAP, MANIFEST,
)

OUT = "eval/runs/s5-rebuild-graph.json"


def main():
    admin_tok = login("admin", os.environ["EVAL_ADMIN_PASSWORD"])
    wang_tok = login("demo_wang", "demo123456")
    started = time.time()

    # 1. 删全部 graph sources（admin 可管所有；删除即清 LightRAG workspace）
    st, b = call("GET", "/graph/sources", admin_tok)
    deleted = []
    for s in list_entries(b):
        sid = s.get("id")
        st2, b2 = call("DELETE", f"/graph/sources/{qid(sid)}", admin_tok, timeout=300)
        deleted.append({"id": sid, "kind": s.get("kind"), "http": st2})
        print(f"del source {s.get('kind')} {sid}: HTTP {st2}", flush=True)
    print(f"删除 {len(deleted)} 个 source", flush=True)

    # 2. 重建 public + team sources（幂等）；private 由 demo_wang 首次访问自动建
    pub_src, team_srcs = ensure_graph_sources(admin_tok)
    st, b = call("GET", "/graph/sources", wang_tok)
    priv = next((s for s in list_entries(b) if s.get("kind") == "private"), None)
    if priv is None:
        # 显式创建 demo_wang private source
        st, b = call("POST", "/graph/sources", wang_tok, json_body={"kind": "private"})
        if st not in (200, 201):
            raise RuntimeError(f"create private source failed: HTTP {st} {str(b)[:200]}")
        print(f"private source created: HTTP {st}", flush=True)
    else:
        print(f"private source exists: {priv.get('id')}", flush=True)

    # 3. 全量重灌 graph（40 份：19 native + 21 mirror）
    with open(MANIFEST, encoding="utf-8-sig") as fh:
        rows = list(csv.DictReader(fh))
    graph_records = ingest_graph(rows, admin_tok, wang_tok, pub_src, team_srcs)

    # 4. 汇总
    ready = sum(1 for r in graph_records.values() if r["status"] == "ready")
    failed = [r for r in graph_records.values() if r["status"] != "ready"]
    report = {
        "phase": "s5_graph_rebuild",
        "deleted_sources": deleted,
        "summary": {"graph": {"ready": ready, "failed": len(failed), "total": len(graph_records)}},
        "failed": failed,
        "duration_seconds": round(time.time() - started, 1),
    }
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=2)
    print(f"\n完成: {ready}/{len(graph_records)} ready → {OUT}", flush=True)
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()

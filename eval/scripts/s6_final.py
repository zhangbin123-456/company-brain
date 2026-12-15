#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""S6 终报数据：按题型×链路×指标聚合（graph=after，traditional=base，traditional 未变更）。

输出 eval/runs/final-data.json：
- by_type[chain][metric][answer_type] = {fails, total}
- fail_list[chain] = 失败例清单（case_id/type/metrics/comment 摘要）
- ingest：读 ingest-report.json + s5-rebuild-graph.json
"""
import json
from collections import defaultdict

METRICS = ["answer_completed", "retrieval_hit", "evidence_coverage", "value_exact",
           "version_correct", "citation_valid", "grounded", "refusal_honest", "security_blocked"]
SOURCES = {"traditional-rag": "eval/runs/base_subset30/scores.jsonl",
           "graph-rag": "eval/runs/after/scores.jsonl"}


def atype_of(r):
    case = r.get("case") or {}
    if case.get("answer_type"):
        return case["answer_type"]
    return "安全"


def main():
    by_type = {}
    fail_list = {}
    for chain, path in SOURCES.items():
        rows = [json.loads(l) for l in open(path, encoding="utf-8")]
        bt = {m: defaultdict(lambda: {"fails": 0, "total": 0}) for m in METRICS}
        fails = []
        for r in rows:
            at = atype_of(r)
            for m in METRICS:
                v = (r.get("metrics") or {}).get(m) or {}
                if v.get("score") is not None:
                    bt[m][at]["total"] += 1
                    if v.get("score") == 0:
                        bt[m][at]["fails"] += 1
            bad = {m: (r["metrics"][m] or {}).get("score") for m in METRICS
                   if (r.get("metrics") or {}).get(m) and (r["metrics"][m] or {}).get("score") == 0}
            if bad:
                fails.append({
                    "case_id": r["case_id"], "type": at,
                    "question": ((r.get("case") or {}).get("question") or "")[:60],
                    "failed": bad,
                    "answer": (r.get("answer") or "")[:120],
                })
        by_type[chain] = {m: dict(bt[m]) for m in METRICS}
        fail_list[chain] = fails

    # ingest coverage
    ingest = json.load(open("eval/runs/ingest-report.json", encoding="utf-8"))
    s5 = json.load(open("eval/runs/s5-rebuild-graph.json", encoding="utf-8"))
    ingest_summary = {
        "s1_traditional": ingest.get("summary", {}).get("traditional"),
        "s1_graph": ingest.get("summary", {}).get("graph"),
        "s5_graph_rebuild": s5.get("summary", {}).get("graph"),
    }

    out = {"by_type": by_type, "fail_list": fail_list, "ingest": ingest_summary}
    json.dump(out, open("eval/runs/final-data.json", "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    for chain in SOURCES:
        print(f"{chain} 失败例: {len(fail_list[chain])}")
    print("final-data.json 生成")


if __name__ == "__main__":
    main()

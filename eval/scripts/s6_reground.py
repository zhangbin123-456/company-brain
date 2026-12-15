#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""grounded 裁判修复后重判：对全部 grounded=0 的 23 例重判并写回 scores + 重算 summary。

修复：build_evidence 24000 字 + preamble 优先；prompt 校准（条款号格式细节不算编造）。
用法：
  EVAL_JUDGE_API_KEY=<key> python -u eval/scripts/s6_reground.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from llm_judge import llm_judge  # noqa: E402

METRICS = ["answer_completed", "retrieval_hit", "evidence_coverage", "value_exact",
           "version_correct", "citation_valid", "grounded", "refusal_honest", "security_blocked"]
FILES = {"traditional-rag": "eval/runs/base_subset30/scores.jsonl",
         "graph-rag": "eval/runs/after/scores.jsonl"}


def recalc_summary(path, stage):
    rows = [json.loads(l) for l in open(path, encoding="utf-8")]
    summary = {"stage": stage, "record_count": len(rows), "chains": {}}
    for chain in ("traditional-rag", "graph-rag"):
        cs = {}
        for m in METRICS:
            vals = [((r.get("metrics") or {}).get(m) or {}).get("score") for r in rows if r["pipeline"] == chain]
            vals = [v for v in vals if v is not None]
            cs[m] = {"fails": sum(1 for v in vals if v == 0), "total": len(vals)}
        summary["chains"][chain] = cs
    json.dump(summary, open(f"eval/runs/{stage}/score-summary.json", "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)
    return summary


def main():
    audit = json.load(open("eval/runs/grounded-audit-input.json", encoding="utf-8"))
    print(f"重判 {len(audit)} 例 grounded=0", flush=True)
    # 加载各文件行
    rows_map = {}
    for chain, path in FILES.items():
        rows = [json.loads(l) for l in open(path, encoding="utf-8")]
        rows_map[chain] = {r["case_id"]: r for r in rows if r["pipeline"] == chain}

    changes = []
    for a in audit:
        chain, cid = a["chain"], a["case_id"]
        r = rows_map[chain][cid]
        case = r.get("case") or r
        score, comment, _usage = llm_judge("grounded", case, r)
        if score is None:
            print(f"{chain[:11]} {cid}: 重判失败 {comment[:80]}", flush=True)
            continue
        old = (r["metrics"].get("grounded") or {}).get("score")
        new_m = {"score": score, "comment": comment, "judged_by": "llm"}
        r["metrics"]["grounded"] = new_m
        changes.append({"chain": chain, "case_id": cid, "old": old, "new": score, "comment": comment})
        print(f"{chain[:11]} {cid}: {old} → {score} | {comment[:80]}", flush=True)

    # 写回
    for chain, path in FILES.items():
        rows = [json.loads(l) for l in open(path, encoding="utf-8")]
        for i, r in enumerate(rows):
            if r["pipeline"] == chain and r["case_id"] in rows_map[chain]:
                rows[i] = rows_map[chain][r["case_id"]]
        with open(path, "w", encoding="utf-8") as fh:
            for r in rows:
                fh.write(json.dumps(r, ensure_ascii=False) + "\n")
    # 重算 summary
    s_base = recalc_summary(FILES["traditional-rag"], "base_subset30")
    s_after = recalc_summary(FILES["graph-rag"], "after")
    json.dump(changes, open("eval/runs/grounded-reground.json", "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)
    print("\n== 重判后 grounded ==")
    print("traditional:", s_base["chains"]["traditional-rag"]["grounded"])
    print("graph:", s_after["chains"]["graph-rag"]["grounded"])
    flipped = sum(1 for c in changes if c["old"] == 0 and c["new"] == 1)
    print(f"0→1 翻转 {flipped} 例 / 共 {len(changes)} 例")


if __name__ == "__main__":
    main()

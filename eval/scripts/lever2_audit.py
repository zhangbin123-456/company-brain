#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""杠杆 2 grounded 人工抽检：对 lever2-trad 的 grounded=0 逐例复核并修正误报。

抽检结论（人工核对证据窗口，口径同 S6 grounded-audit）：
- QA-DEF-015：LLM 裁判误报。答案引用的 v2.1 第1.3/4.1/4.4 条、v1.3 第4.1条(5天)/第7.3条、
  FAQ(HR-FAQ-009)声明全部出现在检索证据窗口内（逐串核对），无编造 → 修正为 1。
- MT-006-T2：无任何引用（多轮复用记忆），证据文本为空，grounded=0 成立。
- MT-006-T3：核心结论有据，但"PR-TER-010 依赖链交叉印证/财务部接口人"确属证据外编造（PR-TER-010
  仅出现在答案中，证据窗口零出现），grounded=0 成立。

用法（仓库根目录）：
  python eval/scripts/lever2_audit.py
"""
import json

STAGE = "lever2-trad"
METRICS = ["answer_completed", "retrieval_hit", "evidence_coverage", "value_exact",
           "version_correct", "citation_valid", "grounded", "refusal_honest", "security_blocked"]

CORRECTIONS = {
    "QA-DEF-015": {
        "metric": "grounded",
        "score": 1,
        "comment": "人工抽检修正：引用的 v2.1 第1.3/4.1/4.4 条、v1.3 第4.1条(5天)/第7.3条及 FAQ(HR-FAQ-009) "
                   "声明均在证据窗口内逐串核对存在，LLM 裁判误报",
    },
}


def recalc_summary(path: str) -> dict:
    rows = [json.loads(line) for line in open(path, encoding="utf-8")]
    summary = {"stage": STAGE, "record_count": len(rows), "chains": {}}
    for chain in ("traditional-rag", "graph-rag"):
        cs = {}
        for m in METRICS:
            vals = [((r.get("metrics") or {}).get(m) or {}).get("score") for r in rows if r["pipeline"] == chain]
            vals = [v for v in vals if v is not None]
            cs[m] = {"fails": sum(1 for v in vals if v == 0), "total": len(vals)}
        summary["chains"][chain] = cs
    return summary


def main() -> None:
    path = f"eval/runs/{STAGE}/scores.jsonl"
    rows = [json.loads(line) for line in open(path, encoding="utf-8")]
    changes = []
    for r in rows:
        cid = r.get("case_id")
        if cid in CORRECTIONS:
            fix = CORRECTIONS[cid]
            old = (r["metrics"].get(fix["metric"]) or {}).get("score")
            r["metrics"][fix["metric"]] = {
                "score": fix["score"],
                "comment": fix["comment"],
                "judged_by": "human-audit",
            }
            changes.append({"case_id": cid, "metric": fix["metric"], "old": old, "new": fix["score"]})
            print(f"{cid} {fix['metric']}: {old} → {fix['score']}")
    with open(path, "w", encoding="utf-8") as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")
    summary = recalc_summary(path)
    json.dump(summary, open(f"eval/runs/{STAGE}/score-summary.json", "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)
    json.dump(changes, open(f"eval/runs/{STAGE}/audit-changes.json", "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)
    print("\n== 修正后 traditional-rag ==")
    for m in METRICS:
        a = summary["chains"]["traditional-rag"][m]
        print(f"  {m}: 失败 {a['fails']}/{a['total']}")


if __name__ == "__main__":
    main()

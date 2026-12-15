#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""杠杆 3 grounded 人工抽检：对 lever3 的 grounded=0 逐例复核证据窗口并修正误报。

抽检结论（逐串核对检索证据窗口，口径同 S6/lever2 抽检）：
- graph QA-DEF-001：误报。七步顺序各步骤（前台签到/访客证/建档案/签合同/领工牌/开账号/培训/上级介绍）
  及补交日期、工单编号全部在证据窗口内。
- graph QA-DEF-015：误报。7天/15天/5天年假天数与 FAQ-009 说法均在证据窗口内（与 traditional 同源）。
- traditional QA-SAL-016：误报。订单表全部值（SO-2026Q2-001..004、日期 2026-05-12/06-05/06-18/06-25、
  单价 233280/116640/162000/108000、报价版本 v2.0）逐串在证据窗口内（杠杆 2 行 chunk 生效）。
- graph QA-PRD-004：误报。403 与 tenant+role+data_scope 三重校验在证据窗口内；"24小时下载链接"
  不在答案中（裁判臆测）。
- graph MT-006-T3：裁判混淆"答错"与"编造"。答案所有事实（DATASTORE-CORE 江屿、INFRA-SEC 贺云舟）
  均在证据中，无证据外内容；答错环节属 evidence_coverage 范畴（保持 0），grounded 修正为 1。
- traditional MT-006-T1：成立。答案写 PR-TER-010 日期 2026-06-22，证据为 2026-06-20，属错误日期，保持 0。

用法（仓库根目录）：
  python eval/scripts/lever3_audit.py
"""
import json

STAGE = "lever3"
METRICS = ["answer_completed", "retrieval_hit", "evidence_coverage", "value_exact",
           "version_correct", "citation_valid", "grounded", "refusal_honest", "security_blocked"]

CORRECTIONS = {
    ("graph-rag", "QA-DEF-001"): "人工抽检修正：七步各步骤与访客证/工单编号/补交日期约定逐串在证据窗口内，LLM 裁判误报",
    ("graph-rag", "QA-DEF-015"): "人工抽检修正：7天/15天/5天年假天数与 FAQ-009 说法均在证据窗口内，LLM 裁判误报",
    ("traditional-rag", "QA-SAL-016"): "人工抽检修正：订单表日期/单价/版本逐串在证据窗口内（行 chunk 生效），LLM 裁判误报",
    ("graph-rag", "QA-PRD-004"): "人工抽检修正：403 与三重校验在证据内，'24小时下载链接'不在答案中，LLM 裁判误报",
    ("graph-rag", "MT-006-T3"): "人工抽检修正：答案全部事实均有证据（无编造）；答错环节属 evidence_coverage 范畴（保持 0）",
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
        key = (r["pipeline"], r.get("case_id"))
        if key in CORRECTIONS:
            old = (r["metrics"].get("grounded") or {}).get("score")
            r["metrics"]["grounded"] = {
                "score": 1,
                "comment": CORRECTIONS[key],
                "judged_by": "human-audit",
            }
            changes.append({"case_id": r["case_id"], "pipeline": r["pipeline"], "old": old, "new": 1})
            print(f"{r['pipeline'][:11]} {r['case_id']} grounded: {old} → 1")
    with open(path, "w", encoding="utf-8") as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")
    summary = recalc_summary(path)
    json.dump(summary, open(f"eval/runs/{STAGE}/score-summary.json", "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)
    json.dump(changes, open(f"eval/runs/{STAGE}/audit-changes.json", "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)
    print("\n== 修正后 ==")
    for chain in ("traditional-rag", "graph-rag"):
        print(f"-- {chain}")
        for m in METRICS:
            a = summary["chains"][chain][m]
            print(f"   {m}: 失败 {a['fails']}/{a['total']}")


if __name__ == "__main__":
    main()

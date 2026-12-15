#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""判分脚本：读 eval/runs/<stage>/run.jsonl → 打分 → scores.jsonl + 汇总。

补丁（2026-12-15 降本）要求：
- 执行与判分分离：本脚本可反复运行，不重新生成答案；
- retrieval_hit / citation_valid / value_exact / version_correct / security_blocked /
  answer_completed / refusal_honest 一律确定性脚本（0 LLM）；
- 仅 grounded 与 evidence_coverage 允许 LLM 裁判（--llm 时调用，无 key 则保留确定性代理）。

用法：
  python -u eval/scripts/score.py --stage base_subset30 [--llm]
  EVAL_JUDGE_API_KEY=<key> python -u eval/scripts/score.py --stage base_subset30 --llm
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from evaluator import score_case  # noqa: E402

METRICS = [
    "answer_completed", "retrieval_hit", "evidence_coverage", "value_exact",
    "version_correct", "citation_valid", "grounded", "refusal_honest", "security_blocked",
]


def load_records(path):
    records = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                records.append(json.loads(line))
    return records


def llm_judge_record(metric, case, rec):
    from llm_judge import llm_judge
    score, comment, _usage = llm_judge(metric, case, rec)
    if score is None:
        return {"score": None, "comment": f"[llm_failed] {comment}", "judged_by": "llm_failed"}
    return {"score": score, "comment": comment, "judged_by": "llm"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stage", required=True)
    ap.add_argument("--llm", action="store_true", help="grounded/evidence_coverage 用 LLM 裁判（需 EVAL_JUDGE_API_KEY）")
    args = ap.parse_args()

    in_path = f"eval/runs/{args.stage}/run.jsonl"
    out_path = f"eval/runs/{args.stage}/scores.jsonl"
    records = load_records(in_path)
    print(f"判分: {in_path} → {len(records)} 例", flush=True)

    use_llm = args.llm and os.environ.get("EVAL_JUDGE_API_KEY")
    if args.llm and not use_llm:
        print("警告：--llm 但无 EVAL_JUDGE_API_KEY，LLM 裁判跳过（保留确定性代理）", flush=True)

    # 已成功 LLM 判过的例沿用旧值，不重复调用（降本）
    old_map = {}
    if use_llm and os.path.exists(out_path):
        with open(out_path, encoding="utf-8") as fh:
            for line in fh:
                try:
                    r = json.loads(line)
                    old_map[(r["case_id"], r["pipeline"])] = r.get("metrics") or {}
                except (json.JSONDecodeError, KeyError):
                    pass

    scored_all = []
    with open(out_path, "w", encoding="utf-8") as out:
        for rec in records:
            case = rec.get("case") or rec
            metrics = score_case(case, rec)
            if use_llm:
                atype = case.get("answer_type") or ""
                prev = old_map.get((rec["case_id"], rec["pipeline"])) or {}
                for metric in ("grounded", "evidence_coverage"):
                    if atype in {"事实", "关系", "版本"}:
                        old = prev.get(metric) or {}
                        if old.get("judged_by") == "llm" and old.get("score") is not None:
                            metrics[metric] = old  # 已成功判过，沿用
                        else:
                            metrics[metric] = llm_judge_record(metric, case, rec)
            scored = dict(rec)
            scored["metrics"] = metrics
            scored_all.append(scored)
            out.write(json.dumps(scored, ensure_ascii=False) + "\n")
            print(f"  {rec['case_id']}/{rec['pipeline']}/{rec.get('mode')}: " +
                  ", ".join(f"{k}={v['score']}" for k, v in metrics.items()), flush=True)

    # 汇总（检出失败数/总数口径，补丁第四步）
    summary = {}
    for chain in ("traditional-rag", "graph-rag"):
        chain_sum = {}
        for metric in METRICS:
            vals = [((r.get("metrics") or {}).get(metric) or {}).get("score") for r in scored_all if r["pipeline"] == chain]
            vals = [v for v in vals if v is not None]
            chain_sum[metric] = {"fails": sum(1 for v in vals if v == 0), "total": len(vals)}
        summary[chain] = chain_sum
    summary_path = f"eval/runs/{args.stage}/score-summary.json"
    json.dump({"stage": args.stage, "record_count": len(scored_all), "chains": summary},
              open(summary_path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(f"\n汇总（检出失败数/总数）→ {summary_path}")
    for chain, chain_sum in summary.items():
        print(f"== {chain} ==")
        for metric, v in chain_sum.items():
            print(f"  {metric}: 失败 {v['fails']}/{v['total']}")
    print("\n口径：该子集用于回归检出失败，不用于估计准确率（补丁第四步）。")


if __name__ == "__main__":
    main()

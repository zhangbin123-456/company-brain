#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""杠杆 3 对比：多轮引用纪律（agent 提示词层）回归对比。

- traditional-rag：lever2-trad → lever3（isolate 杠杆 3 效果）
- graph-rag：after(S5) → lever3（graph 自 S5 后仅本次变更）
口径：检出失败数/总数；两链路分数不合并。
"""
import json

STAGES = {
    "traditional-rag": ("eval/runs/lever2-trad/score-summary.json", "eval/runs/lever3/score-summary.json"),
    "graph-rag": ("eval/runs/after/score-summary.json", "eval/runs/lever3/score-summary.json"),
}
METRICS = ["answer_completed", "retrieval_hit", "evidence_coverage", "value_exact",
           "version_correct", "citation_valid", "grounded", "refusal_honest", "security_blocked"]


def main():
    out = {}
    for chain, (base_path, after_path) in STAGES.items():
        base = json.load(open(base_path, encoding="utf-8"))
        after = json.load(open(after_path, encoding="utf-8"))
        print(f"\n== {chain} ==")
        print(f"{'指标':<20} {'base 失败':>10} {'lever3 失败':>10} {'Δ失败':>8}  判定")
        out[chain] = {"base": base["chains"][chain], "after": after["chains"][chain], "deltas": {}}
        for m in METRICS:
            b = base["chains"][chain].get(m, {})
            a = after["chains"][chain].get(m, {})
            bf, af = b.get("fails", 0), a.get("fails", 0)
            bt, at = b.get("total", 0), a.get("total", 0)
            delta = af - bf
            verdict = "改善" if delta < 0 else ("回退!" if delta > 0 else "持平")
            out[chain]["deltas"][m] = {"base": f"{bf}/{bt}", "after": f"{af}/{at}", "delta_fails": delta}
            print(f"{m:<20} {f'{bf}/{bt}':>10} {f'{af}/{at}':>10} {delta:>+8}  {verdict}")
    json.dump(out, open("eval/runs/lever3/compare.json", "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print("\ncompare.json 已生成")


if __name__ == "__main__":
    main()

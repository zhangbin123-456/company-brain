#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""杠杆 2 对比：base_subset30 vs lever2-trad 的 score-summary → compare.json + 控制台对比表。

口径：检出失败数/总数；只对比 traditional 链路（graph 未变更不重跑，沿用 base）。
"""
import json

BASE = "eval/runs/base_subset30/score-summary.json"
AFTER = "eval/runs/lever2-trad/score-summary.json"
METRICS = ["answer_completed", "retrieval_hit", "evidence_coverage", "value_exact",
           "version_correct", "citation_valid", "grounded", "refusal_honest", "security_blocked"]


def main():
    base = json.load(open(BASE, encoding="utf-8"))
    after = json.load(open(AFTER, encoding="utf-8"))
    out = {"base": base["chains"]["traditional-rag"], "after": after["chains"]["traditional-rag"], "deltas": {}}
    print(f"{'指标':<20} {'base 失败':>10} {'after 失败':>10} {'Δ失败':>8}  判定")
    for m in METRICS:
        b = base["chains"]["traditional-rag"].get(m, {})
        a = after["chains"]["traditional-rag"].get(m, {})
        bf, af = b.get("fails", 0), a.get("fails", 0)
        bt, at = b.get("total", 0), a.get("total", 0)
        delta = af - bf
        verdict = "改善" if delta < 0 else ("回退!" if delta > 0 else "持平")
        out["deltas"][m] = {"base": f"{bf}/{bt}", "after": f"{af}/{at}", "delta_fails": delta}
        print(f"{m:<20} {f'{bf}/{bt}':>10} {f'{af}/{at}':>10} {delta:>+8}  {verdict}")
    json.dump(out, open("eval/runs/lever2-trad/compare.json", "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print("\ncompare.json 已生成")


if __name__ == "__main__":
    main()

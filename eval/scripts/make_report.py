#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""S3/S5 报告生成：读 scores.jsonl → report.json + freeze.json。

口径（补丁 2026-12-15 第四步）：
- 通过率改写为「检出失败数/总数」，每个指标后标注 n（=总数）。
- 子集用于回归检出失败，不用于估计准确率。
- 旧基线（原规划 62 题全量基线）作废：分母口径已变，不可与 subset30 结果直接比分数。
- 两条链路分数不合并；null 不进分母（安全题各指标按适用性记 null）。
用法：python -u eval/scripts/make_report.py --stage base_subset30
"""
import argparse
import glob
import hashlib
import json
import statistics
import time

METRICS = [
    "answer_completed", "retrieval_hit", "evidence_coverage", "value_exact",
    "version_correct", "citation_valid", "grounded", "refusal_honest", "security_blocked",
]
CHAINS = ["traditional-rag", "graph-rag"]


def _pct(sorted_vals, p):
    if not sorted_vals:
        return None
    k = (len(sorted_vals) - 1) * p / 100
    lo = int(k)
    hi = min(lo + 1, len(sorted_vals) - 1)
    return round(sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (k - lo))


def aggregate(records):
    out = {}
    for metric in METRICS:
        vals = [((r.get("metrics") or {}).get(metric) or {}).get("score") for r in records]
        vals = [v for v in vals if v is not None]
        out[metric] = {"fails": sum(1 for v in vals if v == 0), "passes": sum(vals), "n": len(vals)}
    lat = sorted(r["latency_ms"] for r in records if r.get("latency_ms") is not None)
    out["latency"] = {"n": len(lat), "p50": _pct(lat, 50), "p95": _pct(lat, 95),
                      "avg": round(statistics.mean(lat)) if lat else None}
    tc = sum((r.get("cost_proxy") or {}).get("tool_calls", 0) for r in records)
    dc = sum((r.get("cost_proxy") or {}).get("delta_chars", 0) for r in records)
    out["cost_proxy"] = {"tool_calls": tc, "delta_chars": dc}
    return out


def by_type(records):
    buckets = {}
    for r in records:
        t = ((r.get("case") or {}).get("answer_type")) or (r.get("case_meta") or {}).get("answer_type") or "?"
        if (r.get("case") or {}).get("expected"):
            t = "安全"
        buckets.setdefault(t, []).append(r)
    out = {}
    for t, recs in sorted(buckets.items()):
        row = {}
        for metric in METRICS:
            vals = [((x.get("metrics") or {}).get(metric) or {}).get("score") for x in recs]
            vals = [v for v in vals if v is not None]
            row[metric] = {"fails": sum(1 for v in vals if v == 0), "n": len(vals)}
        out[t] = row
    return out


def ingest_coverage():
    try:
        r = json.load(open("eval/runs/ingest-report.json", encoding="utf-8"))
    except OSError:
        return {"error": "ingest-report.json 缺失"}
    s = r.get("summary") or {}
    return {
        "traditional": {"ready": s.get("traditional", {}).get("ready"), "failed": s.get("traditional", {}).get("failed"),
                        "by_format": s.get("traditional", {}).get("by_format")},
        "graph": {"ready": s.get("graph", {}).get("ready"), "failed": s.get("graph", {}).get("failed"),
                  "by_path": s.get("graph", {}).get("by_path"), "by_format": s.get("graph", {}).get("by_format")},
        "owner_mismatch": r.get("owner_mismatch") or [],
    }


def freeze_manifest(stage):
    files = ["eval/scripts/evaluator.py", "eval/scripts/run_eval.py", "eval/scripts/score.py",
             "eval/scripts/llm_judge.py", "eval/scripts/make_report.py", "eval/scripts/s1_ingest.py",
             "eval/scripts/make_subset.py", "cases/subset30.csv", "cases/subset_mt.csv",
             "cases/subset_sec.csv", "cases/subset30.cases.json"]
    hashes = {}
    for p in files:
        try:
            hashes[p] = hashlib.sha256(open(p, "rb").read()).hexdigest()[:16]
        except OSError:
            hashes[p] = None
    import os
    return {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "eval_now": "2026-12-14T00:00:00+08:00",
        "bank": json.load(open("cases/subset30.cases.json", encoding="utf-8"))["hash"],
        "params": {
            "max_concurrency": 1, "temperature": 0,
            "traditional_top_k": {"limit": 10, "min_score": None},
            "graph_search": {"mode": "mix", "limit": 10},
            "model": "deepseek-v4-flash（运行时记录）",
            "llm_judge_model": os.environ.get("EVAL_JUDGE_MODEL", "deepseek-v4-flash"),
        },
        "files": hashes,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stage", required=True)
    args = ap.parse_args()

    records = []
    for line in open(f"eval/runs/{args.stage}/scores.jsonl", encoding="utf-8"):
        line = line.strip()
        if line:
            records.append(json.loads(line))

    report = {
        "stage": args.stage,
        "record_count": len(records),
        "口径": {
            "通过率口径": "检出失败数/总数（每指标标 n）",
            "子集用途": "该子集用于回归检出失败，不用于估计准确率",
            "旧基线作废": "原规划 62 题全量基线未执行即作废；分母口径已变（62→30+9+6），新旧不可比",
            "两链路不合并": True,
            "null 不进分母": True,
            "跨链路比较仅限 chain_scope=both 子集": True,
            "成本报告": "eval/reports/cost-report.json",
        },
        "chains": {},
        "by_answer_type": {},
        "ingest_coverage": ingest_coverage(),
    }
    for chain in CHAINS:
        recs = [r for r in records if r["pipeline"] == chain]
        if not recs:
            continue
        report["chains"][chain] = aggregate(recs)
        report["by_answer_type"][chain] = by_type(recs)
    out_path = f"eval/runs/{args.stage}/report.json"
    json.dump(report, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    json.dump(freeze_manifest(args.stage), open("eval/freeze.json", "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(f"report: {out_path}（records={len(records)}）；freeze: eval/freeze.json", flush=True)
    for chain, agg in report["chains"].items():
        print(f"\n== {chain} ==")
        for m in METRICS:
            a = agg[m]
            print(f"  {m}: 失败 {a['fails']}/{a['n']}（pass {a['passes']}）")


if __name__ == "__main__":
    main()

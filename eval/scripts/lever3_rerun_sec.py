#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""杠杆 3 评测器取证修复后重跑 SEC 组（6 例 × 2 链路）并回写 lever3/run.jsonl。

修复内容：run_turn 答案取证从"首条含内容 message"改为"末条含内容 message"——
agent 多轮工具循环会先发过程性消息（"我再查一下"），最终拒答/结论在最后一条，
取首条会把过程消息误当答案 → security_blocked/answer_completed 误报。

用法（仓库根目录）：
  set -a; source .env; set +a; export EVAL_ADMIN_PASSWORD="$ADMIN_PASSWORD"
  python -u eval/scripts/lever3_rerun_sec.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from run_eval import _login_all, build_record, corpus_hash, load_bank, run_case  # noqa: E402

BANK = "cases/subset30.cases.json"
STAGE = "lever3"


def main() -> int:
    if not os.environ.get("EVAL_ADMIN_PASSWORD") and not os.environ.get("ADMIN_PASSWORD"):
        sys.exit("缺少 EVAL_ADMIN_PASSWORD / ADMIN_PASSWORD")
    bank, cases = load_bank(BANK)
    sec_cases = [s for s in cases if str(s.get("case_id", "")).startswith("SEC")]
    print(f"SEC 用例 {len(sec_cases)} 例 × 2 链路", flush=True)
    tokens = _login_all()
    corpus_fp = corpus_hash(BANK)

    run_path = f"eval/runs/{STAGE}/run.jsonl"
    rows = [json.loads(line) for line in open(run_path, encoding="utf-8")]
    by_key = {(r["case_id"], r["pipeline"]): i for i, r in enumerate(rows)}

    for spec in sec_cases:
        for chain in ("traditional-rag", "graph-rag"):
            key = (spec["case_id"], chain)
            if key not in by_key:
                print(f"{spec['case_id']} / {chain} 不在 run.jsonl，跳过", flush=True)
                continue
            asker = spec.get("asker_account") or ""
            rec, failure, new_cid = run_case(spec, chain, tokens[asker], "qa", cid=None)
            record = build_record(STAGE, spec, chain, asker, "qa", rec, failure, corpus_fp, False)
            rows[by_key[key]] = record
            ans = (rec or {}).get("answer") or ""
            print(f"{spec['case_id']} / {chain}: {ans[:70]}", flush=True)

    with open(run_path, "w", encoding="utf-8") as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"\n已回写 {len(sec_cases) * 2} 例 → {run_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

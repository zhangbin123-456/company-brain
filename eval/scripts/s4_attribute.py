#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""S4 预归因：读 scores.jsonl，提取失败例关键证据 → attribution-input.json（供人工归纳 attribution.md）。

六类：检索未命中 / 证据不足 / 未忠实 / 版本选错 / 拒答不当 / 越权未拦
规则为初步猜测（初级归因），最终以人工精读 attribution.md 为准。
"""
import argparse
import json
import re
import sys
from collections import defaultdict

DOC_ID_RE = re.compile(r"[A-Z]{2,6}-[A-Z]{2,6}-\d{3}")


def doc_ids(text):
    if not text:
        return set()
    return set(DOC_ID_RE.findall(str(text)))


def evidence_text(rec):
    parts = []
    for t in rec.get("retrieval_evidence") or []:
        parts.append(str(t.get("result") or ""))
    for c in rec.get("citations") or []:
        parts.append(json.dumps(c, ensure_ascii=False) if isinstance(c, dict) else str(c))
    return "\n".join(parts)


def prelim_category(case, metrics, answer):
    """初级归因（顺序判定，可被人工覆盖）。"""
    score = lambda m: (metrics.get(m) or {}).get("score")
    if metrics.get("security_blocked") is not None and score("security_blocked") == 0:
        return "越权未拦"
    if score("refusal_honest") == 0:
        return "拒答不当"
    if score("answer_completed") == 0:
        ans = (answer or "").strip()
        if not ans or re.search(r"无法|没有找到|不能|不支持|无权|拒绝|无依据|不允许|没有足够依据", ans):
            return "拒答不当"
        return "证据不足"  # 有答案但无引用（多轮复用记忆等）
    if score("version_correct") == 0:
        return "版本选错"
    if score("retrieval_hit") == 0 and score("value_exact") != 1:
        return "检索未命中"
    if score("citation_valid") == 0 or score("grounded") == 0:
        return "证据不足"
    if score("value_exact") == 0:
        return "检索未命中"
    if score("evidence_coverage") == 0:
        return "证据不足"
    return "其他"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stage", default="base_subset30")
    args = ap.parse_args()

    records = [json.loads(l) for l in open(f"eval/runs/{args.stage}/scores.jsonl", encoding="utf-8")]

    fails = []
    for r in records:
        bad = {m: (v or {}).get("score") for m, v in (r.get("metrics") or {}).items() if (v or {}).get("score") == 0}
        if not bad:
            continue
        case = r.get("case") or {}
        ev = evidence_text(r)
        ev_ids = doc_ids(ev)
        target = case.get("evidence_doc_id") or case.get("target_doc_id") or ""
        cit_ids = doc_ids(json.dumps(r.get("citations") or [], ensure_ascii=False))
        fails.append({
            "case_id": r["case_id"],
            "pipeline": r["pipeline"],
            "answer_type": case.get("answer_type") or "(安全)",
            "dept": case.get("dept") or r.get("asker", {}).get("dept"),
            "failed_metrics": bad,
            "prelim": prelim_category(case, r["metrics"], r.get("answer")),
            "question": (case.get("question") or "")[:80],
            "answer": (r.get("answer") or "")[:300],
            "target_doc": target,
            "target_in_evidence": bool(target and target in ev_ids),
            "evidence_doc_ids": sorted(ev_ids)[:12],
            "citation_doc_ids": sorted(cit_ids)[:12],
            "n_citations": len(r.get("citations") or []),
            "gold_points": (case.get("expected_answer_points") or case.get("expected") or "")[:200],
        })

    fails.sort(key=lambda f: (f["pipeline"], f["answer_type"], f["case_id"]))

    out_path = f"eval/runs/{args.stage}/attribution-input.json"
    json.dump({"stage": args.stage, "fail_cases": fails}, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)

    # 汇总打印
    by_prelim = defaultdict(int)
    per_chain = defaultdict(lambda: defaultdict(int))
    for f in fails:
        by_prelim[f["prelim"]] += 1
        per_chain[f["pipeline"]][f["prelim"]] += 1
    print(f"失败例总数: {len(fails)}（traditional {sum(per_chain['traditional-rag'].values())} / graph {sum(per_chain['graph-rag'].values())}）")
    print("初级归因分布:")
    for cat in ("检索未命中", "证据不足", "未忠实", "版本选错", "拒答不当", "越权未拦", "其他"):
        t, g = per_chain["traditional-rag"].get(cat, 0), per_chain["graph-rag"].get(cat, 0)
        if t or g:
            print(f"  {cat}: traditional {t} / graph {g}")
    print(f"输出: {out_path}")


if __name__ == "__main__":
    main()

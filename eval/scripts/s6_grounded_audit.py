#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""grounded 裁判抽检辅助：对每例 grounded=0，提取答案断言（数字/条款号/doc_id），
检查其在「证据文本（retrieval_evidence + citations）」中的覆盖情况，输出审计 JSON。

覆盖=断言出现在证据文本中（裁判若判"无依据"则属误判/证据截断）。
"""
import json
import re
import sys

sys.path.insert(0, "eval/scripts")
from evaluator import _significant_numbers

DOC_ID_RE = re.compile(r"[A-Z]{2,6}-[A-Z]{2,6}-\d{3}")

CLAUSE_RE = re.compile(r"第\s*[\d.]+条|^\d+\.\d+", re.M)
DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")


def assertions_of(text):
    out = set()
    out |= _significant_numbers(text)
    out |= set(DOC_ID_RE.findall(text or ""))
    for m in re.finditer(r"第\s*[\d.]+条", text or ""):
        out.add(m.group(0))
    for m in re.finditer(DATE_RE, text or ""):
        out.add(m.group(0))
    return out


def evidence_text(rec):
    """证据内容：剥离查询词回显（\"query\":\"...\"），只留检索结果内容与引用。"""
    parts = []
    for t in rec.get("retrieval_evidence") or []:
        s = str(t.get("result") or "")
        s = re.sub(r'\\?"query\\?"\s*:\s*\\?"[^"\\]*(?:\\.[^"\\]*)*\\?"', " ", s)
        parts.append(s)
    for c in rec.get("citations") or []:
        parts.append(json.dumps(c, ensure_ascii=False) if isinstance(c, dict) else str(c))
    return "\n".join(parts)


def main():
    audit = json.load(open("eval/runs/grounded-audit-input.json", encoding="utf-8"))
    rows = []
    for chain, path in (("traditional-rag", "eval/runs/base_subset30/scores.jsonl"),
                        ("graph-rag", "eval/runs/after/scores.jsonl")):
        recs = {json.loads(l)["case_id"]: json.loads(l) for l in open(path, encoding="utf-8")
                if json.loads(l)["pipeline"] == chain}
        for a in audit:
            if a["chain"] != chain:
                continue
            rec = recs[a["case_id"]]
            ev = evidence_text(rec)
            asserts = assertions_of(a["answer"])
            covered = {x: (x in ev) for x in sorted(asserts)}
            miss = [x for x, ok in covered.items() if not ok]
            rows.append({
                "case_id": a["case_id"], "chain": chain, "type": a["type"],
                "judge_comment": a["judge_comment"],
                "n_asserts": len(asserts), "miss": miss,
                "miss_rate": round(len(miss) / max(1, len(asserts)), 2),
            })
            print(f"{chain[:11]} {a['case_id']} {a['type']} | 断言 {len(asserts)} 个，证据中缺失 {len(miss)}: {miss[:8]}")
    json.dump(rows, open("eval/runs/grounded-audit-cross.json", "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)


if __name__ == "__main__":
    main()

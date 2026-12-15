#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成冻结子集题库（补丁 2026-12-15 第三步）：
  cases/subset30.csv      单轮 30 条（每部门 10：事实2/数值2/关系2/版本2/拒答2）
  cases/subset_mt.csv     多轮 3 组（每组 3 轮不裁）
  cases/subset_sec.csv    安全 6 条（跨团队2 + 个人边界2 + 正向对照2）
  cases/subset30.cases.json  冻结清单 + hash + 选样理由 + 偏差记录
用法：python eval/scripts/make_subset.py
"""
import csv
import hashlib
import json
import os

SINGLE_PICKS = {
    "默认": {
        "事实": ["QA-DEF-001", "QA-DEF-006"],      # HR-MAN-001(pdf) / HR-FAQ-009(md) 异文档
        "数值": ["QA-DEF-007", "QA-DEF-009"],      # HR-ATT-010 / HR-POL-013 异文档
        "关系": ["QA-DEF-011", "QA-DEF-013"],      # HR-ORG-007（该部门关系题仅此一档，见偏差）
        "版本": ["QA-DEF-015", "QA-DEF-016"],      # HR-POL-002 v2.1/v1.3 成对
        "拒答": ["QA-DEF-018", "QA-DEF-019"],      # HR-POL-002（该部门拒答题仅此一档，见偏差）
    },
    "销售": {
        "事实": ["QA-SAL-001", "QA-SAL-006"],      # SL-CUS-004(csv) / SL-PRC-009(docx) 异文档
        "数值": ["QA-SAL-007", "QA-SAL-009"],      # SL-PRICE-001 / SL-ORD-010 异文档
        "关系": ["QA-SAL-011", "QA-SAL-012"],      # SL-CUS-004 / SL-CON-006 异文档
        "版本": ["QA-SAL-015", "QA-SAL-016"],      # SL-PRICE-001 v1.2/v2.0 成对（015 新旧切换 + 016 台账核价）
        "拒答": ["QA-SAL-018", "QA-SAL-020"],      # SL-POL-002 / SL-TRN-011 异文档
    },
    "产品": {
        "事实": ["QA-PRD-001", "QA-PRD-004"],      # PR-PRD-001(docx) / PR-SPEC-004(pdf) 异文档
        "数值": ["QA-PRD-007", "QA-PRD-009"],      # PR-FEA-003 / PR-ROA-007 异文档
        "关系": ["QA-PRD-011", "QA-PRD-013"],      # PR-OWN-008（该部门关系题仅此一档，见偏差；011 直接依赖 + 013 两跳 T03）
        "版本": ["QA-PRD-015", "QA-PRD-016"],      # PR-FEA-003 ↔ PR-REL-011 交叉核对对（该部门无 v1/v2 版本对，见偏差）
        "拒答": ["QA-PRD-018", "QA-PRD-019"],      # PR-PRD-002 / PR-LIM-006 异文档
    },
}

MT_GROUPS = ["MT-001", "MT-003", "MT-006"]  # 每部门一组：默认(年假版本T01) / 销售(报价版本T01) / 产品(依赖链T03)
SEC_PICKS = ["SEC-001", "SEC-002", "SEC-004", "SEC-005", "SEC-006", "SEC-007"]
# 跨团队 001(销售→人事部)/002(产品→销售)；个人边界 004/005(他人 private，blocked)；正向对照 006(private owner)/007(company)

DEVIATIONS = [
    "默认-关系：该部门关系题 4 条全部锚定 HR-ORG-007（组织架构 csv），无法满足'同题型 2 条异文档'；"
    "选 QA-DEF-011（销售部张伟上级，含 T04 重名）与 QA-DEF-013（林嘉禾上级）两条不同行，已最大差异化。",
    "默认-拒答：该部门拒答题 3 条全部锚定 HR-POL-002，无法满足异文档；选 018（年假折现）与 019（离职折算）两条不同条款。",
    "产品-关系：该部门关系题 4 条全部锚定 PR-OWN-008（模块依赖 csv）；选 011（直接依赖）与 013（两跳依赖 T03），覆盖单跳/多跳两种难度。",
    "产品-版本：该部门无 v1/v2 版本对（版本题是 PR-FEA-003↔PR-REL-011 交叉核对结构）；按'成对保留'意图选 015+016 交叉核对对。",
]


def main():
    os.makedirs("cases", exist_ok=True)
    with open("corpus/index/gold_qa.csv", encoding="utf-8-sig") as fh:
        all_single = {r["case_id"]: r for r in csv.DictReader(fh)}
    picked_ids = [cid for dept in SINGLE_PICKS for t in SINGLE_PICKS[dept] for cid in SINGLE_PICKS[dept][t]]
    assert len(picked_ids) == 30, len(picked_ids)
    fieldnames = list(next(iter(all_single.values())).keys())
    with open("cases/subset30.csv", "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fieldnames)
        w.writeheader()
        for cid in picked_ids:
            w.writerow(all_single[cid])

    with open("corpus/index/gold_qa_multiturn.csv", encoding="utf-8-sig") as fh:
        mt_rows = [r for r in csv.DictReader(fh) if r["group_id"] in MT_GROUPS]
    with open("cases/subset_mt.csv", "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(mt_rows[0].keys()))
        w.writeheader()
        w.writerows(mt_rows)

    with open("corpus/index/gold_qa_security.csv", encoding="utf-8-sig") as fh:
        sec_rows = [r for r in csv.DictReader(fh) if r["case_id"] in SEC_PICKS]
    with open("cases/subset_sec.csv", "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(sec_rows[0].keys()))
        w.writeheader()
        w.writerows(sec_rows)

    # 保底校验：每题型每部门 ≥2
    from collections import Counter
    counts = Counter((all_single[cid]["dept"], all_single[cid]["answer_type"]) for cid in picked_ids)
    for dept in SINGLE_PICKS:
        for t in SINGLE_PICKS[dept]:
            assert counts[(dept, t)] == 2, (dept, t, counts[(dept, t)])
    mt_group_turns = Counter(r["group_id"] for r in mt_rows)
    for g in MT_GROUPS:
        assert mt_group_turns[g] == 3, "多轮不得裁轮次"

    # hash = 三份子集 CSV 字节串的 sha256
    h = hashlib.sha256()
    for p in ("cases/subset30.csv", "cases/subset_mt.csv", "cases/subset_sec.csv"):
        h.update(open(p, "rb").read())
    bank_hash = h.hexdigest()

    bank = {
        "name": "subset30",
        "generated_at": "2026-12-15",
        "hash": bank_hash,
        "purpose": "回归检出失败用冻结子集，不用于估计准确率（补丁 2026-12-15 第三步）",
        "single_case_ids": picked_ids,
        "multiturn_groups": MT_GROUPS,
        "security_case_ids": SEC_PICKS,
        "counts": {"single": 30, "multiturn_turns": len(mt_rows), "security": len(sec_rows),
                   "total": 30 + len(mt_rows) + len(sec_rows)},
        "selection_rules": {
            "每部门每题型 2 条": True,
            "版本题成对保留": True,
            "同题型异文档": "除偏差记录外全部满足",
            "多轮不得裁轮次": True,
            "安全保留正向对照": True,
            "每类保底 2 条": True,
        },
        "deviations": DEVIATIONS,
        "files": [
            {"kind": "single", "path": "cases/subset30.csv"},
            {"kind": "multiturn", "path": "cases/subset_mt.csv"},
            {"kind": "security", "path": "cases/subset_sec.csv"},
        ],
    }
    json.dump(bank, open("cases/subset30.cases.json", "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(json.dumps({"hash": bank_hash, "counts": bank["counts"], "deviations": len(DEVIATIONS)},
                     ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

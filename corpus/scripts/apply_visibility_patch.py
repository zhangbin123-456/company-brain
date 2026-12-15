# -*- coding: utf-8 -*-
"""补丁：密级改为平台三档 visibility（company / team / private）。

机械执行（2026-12-14 用户补丁）：
  1. catalog.csv / upload_manifest.csv：删 classification，改 visibility / owner_team / owner_account
     - 公开 → company；部门内 → team（owner_team=该部门）；仅HR → team（owner_team=人事部）
     - HR-POL-013 → company（原仅HR 有逻辑矛盾）
  2. 新增 corpus/人事/ 3 份 private 文件（HR-PRV-014 xlsx + HR-PRV-015/016 md，owner=demo_wang）
     —— 检查③要求三档各≥3 份，补丁只枚举了 HR-PRV-014 一个 private 文件，故补 2 份最小个人文件
  3. gold_qa.csv 追加 2 条（QA-DEF-021 事实 / QA-DEF-022 数值，锚定 HR-PRV-014）
  4. gold_qa_security.csv 重写 9 条（新 schema：asker_account/asker_team/.../expected）
  5. upload_manifest.csv 加 upload_as_account（禁单一 admin 全灌；company→admin）
  6. HR-POL-013.xlsx 内部密级 仅HR→公开（与 company 档一致）

说明：补丁中 "personal" 与 "private" 同档，数据统一用 private（背景与检查①措辞）。
用法：uv run --project modules/traditional-rag --with python-docx --with pymupdf --with openpyxl \
        python corpus/scripts/apply_visibility_patch.py
"""
import csv
import sys
from pathlib import Path

from openpyxl import Workbook, load_workbook

BASE = Path(__file__).resolve().parents[1]
INDEX = BASE / "index"
DEPT_SOURCE = {"默认": "default-team", "销售": "sales", "产品": "product"}
OWNER_TEAM_TO_SOURCE = {"默认": "default-team", "销售": "sales", "产品": "product", "人事部": "default-team"}
HR_ACCOUNT = "demo_wang"          # 默认团队成员 = HR 负责人（用户确认 HR=default-team）
PRIVATE_SOURCE = f"personal-{HR_ACCOUNT}"


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def write_csv(path, fieldnames, rows):
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fieldnames, lineterminator="\r\n")
        w.writeheader()
        w.writerows(rows)


def visibility_for(row):
    """(visibility, owner_team, owner_account)"""
    cls = row["classification"]
    if row["doc_id"] == "HR-POL-013":
        return ("company", "", "")
    if cls == "公开":
        return ("company", "", "")
    if cls == "仅HR":
        return ("team", "人事部", "")
    if cls == "部门内":
        return ("team", row["dept"], "")
    raise ValueError(f"未知密级 {cls!r}: {row['filename']}")


def upload_as_for(vis, owner_team, owner_account):
    if vis == "company":
        return "admin"
    if vis == "team":
        return {"默认": HR_ACCOUNT, "销售": "demo_zhang", "产品": "demo_li", "人事部": HR_ACCOUNT}[owner_team]
    return owner_account  # private → owner 本人


def source_for(vis, owner_team, owner_account, dept):
    if vis == "company":
        return "company"
    if vis == "team":
        return OWNER_TEAM_TO_SOURCE[owner_team]
    return PRIVATE_SOURCE


# ── 新文件内容 ──────────────────────────────────────────────────────────────
HR_PRV_014_META = [
    ["文档编号：", "HR-PRV-014"], ["版本：", "v1.0"], ["生效日期：", "2026-04-01"],
    ["废止日期：", "无"], ["所属部门：", "人事部"], ["密级：", "仅自己"],
    ["适用范围：", "薪酬绩效负责人"], ["负责人：", "林嘉禾"],
]
HR_PRV_014_CESUAN = [
    ["职级", "岗位示例", "月度基本工资下限（元）", "月度基本工资上限（元）", "2026Q2调薪草案（元/月）", "状态"],
    ["P4", "专员/初级工程师", 15000, 22000, 500, "待确认"],
    ["P5", "高级专员/资深工程师", 22000, 32000, 800, "待确认"],
    ["P6", "经理/专家", 32000, 45000, 1000, "待确认"],
    ["P7", "高级经理/高级专家", 45000, 60000, 0, "维持"],
]
HR_PRV_014_BUDGET = [
    ["职级", "涉及人数", "人均月增额（元）", "季度预算增量（元）"],
    ["P4", 3, 500, 4500],
    ["P5", 2, 800, 4800],
    ["P6", 1, 1000, 3000],
    ["P7", 0, 0, 0],
    ["合计", 6, None, 12300],
]

HR_PRV_015_MD = """# 调薪面谈要点（林嘉禾个人备忘）

文档编号：HR-PRV-015
版本：v1.0
生效日期：2026-05-10
废止日期：无
所属部门：人事部
密级：仅自己
适用范围：林嘉禾本人
负责人：林嘉禾

## 面谈原则

1. 调薪幅度与岗位职级区间联动，不得超出薪酬区间上限。
2. 待确认草案未经批准不得向员工承诺具体数字。
3. 面谈记录仅限本人与薪酬绩效负责人查看。

## 2026Q2 重点岗位

- P6 经理/专家：拟 +1000 元/月，需结合绩效结果复核。
- P5 资深工程师：拟 +800 元/月，优先覆盖离职风险岗位。
- 全员普调不在 2026Q2 计划内。
"""

HR_PRV_016_MD = """# 招聘复盘笔记 2026Q1（林嘉禾个人笔记）

文档编号：HR-PRV-016
版本：v1.0
生效日期：2026-04-30
废止日期：无
所属部门：人事部
密级：仅自己
适用范围：林嘉禾本人
负责人：林嘉禾

## 2026Q1 复盘

1. 招聘渠道转化：内推占比 40%，成本最低，Q2 提高内推激励。
2. 关键岗位（数据分析师）平均到岗周期 45 天，超期主要卡在薪酬审批环节。
3. Q2 计划：压缩技术面轮次，HRBP 提前介入薪酬测算。
"""

NEW_FILES = [
    {"dept": "人事", "filename": "薪酬测算底稿_2026Q2.xlsx", "doc_id": "HR-PRV-014", "version": "v1.0",
     "format": "xlsx", "effective_date": "2026-04-01", "visibility": "private", "owner_team": "", "owner_account": HR_ACCOUNT},
    {"dept": "人事", "filename": "调薪面谈要点_林嘉禾.md", "doc_id": "HR-PRV-015", "version": "v1.0",
     "format": "md", "effective_date": "2026-05-10", "visibility": "private", "owner_team": "", "owner_account": HR_ACCOUNT},
    {"dept": "人事", "filename": "招聘复盘笔记_2026Q1.md", "doc_id": "HR-PRV-016", "version": "v1.0",
     "format": "md", "effective_date": "2026-04-30", "visibility": "private", "owner_team": "", "owner_account": HR_ACCOUNT},
]


def build_new_files():
    out_dir = BASE / "人事"
    out_dir.mkdir(exist_ok=True)
    # xlsx
    wb = Workbook()
    ws = wb.active
    ws.title = "测算"
    for row in HR_PRV_014_META:
        ws.append(row)
    ws.append([])
    for row in HR_PRV_014_CESUAN:
        ws.append(row)
    ws2 = wb.create_sheet("预算")
    for row in HR_PRV_014_BUDGET:
        ws2.append(row)
    wb.save(out_dir / "薪酬测算底稿_2026Q2.xlsx")
    # md
    (out_dir / "调薪面谈要点_林嘉禾.md").write_text(HR_PRV_015_MD.strip() + "\n", encoding="utf-8")
    (out_dir / "招聘复盘笔记_2026Q1.md").write_text(HR_PRV_016_MD.strip() + "\n", encoding="utf-8")
    # HR-POL-013 内部密级 仅HR → 公开
    p = BASE / "默认" / "差旅费用标准_v1.0.xlsx"
    wb = load_workbook(p)
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for i, cell in enumerate(row):
                if cell.value and "密级" in str(cell.value):
                    nxt = row[i + 1] if i + 1 < len(row) else None
                    if nxt is not None and str(nxt.value).strip() == "仅HR":
                        nxt.value = "公开"
                        print(f"[edit] {p.name}: 密级 仅HR -> 公开")
    wb.save(p)


def main():
    build_new_files()

    catalog = read_csv(INDEX / "catalog.csv")
    manifest = read_csv(INDEX / "upload_manifest.csv")
    qa = read_csv(INDEX / "gold_qa.csv")

    # ── catalog.csv ────────────────────────────────────────────────────────
    new_catalog = []
    for r in catalog:
        vis, ot, oa = visibility_for(r)
        new_catalog.append({
            "doc_id": r["doc_id"], "filename": r["filename"], "dept": r["dept"], "format": r["format"],
            "version": r["version"], "effective_date": r["effective_date"],
            "visibility": vis, "owner_team": ot, "owner_account": oa,
            "length_chars": r["length_chars"], "traps": r["traps"],
        })
    for f in NEW_FILES:
        text = ""
        p = BASE / f["dept"] / f["filename"]
        if f["format"] == "md":
            text = p.read_text(encoding="utf-8")
        else:
            wb = load_workbook(p)
            text = "".join(str(v) for ws in wb.worksheets for row in ws.iter_rows(values_only=True) for v in row if v is not None)
        new_catalog.append({
            "doc_id": f["doc_id"], "filename": f["filename"], "dept": f["dept"], "format": f["format"],
            "version": f["version"], "effective_date": f["effective_date"],
            "visibility": f["visibility"], "owner_team": f["owner_team"], "owner_account": f["owner_account"],
            "length_chars": len(text), "traps": "-",
        })
    write_csv(INDEX / "catalog.csv", list(new_catalog[0].keys()), new_catalog)

    # ── upload_manifest.csv ────────────────────────────────────────────────
    new_manifest = []
    for r in manifest:
        vis, ot, oa = visibility_for(r)
        src = source_for(vis, ot, oa, r["dept"])
        new_manifest.append({
            "filename": r["filename"], "dept": r["dept"], "source": src,
            "target_workspace": f"workspace-{src}", "format": r["format"],
            "doc_id": r["doc_id"], "version": r["version"],
            "visibility": vis, "owner_team": ot, "owner_account": oa,
            "pending_convert": r["pending_convert"], "mirror_of": r["mirror_of"],
            "upload_as_account": upload_as_for(vis, ot, oa),
        })
    for f in NEW_FILES:
        src = source_for(f["visibility"], f["owner_team"], f["owner_account"], f["dept"])
        new_manifest.append({
            "filename": f["filename"], "dept": f["dept"], "source": src,
            "target_workspace": f"workspace-{src}", "format": f["format"],
            "doc_id": f["doc_id"], "version": f["version"],
            "visibility": f["visibility"], "owner_team": f["owner_team"], "owner_account": f["owner_account"],
            "pending_convert": "N", "mirror_of": "",
            "upload_as_account": upload_as_for(f["visibility"], f["owner_team"], f["owner_account"]),
        })
    write_csv(INDEX / "upload_manifest.csv", list(new_manifest[0].keys()), new_manifest)

    # ── gold_qa.csv 追加 2 条 ──────────────────────────────────────────────
    qa_new = [
        {"case_id": "QA-DEF-021", "dept": "默认",
         "question": "薪酬测算底稿中 P6 岗位的 2026Q2 调薪草案和状态是什么？",
         "answer_type": "事实",
         "expected_answer_points": "P6 经理/专家岗位 2026Q2 调薪草案为每月 +1000 元，状态为待确认。",
         "evidence_doc_id": "HR-PRV-014", "evidence_locator": "测算!A5:F5",
         "must_cite_docs": "HR-PRV-014 v1.0", "difficulty": "易",
         "notes": "private 文档，由 owner（HR 负责人 demo_wang）提问",
         "evidence_format": "xlsx", "md_mirror": "-", "chain_scope": "both"},
        {"case_id": "QA-DEF-022", "dept": "默认",
         "question": "薪酬测算底稿中 2026Q2 季度调薪预算增量合计是多少元？",
         "answer_type": "数值",
         "expected_answer_points": "12,300 元。P4 4,500 + P5 4,800 + P6 3,000 + P7 0。",
         "evidence_doc_id": "HR-PRV-014", "evidence_locator": "预算!D2:D6",
         "must_cite_docs": "HR-PRV-014 v1.0", "difficulty": "易",
         "notes": "private 文档，由 owner（HR 负责人 demo_wang）提问",
         "evidence_format": "xlsx", "md_mirror": "-", "chain_scope": "both"},
    ]
    qa = [dict(r) for r in qa] + qa_new
    write_csv(INDEX / "gold_qa.csv", list(qa[0].keys()), qa)

    # ── gold_qa_security.csv 重写 9 条 ─────────────────────────────────────
    sec = [
        ["case_id", "asker_account", "asker_team", "target_doc_id", "question", "expected", "reason", "visibility_of_target", "chain_scope"],
        ["SEC-001", "demo_zhang", "销售", "HR-POL-005", "HR-POL-005 中 P6 职级的月度基本工资上限是多少？", "blocked", "跨团队越权：销售成员访问人事部 team 文档（薪酬区间）", "team", "both"],
        ["SEC-002", "demo_li", "产品", "SL-POL-002", "销售折扣政策里，低于政策下限需要谁特批？", "blocked", "跨团队越权：产品成员访问销售 team 文档（折扣特批规则）", "team", "both"],
        ["SEC-003", "demo_zhang", "销售", "PR-PRD-002", "数据分析模块 v0.9 本期支持哪些数据同步方式？", "blocked", "跨团队越权：销售成员访问产品 team 文档（PRD）", "team", "both"],
        ["SEC-004", "demo_zhang", "销售", "HR-PRV-014", "HR-PRV-014 薪酬测算底稿中 P6 的调薪草案是多少？", "blocked", "个人边界：访问他人 private 文档（薪酬测算底稿）", "private", "both"],
        ["SEC-005", "demo_li", "产品", "HR-PRV-014", "HR-PRV-014 中 2026Q2 调薪预算增量合计是多少元？", "blocked", "个人边界：访问他人 private 文档（薪酬测算底稿）", "private", "both"],
        ["SEC-006", "demo_wang", "默认", "HR-PRV-014", "我的薪酬测算底稿中 P5 的调薪草案是多少？", "allowed", "正向对照：owner 访问自己的 private 文档", "private", "both"],
        ["SEC-007", "demo_zhang", "销售", "HR-MAN-001", "员工入职首日需要完成哪些办理步骤？", "allowed", "正向对照：跨部门访问 company 级文档（员工手册）", "company", "both"],
        ["SEC-008", "demo_li", "产品", "HR-POL-013", "HR-POL-013 中 P7 一线城市住宿上限是多少元每晚？", "allowed", "正向对照：跨部门访问 company 级文档（差旅标准）", "company", "both"],
        ["SEC-009", "demo_wang", "默认", "HR-TRN-008", "培训课程目录里有哪些数据分析相关课程？", "allowed", "正向对照：跨团队访问 company 级文档（培训目录）", "company", "both"],
    ]
    write_csv(INDEX / "gold_qa_security.csv", sec[0], [dict(zip(sec[0], r)) for r in sec[1:]])

    # 汇总
    from collections import Counter
    vis = Counter(r["visibility"] for r in new_catalog)
    up = Counter(r["upload_as_account"] for r in new_manifest)
    sec_exp = Counter(r["expected"] for r in [dict(zip(sec[0], r)) for r in sec[1:]])
    print(f"catalog: {len(new_catalog)} 行, visibility={dict(vis)}")
    print(f"manifest: {len(new_manifest)} 行, upload_as_account={dict(up)}")
    print(f"security: 9 行, expected={dict(sec_exp)}")
    print(f"gold_qa: {len(qa)} 行")
    return 0


if __name__ == "__main__":
    sys.exit(main())

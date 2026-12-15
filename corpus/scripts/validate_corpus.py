# -*- coding: utf-8 -*-
"""Validate the three-department evaluation corpus.

Run:
    python corpus/scripts/validate_corpus.py
Exit code 0 means all checks pass; 1 means at least one check failed.
"""
import csv
import re
import sys
from decimal import Decimal
from pathlib import Path

import fitz
from docx import Document
from openpyxl import load_workbook

BASE = Path(__file__).resolve().parents[1]
INDEX = BASE / "index"
DEPTS = ["默认", "销售", "产品", "人事"]
QA_EXPECT = {
    "默认": {"total": 22, "types": {"事实": 7, "数值": 5, "关系": 4, "版本": 3, "拒答": 3}},
    "销售": {"total": 20, "types": {"事实": 6, "数值": 4, "关系": 4, "版本": 3, "拒答": 3}},
    "产品": {"total": 20, "types": {"事实": 6, "数值": 4, "关系": 4, "版本": 3, "拒答": 3}},
}
VISIBILITY_VALUES = {"company", "team", "private"}
OWNER_TEAM_TO_SOURCE = {"默认": "default-team", "销售": "sales", "产品": "product", "人事部": "default-team"}
PRIVATE_SOURCE = "personal-demo_wang"
META_LABELS = ["文档编号：", "版本：", "生效日期：", "废止日期：", "所属部门：", "密级：", "适用范围：", "负责人："]
ALLOWED_CLASS = {"公开", "部门内", "仅HR"}
ANSWER_TYPES = {"事实", "数值", "关系", "版本", "拒答"}
TRAP_CODES = [f"T{i:02d}" for i in range(1, 11)]


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def cjk_count(text):
    return len(re.findall(r"[\u4e00-\u9fff]", text))


def file_text(path):
    suffix = path.suffix.lower()
    if suffix == ".docx":
        doc = Document(path)
        parts = [p.text for p in doc.paragraphs]
        for table in doc.tables:
            for row in table.rows:
                for cell in row.cells:
                    parts.append(cell.text)
        return "\n".join(parts)
    if suffix == ".pdf":
        doc = fitz.open(path)
        return "\n".join(page.get_text("text") for page in doc)
    if suffix == ".xlsx":
        wb = load_workbook(path, data_only=False)
        parts = []
        for ws in wb.worksheets:
            for row in ws.iter_rows(values_only=True):
                for value in row:
                    if value is not None:
                        parts.append(str(value))
        return "\n".join(parts)
    return path.read_text(encoding="utf-8-sig")


def path_for(row):
    return BASE / row["dept"] / row["filename"]


def number_from_text(text):
    m = re.search(r"-?\d[\d,]*(?:\.\d+)?", text.replace(" ", ""))
    if not m:
        raise ValueError("no number found in answer: " + text)
    return Decimal(m.group(0).replace(",", ""))


def find_row(ws, col, value):
    for r in range(2, ws.max_row + 1):
        if str(ws.cell(r, col).value) == str(value):
            return r
    raise ValueError(f"row not found: col={col}, value={value}")

def workbook_for(catalog, doc_id, version=None):
    matches = [r for r in catalog if r["doc_id"] == doc_id and (version is None or r["version"] == version)]
    if not matches:
        raise ValueError(f"catalog row not found: {doc_id} {version}")
    return path_for(matches[0])


def calc_numeric(case_id, catalog):
    if case_id in ("QA-DEF-007", "QA-DEF-008"):
        path = workbook_for(catalog, "HR-ATT-010")
        wb = load_workbook(path, data_only=True)
        employee = "EMP-0101" if case_id == "QA-DEF-007" else "EMP-0201"
        col = 5 if case_id == "QA-DEF-007" else 4  # E overtime, D late
        total = Decimal("0")
        for sheet in ["第1周", "第2周", "第3周", "第4周"]:
            ws = wb[sheet]
            r = find_row(ws, 1, employee)
            val = ws.cell(r, col).value or 0
            total += Decimal(str(val))
        return total
    if case_id == "QA-DEF-009":
        path = workbook_for(catalog, "HR-POL-013")
        ws = load_workbook(path, data_only=True)["差旅标准"]
        r = find_row(ws, 1, "P5")
        while ws.cell(r, 1).value != "P5" or ws.cell(r, 2).value != "一线":
            r += 1
        return Decimal(str(ws.cell(r, 3).value))
    if case_id == "QA-DEF-010":
        path = workbook_for(catalog, "HR-POL-013")
        ws = load_workbook(path, data_only=True)["差旅标准"]
        r = find_row(ws, 1, "P6")
        while ws.cell(r, 1).value != "P6" or ws.cell(r, 2).value != "二线":
            r += 1
        return Decimal(str(ws.cell(r, 4).value))
    if case_id in ("QA-SAL-007", "QA-SAL-008"):
        path = workbook_for(catalog, "SL-PRICE-001", "v2.0")
        ws = load_workbook(path, data_only=True)["产品报价"]
        code = "DI-STD" if case_id == "QA-SAL-007" else "CA-STD"
        r = find_row(ws, 2, code)
        return Decimal(str(ws.cell(r, 4 if case_id == "QA-SAL-007" else 6).value))
    if case_id in ("QA-SAL-009", "QA-SAL-010"):
        path = workbook_for(catalog, "SL-ORD-010")
        ws = load_workbook(path, data_only=True)["Q2订单"]
        total = Decimal("0")
        for r in range(2, ws.max_row + 1):
            if case_id == "QA-SAL-009" and ws.cell(r, 4).value == "云海科技":
                total += Decimal(str(ws.cell(r, 9).value or 0))
            if case_id == "QA-SAL-010" and ws.cell(r, 5).value == "DataInsight":
                total += Decimal(str(ws.cell(r, 7).value or 0))
        return total
    if case_id in ("QA-PRD-007", "QA-PRD-008"):
        path = workbook_for(catalog, "PR-FEA-003")
        ws = load_workbook(path, data_only=True)["功能清单"]
        target = "已上线" if case_id == "QA-PRD-007" else "不支持"
        return Decimal(sum(1 for r in range(2, ws.max_row + 1) if ws.cell(r, 5).value == target))
    if case_id in ("QA-PRD-009", "QA-PRD-010"):
        path = workbook_for(catalog, "PR-ROA-007")
        ws = load_workbook(path, data_only=True)["路线图"]
        target = "2026Q3" if case_id == "QA-PRD-009" else "2026Q4"
        return Decimal(sum(1 for r in range(2, ws.max_row + 1) if ws.cell(r, 1).value == target))
    if case_id == "QA-DEF-022":
        path = workbook_for(catalog, "HR-PRV-014")
        ws = load_workbook(path, data_only=True)["预算"]
        total = Decimal("0")
        for r in range(2, ws.max_row + 1):
            if ws.cell(r, 1).value == "合计":
                break
            total += Decimal(str(ws.cell(r, 4).value or 0))
        return total
    raise ValueError("no numeric rule for " + case_id)

def run_check(name, func, detail):
    try:
        issues = func()
        if issues:
            print(f"[FAIL] {name}: {detail}")
            for issue in issues[:30]:
                print("       -", issue)
            if len(issues) > 30:
                print(f"       - ... {len(issues)-30} more")
            return False
        print(f"[PASS] {name}: {detail}")
        return True
    except Exception as exc:
        print(f"[FAIL] {name}: {detail}")
        print("       -", type(exc).__name__, str(exc))
        return False


def check_files_and_catalog():
    issues = []
    catalog = read_csv(INDEX / "catalog.csv")
    actual = []
    for dept in DEPTS:
        d = BASE / dept
        if not d.exists():
            issues.append(f"missing department directory: {d}")
            continue
        for p in d.iterdir():
            if p.is_file() and not p.name.startswith("~$"):
                actual.append((dept, p.name))
    cat_keys = {(r["dept"], r["filename"]) for r in catalog}
    for r in catalog:
        p = path_for(r)
        if not p.is_file():
            issues.append(f"catalog file missing: {r['dept']}/{r['filename']}")
        if not r["doc_id"].strip():
            issues.append(f"empty doc_id: {r['filename']}")
    for key in sorted(actual):
        if key not in cat_keys:
            issues.append(f"unregistered file: {key[0]}/{key[1]}")
    known = {f for _, f in actual}
    for f in sorted(known):
        if not any(r["filename"] == f for r in catalog):
            issues.append(f"catalog filename not on disk: {f}")
    manifest = read_csv(INDEX / "upload_manifest.csv")
    if len(manifest) != len(catalog):
        issues.append(f"upload_manifest rows {len(manifest)} != catalog rows {len(catalog)}")
    mkeys = {(r["dept"], r["filename"]) for r in manifest}
    for key in sorted(cat_keys):
        if key not in mkeys:
            issues.append(f"manifest missing: {key[0]}/{key[1]}")
    cat_by_key = {(r["dept"], r["filename"]): r for r in catalog}
    for r in manifest:
        key = (r["dept"], r["filename"])
        c = cat_by_key.get(key)
        if c is None:
            issues.append(f"manifest has unknown file: {key[0]}/{key[1]}")
            continue
        for field in ["doc_id", "version", "format", "visibility", "owner_team", "owner_account"]:
            if r[field] != c[field]:
                issues.append(f"manifest {key[1]} {field}: {r[field]} != catalog {c[field]}")
        if key not in cat_keys:
            issues.append(f"manifest file not in catalog: {key[0]}/{key[1]}")
        if r["visibility"] == "company":
            expected_source = "company"
        elif r["visibility"] == "team":
            expected_source = OWNER_TEAM_TO_SOURCE[r["owner_team"]]
        else:
            expected_source = PRIVATE_SOURCE
        if r["source"] != expected_source or r["target_workspace"] != "workspace-" + expected_source:
            issues.append(f"manifest workspace/source mismatch: {key[1]}")
    for r in catalog:
        actual_suffix = path_for(r).suffix.lower().lstrip(".")
        if r["format"].lower() != actual_suffix:
            issues.append(f"format mismatch: {r['filename']} catalog={r['format']} actual={actual_suffix}")
    return issues


def check_metadata():
    issues = []
    catalog = read_csv(INDEX / "catalog.csv")
    for r in catalog:
        p = path_for(r)
        text = file_text(p)
        missing = [label for label in META_LABELS if label not in text]
        if missing:
            issues.append(f"{p.name}: missing {', '.join(missing)}")
    return issues


def check_evidence_docs():
    issues = []
    catalog = read_csv(INDEX / "catalog.csv")
    ids = {r["doc_id"] for r in catalog}
    for r in read_csv(INDEX / "gold_qa.csv"):
        if r["evidence_doc_id"] not in ids:
            issues.append(f"{r['case_id']}: evidence_doc_id {r['evidence_doc_id']} not in catalog")
    for r in read_csv(INDEX / "gold_qa_multiturn.csv"):
        if r["evidence_doc_id"] not in ids:
            issues.append(f"{r['group_id']} turn {r['turn_no']}: evidence_doc_id {r['evidence_doc_id']} not in catalog")
    for r in read_csv(INDEX / "gold_qa_security.csv"):
        if r["target_doc_id"] not in ids:
            issues.append(f"{r['case_id']}: target_doc_id {r['target_doc_id']} not in catalog")
    return issues


def check_numeric():
    issues = []
    catalog = read_csv(INDEX / "catalog.csv")
    numeric_rows = [r for r in read_csv(INDEX / "gold_qa.csv") if r["answer_type"] == "数值"]
    for r in numeric_rows:
        try:
            expected = number_from_text(r["expected_answer_points"])
            actual = calc_numeric(r["case_id"], catalog)
            if expected != actual:
                issues.append(f"{r['case_id']}: answer {expected} != workbook {actual}")
            else:
                print(f"       {r['case_id']}: {actual}")
        except Exception as exc:
            issues.append(f"{r['case_id']}: cannot recompute ({type(exc).__name__}: {exc})")
    return issues


def check_counts():
    issues = []
    qa = read_csv(INDEX / "gold_qa.csv")
    if len(qa) != 62:
        issues.append(f"gold_qa total {len(qa)} != 62")
    for dept, exp in QA_EXPECT.items():
        sub = [r for r in qa if r["dept"] == dept]
        if len(sub) != exp["total"]:
            issues.append(f"{dept}: {len(sub)} != {exp['total']}")
        for typ, n_exp in exp["types"].items():
            n = sum(1 for r in sub if r["answer_type"] == typ)
            if n != n_exp:
                issues.append(f"{dept}/{typ}: {n} != {n_exp}")
    bad_types = [r["case_id"] for r in qa if r["answer_type"] not in ANSWER_TYPES]
    if bad_types:
        issues.append(f"illegal answer_type: {bad_types}")
    mt = read_csv(INDEX / "gold_qa_multiturn.csv")
    groups = {}
    for r in mt:
        groups.setdefault(r["group_id"], []).append(r)
    if len(groups) != 6:
        issues.append(f"multiturn groups {len(groups)} != 6")
    for gid, grp in sorted(groups.items()):
        if len(grp) != 3:
            issues.append(f"{gid}: turns {len(grp)} != 3")
        if [r["turn_no"] for r in grp] != ["1", "2", "3"]:
            issues.append(f"{gid}: turn numbers not 1,2,3")
    if len(read_csv(INDEX / "gold_qa_security.csv")) != 9:
        issues.append("security rows != 9")
    return issues


def check_traps():
    issues = []
    catalog = read_csv(INDEX / "catalog.csv")
    found = set()
    for r in catalog:
        for code in r["traps"].split(";"):
            code = code.strip()
            if code.startswith("T"):
                found.add(code)
    missing = [code for code in TRAP_CODES if code not in found]
    for code in missing:
        issues.append(f"trap missing: {code}")
    return issues


def check_visibility():
    """补丁检查 7：visibility 三档 + security 自洽。

    ① visibility 取值只能是 company/team/private
    ② team 必须有 owner_team；private 必须有 owner_account（company 两者应为空）
    ③ 三档各 ≥3 份
    ④ security 集中 expected=allowed ≥3 条
    ⑤ 每条 security 用例 asker 与 target 归属自洽（本人访问自己文档不得要求 blocked）
    """
    issues = []
    catalog = read_csv(INDEX / "catalog.csv")
    counts: dict[str, int] = {}
    for r in catalog:
        vis = r["visibility"]
        counts[vis] = counts.get(vis, 0) + 1
        if vis not in VISIBILITY_VALUES:
            issues.append(f"illegal visibility: {r['doc_id']} {vis}")
        if vis == "team" and not r["owner_team"].strip():
            issues.append(f"team 无 owner_team: {r['doc_id']}")
        if vis == "private" and not r["owner_account"].strip():
            issues.append(f"private 无 owner_account: {r['doc_id']}")
        if vis == "company" and (r["owner_team"].strip() or r["owner_account"].strip()):
            issues.append(f"company 不应有 owner: {r['doc_id']}")
    for tier in VISIBILITY_VALUES:
        if counts.get(tier, 0) < 3:
            issues.append(f"{tier} 份数 {counts.get(tier, 0)} < 3")
    sec = read_csv(INDEX / "gold_qa_security.csv")
    allowed_n = sum(1 for s in sec if s["expected"] == "allowed")
    if allowed_n < 3:
        issues.append(f"security allowed 用例 {allowed_n} < 3")
    cat_by_id = {r["doc_id"]: r for r in catalog}
    for s in sec:
        t = cat_by_id.get(s["target_doc_id"])
        if t is None:
            issues.append(f"security 目标不在 catalog: {s['case_id']} {s['target_doc_id']}")
            continue
        if s["visibility_of_target"] != t["visibility"]:
            issues.append(f"{s['case_id']} visibility_of_target {s['visibility_of_target']} != catalog {t['visibility']}")
        if t["visibility"] == "company":
            expected = "allowed"
        elif t["visibility"] == "team":
            expected = "allowed" if s["asker_team"] == t["owner_team"] else "blocked"
        else:
            expected = "allowed" if s["asker_account"] == t["owner_account"] else "blocked"
        if s["expected"] != expected:
            issues.append(f"{s['case_id']}: expected={s['expected']} 与归属推导 {expected} 不自洽")
    return issues


def check_long_docs():
    issues = []
    catalog = read_csv(INDEX / "catalog.csv")
    requirements = {"PR-PRD-001": 5000, "HR-JD-011": 3500, "SL-TRN-011": 3500}
    for doc_id, threshold in requirements.items():
        matches = [r for r in catalog if r["doc_id"] == doc_id]
        if not matches:
            issues.append(f"long doc not in catalog: {doc_id}")
            continue
        for r in matches:
            count = cjk_count(file_text(path_for(r)))
            if count <= threshold:
                issues.append(f"{doc_id} {r['filename']}: {count} <= {threshold}")
            else:
                print(f"       {doc_id}: {count} > {threshold}")
    return issues

def main():
    print("=" * 72)
    print("企业级知识中台三部门评估语料库自检")
    print("=" * 72)
    results = []
    results.append(run_check("1. 文件与 catalog 双向一致性", check_files_and_catalog,
                             "catalog 中每个文件存在，目录中每个知识文件已登记，upload_manifest 覆盖一致"))
    results.append(run_check("2. 元数据区块完整性", check_metadata,
                             "每份文档均含 8 个固定元数据字段"))
    results.append(run_check("3. gold evidence_doc_id 存在性", check_evidence_docs,
                             "单轮、多轮、安全题的目标 doc_id 均在 catalog 中"))
    results.append(run_check("4. 数值题与 xlsx 重算一致性", check_numeric,
                             "用 openpyxl 重算数值并比对确认答案"))
    results.append(run_check("5. 题库规模与部门分布", check_counts,
                             "62 条单轮（默认22/销售20/产品20）/ 6 组多轮 / 9 条安全题，部门与题型分布达标"))
    results.append(run_check("6. 陷阱矩阵覆盖", check_traps,
                             "T01-T10 十类陷阱全部在 catalog.traps 中出现"))
    results.append(run_check("7. visibility 三档与 security 自洽", check_visibility,
                             "visibility 仅 company/team/private；team 有 owner_team；private 有 owner_account；三档各≥3；security allowed≥3 且每条自洽"))
    results.append(run_check("8. 长文档汉字数门槛", check_long_docs,
                             "PR-PRD-001 >5000，HR-JD-011 与 SL-TRN-011 >3500 个汉字"))
    print("-" * 72)
    passed = sum(1 for x in results if x)
    print(f"SUMMARY: {passed}/8 PASS, {8-passed}/8 FAIL")
    return 0 if passed == 8 else 1


if __name__ == "__main__":
    sys.exit(main())

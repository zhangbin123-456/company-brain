# -*- coding: utf-8 -*-
"""为 corpus/ 中 21 份 docx/pdf 生成 Markdown 镜像（doc_id 不变）。

用法：
    uv run --project modules/traditional-rag --with python-docx --with pymupdf \
        python corpus/scripts/build_md_mirrors.py

输出：
    corpus/md_mirror/<部门>/<doc_id>.md                 （单版本 doc_id）
    corpus/md_mirror/<部门>/<doc_id>_<version>.md       （多版本 doc_id，如 HR-POL-002）
    corpus/md_mirror/_build_report.json                 （逐文件核对结果，供 CSV 补丁脚本复用）

核对项（每份镜像）：
    1. 文件存在且非空；
    2. 含 8 个固定元数据字段（文档编号/版本/生效日期/废止日期/所属部门/密级/适用范围/负责人）；
    3. 文档编号与 catalog 的 doc_id 一致；
    4. 表格未丢失：原始含表格的文档数 == 镜像含 md 表格行的文档数。
"""
import csv
import json
import re
import sys
from pathlib import Path

import pymupdf as fitz
from docx import Document
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph

BASE = Path(__file__).resolve().parents[1]
INDEX = BASE / "index"
MIRROR_DIR = BASE / "md_mirror"
META_LABELS = ["文档编号：", "版本：", "生效日期：", "废止日期：", "所属部门：", "密级：", "适用范围：", "负责人："]
MIRRORABLE = {"docx", "pdf"}

TABLE_ROW_RE = re.compile(r"^\s*\|.*\|\s*$")


def _is_table_row(line: str) -> bool:
    """md 表格行：以 | 开头结尾，且含至少一个非分隔符字符（排除 | --- | 分隔行）。"""
    return bool(TABLE_ROW_RE.match(line)) and any(c not in "|-: " for c in line)


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def md_table(rows: list[list[str]]) -> str:
    """rows[0] 作表头，其余作数据行；单行表也补分隔行以构成合法 md 表格。"""
    clean = [[(cell or "").strip().replace("\n", " ").replace("|", "\\|") for cell in row] for row in rows]
    width = max(len(row) for row in clean)
    clean = [row + [""] * (width - len(row)) for row in clean]
    lines = ["| " + " | ".join(clean[0]) + " |", "| " + " | ".join("---" for _ in range(width)) + " |"]
    lines += ["| " + " | ".join(row) + " |" for row in clean[1:]]
    return "\n".join(lines)


def docx_to_md(path: Path) -> tuple[str, int]:
    doc = Document(str(path))
    parts: list[str] = []
    n_tables = 0
    for child in doc.element.body.iterchildren():
        if child.tag == qn("w:p"):
            p = Paragraph(child, doc)
            text = p.text.strip()
            if not text:
                continue
            m = re.match(r"Heading (\d)", p.style.name or "")
            parts.append(("#" * int(m.group(1)) + " " + text) if m else text)
        elif child.tag == qn("w:tbl"):
            t = Table(child, doc)
            rows = [[cell.text.strip().replace("\n", " ") for cell in row.cells] for row in t.rows]
            rows = [r for r in rows if any(x for x in r)]
            if rows:
                n_tables += 1
                parts.append(md_table(rows))
    return "\n\n".join(parts), n_tables


def _block_inside_table(bbox, tables) -> bool:
    bx0, by0, bx1, by1 = bbox
    area = max((bx1 - bx0) * (by1 - by0), 0.0)
    if area <= 0:
        return False
    for t in tables:
        tx0, ty0, tx1, ty1 = t.bbox
        ix0, iy0 = max(bx0, tx0), max(by0, ty0)
        ix1, iy1 = min(bx1, tx1), min(by1, ty1)
        inter = max((ix1 - ix0) * (iy1 - iy0), 0.0)
        if inter / area > 0.5:
            return True
    return False


def pdf_to_md(path: Path) -> tuple[str, int]:
    doc = fitz.open(str(path))
    parts: list[str] = []
    n_tables = 0
    for page in doc:
        found = page.find_tables()
        items: list[tuple[float, float, str, object]] = []
        for t in found.tables:
            rows = [[(c or "").strip() for c in row] for row in t.extract()]
            rows = [r for r in rows if any(x.strip() for x in r)]
            if not rows:
                continue
            n_tables += 1
            items.append((t.bbox[1], t.bbox[0], "t", rows))
        for b in page.get_text("blocks"):
            x0, y0, x1, y1, text = b[0], b[1], b[2], b[3], (b[4] or "").strip()
            if not text or _block_inside_table((x0, y0, x1, y1), found.tables):
                continue
            items.append((y0, x0, "b", text))
        items.sort(key=lambda it: (round(it[0], 1), it[1]))
        for it in items:
            parts.append(md_table(it[3]) if it[2] == "t" else it[3])
    return "\n\n".join(parts), n_tables


def mirror_filename(doc_id: str, version: str, catalog_rows: list[dict]) -> str:
    versions = [r["version"] for r in catalog_rows if r["doc_id"] == doc_id]
    return f"{doc_id}_{version}.md" if len(set(versions)) > 1 else f"{doc_id}.md"


def count_md_table_rows(text: str) -> int:
    return sum(1 for line in text.splitlines() if _is_table_row(line))


def main():
    catalog = read_csv(INDEX / "catalog.csv")
    targets = [r for r in catalog if r["format"].lower() in MIRRORABLE]
    if len(targets) != 21:
        print(f"[FAIL] docx/pdf 数量 {len(targets)} != 21")
        return 1

    report: dict[str, dict] = {}
    originals_with_tables = 0
    mirrors_with_table_rows = 0
    for row in targets:
        dept, filename = row["dept"], row["filename"]
        doc_id, version = row["doc_id"], row["version"]
        fmt = row["format"].lower()
        src = BASE / dept / filename
        out = MIRROR_DIR / dept / mirror_filename(doc_id, version, catalog)
        out.parent.mkdir(parents=True, exist_ok=True)

        try:
            if fmt == "docx":
                text, n_tables = docx_to_md(src)
            else:
                text, n_tables = pdf_to_md(src)
            text = (text.strip() + f"\n\n（评测用 Markdown 镜像，源文件：{filename}；文档编号与版本不变。）").strip()
            out.write_text(text, encoding="utf-8")
        except Exception as exc:
            print(f"[FAIL] {dept}/{filename}: {type(exc).__name__}: {exc}")
            report[filename] = {"error": str(exc)}
            continue

        mirror_rows = count_md_table_rows(text)
        checks = {
            "non_empty": len(text) > 50,
            "metadata_complete": all(label in text for label in META_LABELS),
            "doc_id_preserved": f"文档编号：{doc_id}" in text,
            "tables_preserved": (n_tables == 0) or (mirror_rows > 0),
        }
        entry = {
            "dept": dept, "filename": filename, "doc_id": doc_id, "version": version,
            "format": fmt, "mirror_relpath": str(out.relative_to(BASE)).replace("\\", "/"),
            "mirror_chars": len(text), "original_tables": n_tables, "mirror_table_rows": mirror_rows,
            "checks": checks, "all_pass": all(checks.values()),
        }
        report[filename] = entry
        if n_tables > 0:
            originals_with_tables += 1
        if mirror_rows > 0:
            mirrors_with_table_rows += 1
        status = "PASS" if entry["all_pass"] else "FAIL"
        print(f"[{status}] {dept}/{filename} -> {entry['mirror_relpath']} "
              f"(chars={entry['mirror_chars']}, tables={n_tables}->rows={mirror_rows})")

    # 表格未丢失：原始含表格的文档数 == 镜像含表格行的文档数
    table_global = originals_with_tables == mirrors_with_table_rows
    report["_summary"] = {
        "total": len(targets),
        "succeeded": sum(1 for v in report.values() if v.get("all_pass")),
        "originals_with_tables": originals_with_tables,
        "mirrors_with_table_rows": mirrors_with_table_rows,
        "tables_preserved_global": table_global,
        "all_pass": table_global and all(v.get("all_pass") for k, v in report.items() if k != "_summary"),
    }
    (MIRROR_DIR / "_build_report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    s = report["_summary"]
    print("-" * 72)
    print(f"SUMMARY: {s['succeeded']}/{s['total']} mirrors pass; "
          f"tables: originals={s['originals_with_tables']} mirrors={s['mirrors_with_table_rows']} "
          f"preserved={table_global}")
    return 0 if s["all_pass"] else 1


if __name__ == "__main__":
    sys.exit(main())

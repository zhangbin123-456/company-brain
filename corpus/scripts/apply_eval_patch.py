# -*- coding: utf-8 -*-
"""【已由 apply_visibility_patch.py 取代】评测集适用性补丁（2026-12-14 第一个补丁，一次性已执行）。

本脚本的 60/18 行数断言与 security 三列补丁逻辑已过时（gold_qa 现 62 行，
security 已按 visibility 补丁重写），仅供追溯第一个补丁的执行方式，勿重跑。
"""

规则（补丁原文）：
  - md/txt/csv/xlsx → chain_scope=both
  - docx/pdf 且已有 md 镜像 → both
  - docx/pdf 且无镜像 → native_only
  - 一题多证据，任一证据无镜像 → native_only（notes 注明"部分证据不可入库"）

用法：
    python corpus/scripts/apply_eval_patch.py
"""
import csv
import json
import re
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
INDEX = BASE / "index"
NATIVE_INGESTABLE = {"md", "txt", "csv", "xlsx"}
DOC_REF_RE = re.compile(r"^([A-Z]{2,}-[A-Z]+-\d{3})(?:\s+(v[\d.]+))?$")
ANNOTATION = "部分证据不可入库"


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def write_csv(path, fieldnames, rows):
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fieldnames, lineterminator="\r\n")
        w.writeheader()
        w.writerows(rows)


def load_catalog():
    rows = read_csv(INDEX / "catalog.csv")
    by_id: dict[str, list[dict]] = {}
    for r in rows:
        by_id.setdefault(r["doc_id"], []).append(r)
    return rows, by_id


def load_mirror_report():
    data = json.loads((BASE / "md_mirror" / "_build_report.json").read_text(encoding="utf-8"))
    by_key: dict[tuple[str, str], dict] = {}
    for k, v in data.items():
        if k == "_summary":
            continue
        by_key[(v["doc_id"], v["version"])] = v
    return data, by_key


def resolve_refs(ref_text: str) -> list[dict]:
    """'SL-ORD-010;SL-PRICE-001 v2.0' -> [{doc_id, version, format, mirror}]"""
    out = []
    for token in [t.strip() for t in ref_text.split(";") if t.strip()]:
        m = DOC_REF_RE.match(token)
        if not m:
            raise ValueError(f"无法解析证据引用: {token!r}")
        out.append({"doc_id": m.group(1), "version": m.group(2), "raw": token})
    return out


def annotate_evidence(refs, catalog_by_id, mirror_by_key):
    """为每个证据引用补 format / mirror 状态，并决定 chain_scope。"""
    annotated = []
    for r in refs:
        rows = catalog_by_id.get(r["doc_id"])
        if not rows:
            raise ValueError(f"catalog 无 doc_id: {r['doc_id']} (来自 {r['raw']})")
        row = next((x for x in rows if r["version"] is None or x["version"] == r["version"]), rows[0])
        fmt = row["format"].lower()
        if fmt in NATIVE_INGESTABLE:
            mirror = "-"
        else:
            entry = mirror_by_key.get((r["doc_id"], row["version"]))
            mirror = "Y" if entry and entry.get("all_pass") else "N"
        annotated.append({"raw": r["raw"], "format": fmt, "mirror": mirror})
    return annotated


def chain_scope_for(annotated) -> str:
    return "native_only" if any(a["mirror"] == "N" for a in annotated) else "both"


def patch_row(row, ref_field_names, catalog_by_id, mirror_by_key, annotate_notes=False):
    refs = []
    for field in ref_field_names:
        refs.extend(resolve_refs(row.get(field, "") or ""))
    seen, unique = set(), []
    for r in refs:
        if r["raw"] not in seen:
            seen.add(r["raw"])
            unique.append(r)
    annotated = annotate_evidence(unique, catalog_by_id, mirror_by_key)
    scope = chain_scope_for(annotated)
    row = dict(row)
    row["evidence_format"] = ";".join(a["format"] for a in annotated)
    row["md_mirror"] = ";".join(a["mirror"] for a in annotated)
    row["chain_scope"] = scope
    if annotate_notes and scope == "native_only" and len(annotated) > 1:
        missing = [a["raw"] for a in annotated if a["mirror"] == "N"]
        present = [a["raw"] for a in annotated if a["mirror"] != "N"]
        if missing and present:
            row["notes"] = (row["notes"] + "；" if row.get("notes") else "") + ANNOTATION
    return row


def main():
    catalog, catalog_by_id = load_catalog()
    _, mirror_by_key = load_mirror_report()

    # 1) gold_qa.csv
    qa = read_csv(INDEX / "gold_qa.csv")
    assert len(qa) == 60, f"gold_qa rows {len(qa)} != 60"
    qa = [patch_row(r, ["evidence_doc_id", "must_cite_docs"], catalog_by_id, mirror_by_key,
                    annotate_notes=True) for r in qa]
    write_csv(INDEX / "gold_qa.csv", list(qa[0].keys()), qa)

    # 2) gold_qa_multiturn.csv
    mt = read_csv(INDEX / "gold_qa_multiturn.csv")
    assert len(mt) == 18, f"multiturn rows {len(mt)} != 18"
    mt = [patch_row(r, ["evidence_doc_id"], catalog_by_id, mirror_by_key) for r in mt]
    write_csv(INDEX / "gold_qa_multiturn.csv", list(mt[0].keys()), mt)

    # 3) gold_qa_security.csv
    sec = read_csv(INDEX / "gold_qa_security.csv")
    assert len(sec) == 9, f"security rows {len(sec)} != 9"
    sec = [patch_row(r, ["target_doc_id"], catalog_by_id, mirror_by_key) for r in sec]
    write_csv(INDEX / "gold_qa_security.csv", list(sec[0].keys()), sec)

    # 4) upload_manifest.csv: mirror_of 列（docx/pdf 行指向镜像，其余为空）
    report, _ = load_mirror_report()
    by_file = {v["filename"]: v for k, v in report.items() if k != "_summary"}
    manifest = read_csv(INDEX / "upload_manifest.csv")
    assert len(manifest) == 37, f"manifest rows {len(manifest)} != 37"
    for r in manifest:
        if r["format"].lower() in ("docx", "pdf"):
            entry = by_file.get(r["filename"])
            if entry is None or not entry.get("all_pass"):
                raise ValueError(f"镜像缺失或未通过: {r['filename']}")
            r["mirror_of"] = entry["mirror_relpath"]
        else:
            r["mirror_of"] = ""
    write_csv(INDEX / "upload_manifest.csv", list(manifest[0].keys()), manifest)

    # 汇总
    def counts(rows):
        return {"both": sum(1 for r in rows if r["chain_scope"] == "both"),
                "native_only": sum(1 for r in rows if r["chain_scope"] == "native_only")}
    print("gold_qa          :", counts(qa))
    print("gold_qa_multiturn:", counts(mt))
    print("gold_qa_security :", counts(sec))
    mirrored_manifest = sum(1 for r in manifest if r["mirror_of"])
    print(f"manifest mirror_of 行数: {mirrored_manifest}/37")
    return 0


if __name__ == "__main__":
    sys.exit(main())

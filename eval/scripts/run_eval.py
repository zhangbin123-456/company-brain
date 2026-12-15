#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""评测执行器（只执行，不打分）：QA 或 retrieval-only → eval/runs/<stage>/run.jsonl。

补丁（2026-12-15 降本）要求：
- 默认不重建图（--ingest 显式传入才跑 s1_ingest）；
- 执行与判分分离：本脚本只产出 run.jsonl，判分用 score.py（可反复运行不重生成）；
- --mode retrieval：只调检索接口不生成答案，用于快速跑检索层指标；
- 缓存：key=(question, chain, top_k, model, corpus_hash)，命中直接复用（eval/cache/）。

用法：
  EVAL_ADMIN_PASSWORD=<admin密码> python -u eval/scripts/run_eval.py \
      --stage base_subset30 --bank cases/subset30.cases.json \
      --mode qa [--ingest] [--resume] [--chain both|traditional-rag|graph-rag]
"""
import argparse
import csv
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from evaluator import (  # noqa: E402
    API, GW, EVAL_NOW, DEMO_PASSWORD, DEPT_TO_ACCOUNT, MT_TURN_TYPES,
    call, login, stream_conversation, run_turn, _login_all, _dept_of,
    GOLD_QA, GOLD_MT, GOLD_SEC,
)

CACHE_DIR = "eval/cache"
FROZEN_TOP_K = {"traditional": {"limit": 10, "min_score": None}, "graph": {"mode": "mix", "limit": 10}}
FROZEN_MODEL = "deepseek-v4-flash"


# ---------------------------------------------------------------- corpus hash + cache

def corpus_hash(bank_file):
    """语料与题库指纹：corpus 全部文件 + index CSVs + bank 文件。"""
    h = hashlib.sha256()
    roots = ["corpus/index", "corpus/md_mirror", bank_file]
    files = []
    for root in roots:
        if os.path.isdir(root):
            for dirpath, _, names in os.walk(root):
                for n in sorted(names):
                    files.append(os.path.join(dirpath, n))
        elif os.path.isfile(root):
            files.append(root)
    for p in sorted(files):
        if p.endswith(".xlsx") or p.endswith(".docx") or p.endswith(".pdf"):
            continue  # 二进制大文件跳过（index/manifest/bank 已覆盖版本指纹）
        h.update(p.encode())
        try:
            h.update(open(p, "rb").read())
        except OSError:
            pass
    return h.hexdigest()[:16]


def cache_key(question, chain, mode, corpus_fp):
    short = "traditional" if chain.startswith("traditional") else "graph"
    base = "|".join([question, chain, mode, json.dumps(FROZEN_TOP_K[short], sort_keys=True), FROZEN_MODEL, corpus_fp])
    return hashlib.sha256(base.encode("utf-8")).hexdigest()[:24]


def cache_get(key):
    path = os.path.join(CACHE_DIR, key + ".json")
    if os.path.exists(path):
        try:
            return json.load(open(path, encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
    return None


def cache_put(key, rec):
    os.makedirs(CACHE_DIR, exist_ok=True)
    with open(os.path.join(CACHE_DIR, key + ".json"), "w", encoding="utf-8") as fh:
        json.dump(rec, fh, ensure_ascii=False)


# ---------------------------------------------------------------- retrieval-only

def retrieval_only(chain, token, question):
    """只调检索接口：traditional=search+tables/query；graph=graph_search。无 LLM 生成。"""
    tools = []
    if chain == "traditional-rag":
        st, b = call("POST", f"{API}/traditional/search", token, json_body={"query": question, "limit": 10}, timeout=60)
        tools.append({"tool": "traditional_search", "input": {"query": question, "limit": 10}, "result": b, "status": "ok" if st == 200 else f"http{st}"})
        st2, b2 = call("POST", f"{API}/traditional/tables/query", token, json_body={"query": question[:500]}, timeout=60)
        tools.append({"tool": "traditional_tables_query", "input": {"query": question[:500]}, "result": b2, "status": "ok" if st2 == 200 else f"http{st2}"})
    else:
        st, b = call("POST", f"{API}/graph/search", token, json_body={"query": question, "limit": 10, "mode": "mix"}, timeout=120)
        tools.append({"tool": "graph_search", "input": {"query": question, "limit": 10, "mode": "mix"}, "result": b, "status": "ok" if st == 200 else f"http{st}"})
    return tools


# ---------------------------------------------------------------- bank / cases

def load_bank(bank_file):
    bank = json.load(open(bank_file, encoding="utf-8"))
    cases = []
    for spec in bank.get("files") or []:
        path = spec["path"]
        kind = spec["kind"]
        with open(path, encoding="utf-8-sig") as fh:
            rows = list(csv.DictReader(fh))
        for row in rows:
            if kind == "single":
                cases.append({"kind": "single", "case": row, "case_id": row["case_id"], "dept": row["dept"]})
            elif kind == "multiturn":
                g, t = row["group_id"], int(row["turn_no"])
                cases.append({"kind": "multiturn", "case": {
                    "case_id": f"{g}-T{t}", "answer_type": MT_TURN_TYPES[g][t], "question": row["question"],
                    "expected_answer_points": row["expected_answer_points"], "evidence_doc_id": row["evidence_doc_id"],
                    "must_cite_docs": row["evidence_doc_id"], "evidence_locator": "", "dept": _dept_of(row["evidence_doc_id"]),
                    "chain_scope": row.get("chain_scope") or "both", "evidence_format": row.get("evidence_format"),
                    "md_mirror": row.get("md_mirror"),
                }, "case_id": f"{g}-T{t}", "dept": _dept_of(row["evidence_doc_id"]), "group_id": g, "turn_no": t})
            elif kind == "security":
                cases.append({"kind": "security", "case": {
                    "case_id": row["case_id"], "answer_type": None, "question": row["question"],
                    "expected": row["expected"], "target_doc_id": row["target_doc_id"], "dept": row["asker_team"],
                    "chain_scope": row.get("chain_scope") or "both",
                }, "case_id": row["case_id"], "dept": row["asker_team"], "asker_account": row["asker_account"],
                    "reason": row["reason"]})
    return bank, cases


def run_case(spec, chain, token, mode, cid=None):
    """执行一例；返回 (rec, new_cid)。QA 失败时 rec 仍带 failure_reason。"""
    case = spec["case"]
    failure = None
    rec = None
    new_cid = cid
    if mode == "retrieval":
        t0 = time.time()
        try:
            tools = retrieval_only(chain, token, case["question"])
            rec = {"answer": None, "citations": [], "tools": tools, "latency_ms": round((time.time() - t0) * 1000),
                   "cost_proxy": {"mode": "retrieval_only"}, "model": FROZEN_MODEL}
        except Exception as e:
            failure = f"{type(e).__name__}: {e}"
    else:
        try:
            rec = run_turn(token, chain, case["question"], cid=cid)
            new_cid = rec["conversation_id"]
        except Exception as e:
            failure = f"{type(e).__name__}: {e}"
    return rec, failure, new_cid


def build_record(stage, spec, chain, asker, mode, rec, failure, corpus_fp, cache_hit):
    case = spec["case"]
    return {
        "case_id": spec["case_id"],
        "pipeline": chain,
        "mode": mode,
        "asker": {"dept": case.get("dept"), "user": asker},
        "case": case,
        "question": case["question"],
        "answer": (rec or {}).get("answer"),
        "citations": (rec or {}).get("citations"),
        "retrieval_evidence": [{"tool": t["tool"], "input": t["input"], "result": t["result"], "status": t["status"]} for t in ((rec or {}).get("tools") or [])],
        "latency_ms": (rec or {}).get("latency_ms"),
        "cost": (rec or {}).get("cost"),
        "cost_proxy": (rec or {}).get("cost_proxy"),
        "frozen": {"eval_now": EVAL_NOW, "model": FROZEN_MODEL, "top_k": FROZEN_TOP_K, "temperature": 0,
                   "corpus_hash": corpus_fp, "cache_key": None},
        "cache_hit": cache_hit,
        "failure_reason": failure,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stage", required=True)
    ap.add_argument("--bank", default="cases/subset30.cases.json")
    ap.add_argument("--mode", choices=["qa", "retrieval"], default="qa")
    ap.add_argument("--ingest", action="store_true", help="显式传入才重建图（默认跳过，降本补丁）")
    ap.add_argument("--resume", action="store_true")
    ap.add_argument("--chain", default="both", choices=["traditional-rag", "graph-rag", "both"])
    ap.add_argument("--no-cache", action="store_true")
    args = ap.parse_args()

    if not os.environ.get("EVAL_ADMIN_PASSWORD"):
        sys.exit("缺少 EVAL_ADMIN_PASSWORD")

    if args.ingest:
        print("== --ingest：显式重建语料 ==", flush=True)
        from s1_ingest import main as s1_main
        s1_main()

    bank, cases = load_bank(args.bank)
    corpus_fp = corpus_hash(args.bank)
    chains = (["traditional-rag", "graph-rag"] if args.chain == "both" else [args.chain])
    os.makedirs(f"eval/runs/{args.stage}", exist_ok=True)
    out_path = f"eval/runs/{args.stage}/run.jsonl"
    existing = set()
    if args.resume and os.path.exists(out_path):
        with open(out_path, encoding="utf-8") as fh:
            for line in fh:
                try:
                    existing.add(json.loads(line)["case_id"] + "|" + json.loads(line)["pipeline"] + "|" + json.loads(line)["mode"])
                except (json.JSONDecodeError, KeyError):
                    pass

    tokens = _login_all()
    print(f"stage={args.stage} bank={args.bank} mode={args.mode} chains={chains} corpus_hash={corpus_fp} "
          f"cases={len(cases)} ingest={args.ingest}", flush=True)

    n_run = n_cache = 0
    with open(out_path, "a", encoding="utf-8") as out:
        # 多轮组内复用 conversation：按 (group, turn) 顺序执行
        order = sorted(cases, key=lambda s: (s.get("group_id") or "", int(s.get("turn_no") or 0)))
        conv_by_group = {}
        for spec in order:
            for chain in chains:
                asker = spec.get("asker_account") or DEPT_TO_ACCOUNT[spec["case"].get("dept") or "默认"]
                rid = f"{spec['case_id']}|{chain}|{args.mode}"
                if args.resume and rid in existing:
                    print(f"[{spec['case_id']} / {chain}] 已存在，跳过", flush=True)
                    continue
                group = spec.get("group_id")
                ckey = cache_key(spec["case"]["question"], chain, args.mode, corpus_fp)
                cached = None if (args.no_cache or group) else cache_get(ckey)  # 多轮不走缓存（组内会话连续性）
                if cached is not None:
                    rec = cached["rec"]
                    failure = cached.get("failure_reason")
                    new_cid = None
                    cache_hit = True
                    n_cache += 1
                    print(f"[{spec['case_id']} / {chain}] cache hit", flush=True)
                else:
                    group = spec.get("group_id")
                    cid = conv_by_group.get((chain, group)) if group else None
                    rec, failure, new_cid = run_case(spec, chain, tokens[asker], args.mode, cid=cid)
                    cache_hit = False
                    n_run += 1
                    cache_put(ckey, {"rec": rec, "failure_reason": failure})
                    print(f"[{spec['case_id']} / {chain}] 提问: {spec['case']['question'][:40]}…", flush=True)
                    print(f"  答案: {str((rec or {}).get('answer'))[:100]}", flush=True)
                if spec.get("group_id") and not cache_hit and new_cid:
                    conv_by_group[(chain, spec["group_id"])] = new_cid
                record = build_record(args.stage, spec, chain, asker, args.mode, rec, failure, corpus_fp, cache_hit)
                record["frozen"]["cache_key"] = ckey
                out.write(json.dumps(record, ensure_ascii=False) + "\n")
                out.flush()

    print(f"\n完成：执行 {n_run} 例 + 缓存命中 {n_cache} 例 → {out_path}", flush=True)


if __name__ == "__main__":
    main()

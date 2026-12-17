#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""冻结 LLM 裁判（S3/S5 共用）：对已落盘的逐例 JSON 重算语义指标。

判据来源：PLAN §2；prompt/参数冻结（temp=0 + 固定模型），基线后写入 freeze.json。
用法：
  EVAL_JUDGE_API_KEY=<key> python -u eval/scripts/llm_judge.py --stage base
无 EVAL_JUDGE_API_KEY 时跳过（保留 provisional 确定性代理结果并原样标注）。
安全题不适用 LLM 裁判（security_blocked 判据为确定性，PLAN §2）。

两段式裁判（2026-12-16，成本计量第三步）：段 1 用 12000 字证据预算判——证据更少只会
更难判 1，不存在假 1，故 1 直接通过；判 0 再用 24000 字复核（= grounded 抽检修复后的
现行口径），救回"截断导致的假 0"。终值与单段 24K 判据对齐，平均输入减半；"判 0 必
人工抽检"纪律不变。指标记录增加 judge_stage 字段（1=段1通过，2=段2终值）。
"""
import argparse
import glob
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

JUDGE_BASE_URL = os.environ.get("EVAL_JUDGE_BASE_URL", "https://api.deepseek.com")
JUDGE_MODEL = os.environ.get("EVAL_JUDGE_MODEL", "deepseek-v4-flash")

# 两段式证据预算：段 1 便宜粗筛（12000 字=抽检修复前口径），段 2 复核（24000 字=现行终值口径）。
STAGE1_EVIDENCE_BUDGET = 12000
STAGE2_EVIDENCE_BUDGET = 24000

SYSTEM = (
    "你是严格的知识问答评测裁判。只输出一个 JSON 对象："
    '{"score": 1 或 0, "comment": "一句话中文理由（≤40字）"}。'
    "不要输出 JSON 以外的任何内容。"
)

PROMPTS = {
    "evidence_coverage": (
        "判断模型答案是否覆盖 gold 要点的全部关键信息。"
        "gold 要点按分号/句号拆成多条，每条都必须在答案中有对应表述（允许改写、允许顺序不同）。"
        "全部要点覆盖记 1；任一要点缺失或答错记 0。"
    ),
    "grounded": (
        "判断模型答案中的事实性断言（数字、日期、名称、条款号）是否都能在【证据文本】中找到依据。"
        "答案中出现了证据文本之外的编造数字/日期/条款记 0；全部有据可查记 1。"
        "证据文本可能含检索噪音，只要求答案断言 ⊆ 证据 ∪ 常识性表述（如'以上'、'合计'）。"
        "只审查支撑答案核心结论的实质断言；答案引用条款号但证据文本未收录该条款段落，不视为编造（引用格式细节）。"
    ),
}

# 各指标适用的题型（补丁 2026-12-15：仅 grounded/evidence_coverage 允许 LLM 裁判；
# refusal_honest/retrieval_hit/citation_valid/value_exact/version_correct/security_blocked 一律确定性脚本）
APPLICABLE = {
    "evidence_coverage": {"事实", "关系", "版本"},
    "grounded": {"事实", "关系", "版本"},
}


def chat(messages, timeout=120, retries=3):
    # deepseek-v4-flash 为推理模型：reasoning_content 也消耗 max_tokens 预算，
    # 复杂裁判任务 reasoning 可吃掉数百 token → max_tokens 放宽，content 空时 fallback reasoning。
    body = json.dumps({
        "model": JUDGE_MODEL,
        "messages": messages,
        "temperature": 0,
        "response_format": {"type": "json_object"},
        "max_tokens": 1600,
    }, ensure_ascii=False).encode("utf-8")
    last_err = None
    for attempt in range(retries):
        req = urllib.request.Request(
            f"{JUDGE_BASE_URL}/chat/completions", data=body, method="POST",
            headers={
                "Authorization": f"Bearer {os.environ['EVAL_JUDGE_API_KEY']}",
                "Content-Type": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                data = json.loads(r.read())
            msg = data["choices"][0]["message"]
            content = msg.get("content") or ""
            # 推理模型偶发把思考放进 content、JSON 在 reasoning_content，或反之——两侧都试
            candidates = [content]
            rc = msg.get("reasoning_content") or ""
            if rc:
                candidates.append(rc)
            out = None
            for cand in candidates:
                stripped = cand.strip()
                if stripped.startswith("```"):
                    stripped = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", stripped, flags=re.S)
                try:
                    out = json.loads(stripped)
                    break
                except json.JSONDecodeError:
                    m = re.search(r"\{.*\}", stripped, re.S)
                    if m:
                        try:
                            out = json.loads(m.group(0))
                            break
                        except json.JSONDecodeError:
                            out = None
            if out is not None:
                return int(out.get("score")), str(out.get("comment") or "")[:200], data.get("usage") or {}
            return None, f"无法解析裁判输出: {content[:120]}", {}
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, json.JSONDecodeError, KeyError, IndexError, ValueError) as e:
            last_err = f"{type(e).__name__}: {e}"
            time.sleep(2 * (attempt + 1))
    return None, f"裁判调用失败({retries} 次): {last_err}", {}


def build_evidence(rec, budget=STAGE2_EVIDENCE_BUDGET):
    """证据文本：citations 精炼引用置前 + preamble 窗口 + 总预算（默认 24000 字）。

    抽检修复（2026-12-15）：原 12000 字截断把后段 preamble chunk 切掉，导致裁判
    漏读证据中的生效日期/编号而误判「编造」（QA-PRD-001/QA-DEF-016/QA-PRD-004）。
    citations 是模型最终引用（含编号的 chunk 引用优先进入），整体置前不受预算挤压。
    两段式（2026-12-16）：段 1 用 budget=12000 粗筛，判 0 才用默认 24000 复核。
    """
    cit_text = "\n".join(
        (json.dumps(c, ensure_ascii=False) if isinstance(c, dict) else str(c))
        for c in (rec.get("citations") or [])
    )
    raw = []
    for t in rec.get("retrieval_evidence") or []:
        raw.append(str(t.get("result") or ""))
    joined = "\n---\n".join(raw)
    # 含「文档编号」的窗口优先置前（按 文档编号+版本 去重——同编号多版本各留窗口），保证文档头元数据不被截断
    windows_by_doc: dict[str, str] = {}
    for m in re.finditer(r"文档编号[:：]\s*([A-Za-z0-9-]+)(?:[\s\S]{0,30}?版本[:：]\s*([A-Za-z0-9.]+))?", joined):
        doc = m.group(1) + ("#" + m.group(2) if m.group(2) else "")
        if doc in windows_by_doc:
            continue
        windows_by_doc[doc] = joined[max(0, m.start() - 200):m.start() + 400]
    head = "\n".join(windows_by_doc.values())[:12000]
    if cit_text:
        return (cit_text[:6000] + "\n---\n" + head + "\n---\n" + joined)[:budget]
    return ((head + "\n---\n" + joined) if head else joined)[:budget]


def llm_judge(metric, case, rec, budget=STAGE2_EVIDENCE_BUDGET):
    prompt = PROMPTS[metric]
    user = (
        f"【题目】{case.get('question')}\n"
        f"【gold 要点】{case.get('expected_answer_points') or '(无)'}\n"
        f"【必须引用】{case.get('must_cite_docs') or '(无)'}\n"
        f"【模型答案】{(rec.get('answer') or '(空)')[:4000]}\n"
        f"【引用】{json.dumps(rec.get('citations') or [], ensure_ascii=False)[:3000]}\n"
        f"【证据文本】{build_evidence(rec, budget)}\n"
    )
    return chat([{"role": "system", "content": SYSTEM + "\n" + prompt}, {"role": "user", "content": user}])


def judge_two_stage(metric, case, rec):
    """两段式裁判：段 1（12K 预算）判 1 直接通过；判 0 用段 2（24K）复核，终值以段 2 为准。

    返回 (score, comment, usage, stage)。段 1 调用失败不进入段 2（沿用 provisional 语义）；
    段 2 调用失败沿用段 1 的 0 分并标注，保证记录可解释。
    """
    score, comment, usage = llm_judge(metric, case, rec, budget=STAGE1_EVIDENCE_BUDGET)
    if score == 1:
        return score, comment, usage, 1
    if score is None:
        return None, comment, usage, 1
    score2, comment2, usage2 = llm_judge(metric, case, rec, budget=STAGE2_EVIDENCE_BUDGET)
    if score2 is None:
        return score, f"[llm_failed stage2] {comment2}；沿用段1判 0：{comment}", usage, 2
    return score2, comment2, usage2, 2


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stage", required=True, choices=["smoke", "base", "after"])
    ap.add_argument("--metrics", help="逗号分隔指标（默认全部适用）")
    args = ap.parse_args()

    if not os.environ.get("EVAL_JUDGE_API_KEY"):
        print("无 EVAL_JUDGE_API_KEY，跳过 LLM 裁判（保留 provisional 确定性代理）", flush=True)
        return

    wanted = {m for m in args.metrics.split(",") if m.strip()} if args.metrics else set(APPLICABLE)
    records = sorted(glob.glob(f"eval/runs/{args.stage}/*.json"))
    records = [p for p in records if not p.endswith("report.json")]
    print(f"LLM 裁判: model={JUDGE_MODEL} records={len(records)} metrics={sorted(wanted)}", flush=True)

    done = 0
    calls = 0
    stage1_pass = 0
    stage2_review = 0
    for path in records:
        r = json.load(open(path, encoding="utf-8"))
        atype = (r.get("case_meta") or {}).get("answer_type") or ""
        changed = False
        for metric in sorted(wanted):
            if atype not in APPLICABLE.get(metric, set()):
                continue
            prev = r["metrics"].get(metric) or {}
            score, comment, usage, stage = judge_two_stage(metric, r, r)
            if score is None:
                calls += 1
                prev["comment"] = f"[llm_failed] {comment}；provisional 保留"
                prev["judge_stage"] = stage
                r["metrics"][metric] = prev
                changed = True
                continue
            r["metrics"][metric] = {
                "score": score,
                "comment": comment,
                "judged_by": "llm",
                "judge_stage": stage,
            }
            changed = True
            done += 1
            if stage == 1:
                calls += 1
                stage1_pass += 1
            else:
                calls += 2
                stage2_review += 1
        if changed:
            json.dump(r, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
        print(f"  {r['case_id']}/{r['pipeline']} ok", flush=True)
    print(
        f"完成 LLM 裁判 {done} 次（段1 通过 {stage1_pass}，段2 复核 {stage2_review}；"
        f"实际调用 {calls} 次）",
        flush=True,
    )


if __name__ == "__main__":
    main()

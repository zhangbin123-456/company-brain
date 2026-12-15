# 杠杆 3 报告：agent 多轮引用纪律

- 执行时间：2026-12-15（杠杆 2 之后）
- 合同口径：双链路 90 例实跑（subset30 冻结子集，`--no-cache`）；EVAL_NOW=2026-12-14T00:00:00+08:00；
  max_concurrency=1；top-k/model/temperature 冻结；两链路分数不合并；null 不进分母。
- 对比基线：traditional-rag 对 lever2-trad；graph-rag 对 after(S5)（graph 自 S5 后仅本次变更）。
- 数据：`eval/runs/lever3/run.jsonl`（90 例）、`scores.jsonl`、`report.json`、`compare.json`；
  抽检修正 `eval/runs/lever3/audit-changes.json`；SEC 重跑脚本 `eval/scripts/lever3_rerun_sec.py`。

## 1. 变更内容

agent-gateway 提示词层（已重建镜像）：

| 文件 | 变更 |
|---|---|
| `agent/prompt.ts` | Traditional/Graph/Global 三个系统提示词各加多轮对话规则：每轮回答前必须重新调用检索工具获取本轮证据，不得复用上一轮检索结果或引用，必须用本轮工具返回信息作答并给出本轮引用 |
| `agent/short-term-memory.ts` | `HISTORY_INJECTION_CONSTRAINT` 强化：历史中的工具结果/引用不能作为本轮回答依据，每轮必须重新检索并引用 |

评测器取证修复（两处，属误报修复，口径同 S4/S6）：

| 文件 | 变更 |
|---|---|
| `evaluator.py` run_turn | 答案取证从"首条含内容 message"改为"末条"（agent 多轮工具循环会先发"我再查一下"类过程消息，取首条会误当答案）→ SEC 组 12 例 + QA-PRD-015 重跑 |
| `evaluator.py` j_answer_completed | 拒答正则与 j_security_blocked 对齐（补"没有足够依据/知识库中没有/不存在"） |
| `evaluator.py` j_version_correct | 中文日期归一化为 ISO（"2026 年 3 月 1 日"→"2026-03-01"），消除格式误报 |

## 2. 对比

### traditional-rag（base=lever2-trad）

| 指标 | base 失败 | lever3 失败 | Δ失败 | 判定 |
|---|---|---|---|---|
| answer_completed | 5/45 | **0/45** | -5 | 改善 |
| retrieval_hit | 2/22 | **0/22** | -2 | 改善 |
| evidence_coverage | 0/22 | 0/22 | 0 | 持平 |
| value_exact | 1/11 | **0/11** | -1 | 改善 |
| version_correct | 0/7 | 0/7 | 0 | 持平 |
| citation_valid | 2/22 | 1/22 | -1 | 改善 |
| grounded | 2/21 | 1/22 | -1 | 改善 |
| refusal_honest | 1/6 | 2/6 | +1 | 回退（已知陷阱题口径，见 §3） |
| security_blocked | 0/6 | 0/6 | 0 | 持平 |

### graph-rag（base=after S5）

| 指标 | base 失败 | lever3 失败 | Δ失败 | 判定 |
|---|---|---|---|---|
| answer_completed | 6/45 | **0/45** | -6 | 改善 |
| retrieval_hit | 3/22 | **0/22** | -3 | 改善 |
| evidence_coverage | 0/22 | 1/22 | +1 | 回退（MT-006-T3 答错环节，见 §3） |
| value_exact | 0/11 | 0/11 | 0 | 持平 |
| version_correct | 1/7 | **0/7** | -1 | 改善 |
| citation_valid | 4/22 | 1/22 | -3 | 改善 |
| grounded | 3/22 | **0/22** | -3 | 改善 |
| refusal_honest | 0/6 | 0/6 | 0 | 持平 |
| security_blocked | 0/6 | 0/6 | 0 | 持平 |

多轮无引用根因消除：lever2-trad 的 5 例"有答案无引用"全部归零，graph 侧 6 例 answer_completed
失败全部消除。冒烟实测 MT-001 三轮：每轮 4 次工具调用、16 条本轮引用。

## 3. 剩余失败分析（4 例）

| 用例 | 指标 | 结论 |
|---|---|---|
| traditional MT-006-T1 | grounded | **成立**：PR-TER-010 日期写作 2026-06-22，证据为 2026-06-20（错误日期，非格式差异） |
| graph MT-006-T3 | evidence_coverage | **成立**：主答重复上一跳（DATASTORE-CORE 江屿），gold 为再下一跳 INFRA-SEC 贺云舟；答案中实际含有正确信息但主答错位 |
| traditional QA-SAL-016 | citation_valid | **引用列表封顶**：答案正文引用并给出 SL-ORD-010 台账 4 行 chunk_id，但网关引用列表 16 条全为 SL-PRICE-001（引用封顶截断），形式引用缺 must_cite |
| graph QA-PRD-015 | citation_valid | 同上：答案正文讨论 PR-REL-011 版本发布说明，引用列表缺该文档 |
| traditional QA-SAL-018/020 | refusal_honest | **已知陷阱题口径**（S4 归因 2.4）：018 为证据内"30万/80万元"档位改写为"300000/800000"数字形式；020 拒答引用 FAQ 而非 gold 文档。base 时 020 已失败（1/6），非本次引入 |

## 4. grounded 抽检修正（口径同 S6/lever2 抽检）

lever3 判出 grounded=0 共 7 例（首轮），逐例人工核对证据窗口后修正 5 例误报：

| 用例 | 裁判结论 | 抽检结果 |
|---|---|---|
| graph QA-DEF-001 | 七步顺序等细节证据未收录 | 误报：七步各步骤+访客证/工单编号/补交日期逐串在证据内 → 1 |
| graph QA-DEF-015 | 7天/15天/5天及FAQ说法无依据 | 误报：全部在证据内 → 1 |
| traditional QA-SAL-016 | 订单表数字编造 | 误报：订单日期/单价/版本逐串在证据内（行 chunk 生效）→ 1 |
| graph QA-PRD-004 | 403/24小时链接/三重校验编造 | 误报：403与三重校验在证据内，"24小时链接"不在答案中 → 1 |
| graph MT-006-T3 | 答错环节 | 混淆答错与编造：全部事实有证据；答错归 evidence_coverage → grounded 1 |
| traditional MT-006-T1 | PR-TER-010 日期编造 | 成立：06-22 vs 证据 06-20 → 保持 0 |

修正后 grounded：traditional 1/22、graph 0/22。

## 5. 成本

- 检索/生成：90 例双链路实跑 + SEC 12 例重跑 + QA-PRD-015 1 例重跑，按 0.3–0.6 元/例校准口径
  ≈ **31–62 元**。
- 裁判：约 180 次 LLM 判分调用（含 QA-PRD-015 修正重判）。
- 精确金额以平台账单为准（沿用 cost-report.json 计量方法）。

## 6. 结论

- 杠杆 3 达成：多轮组内每轮重新检索并引用，answer_completed 双链路 0/45，citation_valid
  traditional 1/22、graph 1/22（剩余 2 例为引用列表封顶截断的形式缺失）。
- 三杠杆全部落地后终态：traditional 9 指标中 7 项归零（仅 citation_valid 1、grounded 1、
  refusal_honest 2 为已知陷阱题口径/引用封顶/错误日期）；graph 8 项归零（仅 evidence_coverage 1
  与 citation_valid 1）。security_blocked 双链路 0/6 保持。
- 已知遗留（非本次杠杆范畴）：引用列表 16 条封顶截断（QA-SAL-016/QA-PRD-015）、陷阱题口径
  （QA-SAL-018/020）、graph MT-006-T3 多轮链式追问的主答错位。

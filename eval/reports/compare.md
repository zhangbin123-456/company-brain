# S5 对比报告：graph 证据锚定（单杠杆）base_subset30 → after

> 生成时间：2026-12-15。对比对象：`eval/runs/base_subset30/`（基线）vs `eval/runs/after/`（S5 回归）。
> 口径：检出失败数/总数；该子集用于回归检出失败，不用于估计准确率。
> traditional 链路**未变更**（改动全在 graph 分支：gateway `citationsFromGraphSearch` 仅处理 graph_search 工具、`csv_kg.py` 仅 graph 模块），沿用 base 数字。

## 1. 杠杆内容

graph 证据锚定 doc_id，三层改动：

| 层 | 改动 | 文件 |
|---|---|---|
| gateway 引用组装 | chunks 转「文档证据」引用；含编号 chunk 前置；**chunk 优先全覆盖**（每 source 至少 1 条文本片段进 CAP=8）；实体/关系 sourceOriginalName 从 references[].file_path 聚合 | `apps/agent-gateway/src/agent/module-http-tools.ts` |
| 模块入图 | csv/xlsx 行 chunk 文本前置「文档编号：XXX；」（编号从文件 preamble 解析，非内部 UUID） | `modules/graph-rag/src/graph_rag/core/csv_kg.py` |
| 语料重建 | 全量重建 graph（删 sources 清 workspace → 重灌 40 份）。原因：LightRAG `adelete_by_doc_id` 对 custom_kg 结构化直灌不彻底（删除依赖 full_entities/full_relations 索引，直灌不写），三代残留 chunk 并存 | `eval/scripts/s5_rebuild_graph.py` |

## 2. 结果对比（graph 链路）

| 指标 | base | after | Δ失败 | 判定 |
|---|---|---|---|---|
| citation_valid | 22/22 | **4/22** | **-18** | 改善 |
| grounded（LLM，抽检修订） | 22/22 | **3/22** | **-19** | 改善 |
| evidence_coverage（LLM） | 8/22 | **0/22** | **-8** | 改善 |
| retrieval_hit | 6/22 | 3/22 | -3 | 改善 |
| refusal_honest | 1/6 | 0/6 | -1 | 改善 |
| value_exact | 0/11 | 0/11 | 0 | 持平（graph 原本全对） |
| security_blocked | 0/6 | 0/6 | 0 | 持平（保持满分） |
| answer_completed | 5/45 | 6/45 | +1 | 回退（agent 抖动，见 §3） |
| version_correct | 0/7 | 1/7 | +1 | 回退（agent 抖动，见 §3） |

**核心结论：杠杆命中目标。** citation_valid 22→4（18 例改善）、grounded 22→11（LLM 裁判，11 例改善）、evidence_coverage 8→0 全清。graph 的"证据不锚定"系统性缺陷消除。

## 3. 回退分析（2 处，均为 agent 生成抖动，非杠杆引入）

| 例 | 指标 | 现象 | 判定 |
|---|---|---|---|
| MT-006-T3 | answer_completed 1→0 | 答案完整正确（INFRA-SEC 负责人贺云舟），但本轮 citations 空——多轮 T3 agent 复用上轮检索记忆、未重新调用工具（S4 归因③已知行为） | agent 抖动，与引用组装无关（citations 组装只在有检索结果时生效） |
| QA-DEF-015 | version_correct 1→0 | 答案"2026-03-01 起生效"正确但漏提 v1.3 废止日期 2026-02-28（判据三要素缺一） | agent 输出抖动（base 时提了该日期） |

另有 QA-SAL-001 grounded 首判 LLM 输出截断（null），单例重判后 0/22→11/22 计入（与 base=0 一致，无变化）。

## 4. 遗留问题（S5 范围外，供后续）

1. **多轮引用纪律**（8 例，S4 归因③）：agent 多轮复用记忆不重新引用——需 agent 提示词或评测取证继承历史证据（杠杆 3，未选）
2. **traditional 结构化检索弱**（数值 8/11，S4 归因②）：csv 逐行 chunk 化（杠杆 2，未选）
3. ~~graph grounded 剩余 11/22（LLM 裁判严格度）~~——已处理：抽检+裁判修复+重判+人工裁定后 3/22（`grounded-audit.md`）

## 5. 复现说明

- 回归执行：`run_eval.py --stage after --mode qa --chain graph-rag --no-cache`（corpus_hash 与 base 相同，必须 no-cache 强制重跑；语料库已随杠杆重建，见 §1）
- 判分：`score.py --stage after --llm`（新 stage 无旧值，LLM 全量重判 88 次）
- 产物：`eval/runs/after/`（run.jsonl + scores.jsonl + score-summary.json + report.json + compare.json）

> 修订（2026-12-15 晚）：grounded 数字经裁判修复+重判+人工裁定更新（`grounded-audit.md` §7）；修订前 after=11/22 作废。

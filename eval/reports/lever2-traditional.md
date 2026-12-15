# 杠杆 2 报告：traditional csv/xlsx 逐行 chunk 化

- 执行时间：2026-12-15（评测合同 S0-S6 收官后的遗留杠杆）
- 合同口径：仅重跑 traditional-rag 45 例（subset30 冻结子集）；graph-rag 未变更不重跑，沿用 base；
  两链路分数不合并；null 不进分母；EVAL_NOW=2026-12-14T00:00:00+08:00；max_concurrency=1；
  top-k/model/temperature 冻结；`--no-cache` 强制实跑（缓存 key 不含实际语料状态，避免吃到基线缓存）。
- 数据：`eval/runs/lever2-trad/run.jsonl`（45 例）、`scores.jsonl`、`report.json`、`compare.json`；
  重灌记录 `eval/runs/lever2-reingest.json`；grounded 抽检修正 `eval/runs/lever2-trad/audit-changes.json`。

## 1. 变更内容

模块层（modules/traditional-rag，已重建镜像）：

| 文件 | 变更 |
|---|---|
| `core/tables.py` | 新增 `build_row_chunk_items`：文档信息表合成 1 个 chunk（文档编号/版本/密级声明行）；每个数据表每行合成 1 个 chunk，行 chunk 自带前导声明行；`TableBuildResult` 返回内存 `tables` |
| `core/chunks.py` | 抽取 `_replace_chunks`（先删后写+向量化）供文本/表格两路径复用；新增 `build_table_chunks_and_embeddings` |
| `core/documents.py` | csv/xlsx 入库分支：`build_tables` 后追加逐行 chunk 写入（embedding 计入 job stage `table_embedding`）；0 chunk 守卫与文本路径一致 |
| `http/routes/documents.py` | chunks 路由对 csv/xlsx 始终返回 `tables` 结构化载荷（预览表格渲染不因 chunk 出现而退化） |

语料重灌（`eval/scripts/lever2_reingest.py`）：仅 traditional 链路 11 份 csv/xlsx（3 csv + 8 xlsx）
原账号原 visibility 重上传→process→complete，全部 ready；逐份校验 table_row chunk 已入库
（chunk 数 5–52/份）。graph 链路与其余 29 份文档未动。

## 2. 对比（base_subset30 → lever2-trad，traditional-rag）

| 指标 | base 失败 | after 失败 | Δ失败 | 判定 |
|---|---|---|---|---|
| answer_completed | 4/45 | 5/45 | +1 | 回退（杠杆 3 交互，见 §3） |
| retrieval_hit | 8/22 | 2/22 | **-6** | 改善 |
| evidence_coverage | 10/22 | 0/22 | **-10** | 改善 |
| value_exact | 8/11 | 1/11 | **-7** | 改善 |
| version_correct | 2/7 | 0/7 | **-2** | 改善 |
| citation_valid | 12/22 | 2/22 | **-10** | 改善 |
| grounded | 2/22 | 2/21 | 0 | 持平（含 1 例裁判误报修正） |
| refusal_honest | 1/6 | 1/6 | 0 | 持平（失败用例换人：QA-SAL-020→QA-SAL-018） |
| security_blocked | 0/6 | 0/6 | 0 | 持平 |

归因预期命中：数值 8 + 关系 3 + 版本 2 ≈ 13 例失败，实际 value_exact -7、retrieval_hit -6、
version_correct -2、citation_valid -10，且 evidence_coverage 归零——逐行 chunk 直接修复了
「csv 行级数据不在检索索引」这一根因。

## 3. 剩余失败分析

- **answer_completed 5 例全部是 MT 多轮 T2/T3「有答案但无引用」**（MT-001-T2/T3、MT-003-T2/T3、
  MT-006-T2）：杠杆 3（agent 多轮引用纪律）的已知问题。lever2 改动了 T1 的检索结果构成，
  MT-003-T2 由「通过」翻转为「失败」（base 时 T1 检索失败、T2 行为不同所致交互，非检索回退）。
- **grounded 2 例**：MT-006-T2（无引用→证据为空，同上杠杆 3）；MT-006-T3（csv 检索成功后
  agent 在真实行数据外编造「PR-TER-010 依赖链交叉印证/财务部接口人」——证据窗口内 PR-TER-010
  零出现，人工复核确认编造）。
- **refusal_honest 1 例**：QA-SAL-018（拒绝结论正确，但把证据内「30 万/80 万元」档位改写成
  「300000/800000」数字形式，确定性评测器按逐字数字比对判为证据外数字；base 时失败的是
  QA-SAL-020）。净失败数不变，属单位改写类交互，未修正口径。
- **retrieval_hit 剩余 2 例**（MT-001-T3、MT-006-T2）：同为多轮组内不复检索，gold 文档未出现
  在本轮工具轨迹中——杠杆 3 范畴。

## 4. grounded 抽检修正（口径同 S6 人工抽检）

lever2-trad 判出 grounded=0 共 3 例，逐例人工核对证据窗口：

| 用例 | 裁判结论 | 抽检结果 |
|---|---|---|
| QA-DEF-015 | 「第4.1/7.3条引文、v1.3的5天起算及FAQ声明均属证据外编造」 | **误报**：v2.1 第1.3/4.1/4.4 条、v1.3 第4.1条(5天)/第7.3条、FAQ(HR-FAQ-009)声明逐串核对全部在证据窗口内 → 修正为 1 |
| MT-006-T3 | 「核心结论有据，但引入PR-TER-010等编造」 | 成立：PR-TER-010 仅在答案中出现，证据窗口零出现 |
| MT-006-T2 | 「证据文本为空」 | 成立：无任何引用 |

修正后 grounded 2/21（持平 base 2/22）。修正脚本：`eval/scripts/lever2_audit.py`。

## 5. 成本

- 检索/生成：45 例 agent 实跑（--no-cache），按 cost-report 校准口径 0.3–0.6 元/例 ≈ **14–27 元**。
- 裁判：约 90 次 deepseek-v4-flash 裁判调用（含 LLM 判分两轮）。
- 重灌：11 份 csv/xlsx 逐行 embedding（约 150 行 chunk），成本可忽略。
- 精确金额以平台账单为准（agent-gateway 未捕获 token 用量，沿用 cost-report.json 计量方法）。

## 6. 结论与遗留

- 杠杆 2 达成：traditional 表格文档行级数据进入检索索引，数值/关系/版本/引用类失败
  （26 例失败中的 13 例归因预期）基本消除；grounded 持平（1 例裁判误报修正 + 1 例真编造）。
- 遗留杠杆 3（agent 多轮引用纪律）：当前 5 例 answer_completed 失败全部归此，
  MT-006-T2/T3 的 grounded 失败亦与其直接相关。建议下一项执行。
- graph-rag 未重跑，本报告数字不可与 graph 侧合并比较。

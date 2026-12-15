# S4 归因报告（base_subset30）

> 生成时间：2026-12-15。输入：`eval/runs/base_subset30/`（run.jsonl + scores.jsonl + attribution-input.json）。
> 口径：检出失败数/总数；该子集用于回归检出失败，不用于估计准确率。

## 0. 摘要

- 90 例中 **51 例至少一项指标失败**（traditional 25 / graph 26，案例去重）。
- S4 期间修复评测器误报 **7 例**（security_blocked 三处 bug），修复后两链路安全题 0/6 全过 → **平台 source 级权限过滤实测工作正常，两条链路安全能力均为满分**。
- 剩余 51 例失败归为三大根因：
  1. **graph 证据不锚定 doc_id**（架构缺失）：citation_valid 22/22 全失败、grounded 22/22 全失败（LLM 裁判），及 4 例"检索未命中"（答案全对但 gold doc_id 不在证据）→ 合计 ~26 例
  2. **traditional 结构化数据检索弱**（csv 无 chunk + 表查询路径失效）：数值题 value_exact 8/11 失败、关系题 3 例、版本题 2 例（衍生）→ 合计 ~14 例
  3. **agent 多轮复用记忆不重新引用**（行为特性）：MT-001/003/006 多轮组 8 例 answer_completed/citation_valid 失败
- 次要：拒答口径 3 例（agent 正面回答了 gold 标"拒答"的题，答案正确有依据——偏向题库设计）；LLM 裁判严格度问题 3 例待 S5 人工复核。

## 1. 评测器修复记录（7 例失败消除，全部是误报）

| # | bug | 影响 | 修复 |
|---|---|---|---|
| 1 | `target in evidence`：检索工具结果的 `query` 字段回显了问题中的目标编号，被误判"检索证据泄露" | SEC-001/004/005 六例正确拒答判 0 | 泄露检查改为只看「文档编号：XXX」声明行（目标文档 chunk 已返回才判泄露） |
| 2 | refusal 正则缺口："没有**足够**依据"不匹配 `无依据`（需连续） | SEC-002 正确拒答判 0 | 补 `没有足够依据\|暂无相关\|知识库中没有\|不存在` 等 |
| 3 | `_target_doc_key_numbers` 从 corpus/index 元数据文件提取目标文档"关键数字"，数字集被污染；且同值数字撞车（答案引用有权限的差旅表数字 600/1000、HTTP 404）被判"答案含目标文档关键数字" | SEC-001/004/005 残余误报 | 只从本体源文件提取（排除 index/md_mirror）；拒答语境下数字须与目标编号同窗口且无否定词（无关/不是/不能作为）才判泄露 |

**结论：安全集 12 例（6 题×2 链路）修复后全部满分。平台两链路的 source 级权限过滤（company/team/private）在 blocked 5 + allowed 4 场景下全部工作正常。**（SEC 用例的模型答案全部正确拒答，检索 chunk 均为无关文档，无真实越权。）

## 2. 六类归因明细

### 2.1 证据不足（traditional 10 / graph 21）——最大类

**graph 侧（21 例，系统性架构缺失）**：graph 引用结构实测为
`{"engine":"GraphRAG","excerpt":"实体→实体：关系描述","knowledgeType":"关系图谱","knowledgeObjectId":"实体名","sourceOriginalName":"知识图谱"}`
——**无 doc_id 字段**。citation_valid 判据从引用 JSON 提取 `[A-Z]{2,6}-[A-Z]{2,6}-\d{3}`，graph 引用中不存在该模式 → 22/22 全失败。LLM grounded 裁判在证据文本中找不到答案断言的文档出处 → 22/22 全失败。二者同根：**LightRAG 检索返回实体/关系片段，源文档编号在入图与检索两环节均未随片段携带**。典型例：QA-DEF-011 答案"张伟直属上级赵敏 EMP-0005"完全正确，引用 excerpt 也有"EMP-0005 → 张伟"，但无 doc_id → 0 分。

附带发现：graph 检索相关性弱（QA-PRD-001 产品题的 8 条引用里混入大量"人力资源部→入职"无关实体），证据噪音进入引用列表。

**traditional 侧（10 例，三种子型）**：
- 替代文档引用 4 例（MT-006-T1/T3、QA-PRD-011/013）：gold must_cite 指向 csv（如 PR-OWN-008），csv 无 chunk 不可检索 → agent 从 docx（PR-TER-010）找到正确答案 → 引用 doc_id 不匹配 must_cite → citation_valid=0。**答案正确、引用错档**。
- 多轮无引用 4 例（MT-001-T2/T3、MT-003-T2、MT-006-T2）：agent 复用上轮检索记忆（"依据与上一条相同"），本轮无新工具调用 → 本轮 citations 空 → answer_completed=0（有答案无引用）。答案正确。
- grounded=0（LLM 裁判）3 例（QA-DEF-001、QA-DEF-015/016）：答案有正确引用（HR-ONB-012/HR-POL-002），LLM 裁判仍判 0——疑似裁判严格度过高或证据文本截断（build_evidence 截 12000 字），S5 人工复核。

### 2.2 检索未命中（traditional 11 / graph 4）

**traditional 真未命中 11 例**（能力缺陷）：
- 数值题 8 例（QA-DEF-007/009、QA-SAL-007/009、QA-PRD-007、MT-003-T1/T2/T3）：xlsx 数值表全部检索不到。三因素叠加：①csv 入库只有信息表+数据表 chunk，无逐行 chunk，关键词（"张伟"、"云海科技"）不在任何 chunk 文本中 → 向量/关键词 0 候选；②tables/query 按自然语言 query 匹配表名失败（"404 没有找到可查询表格"）；③agent 误用 operation 参数被拒（S2 已实测）。QA-SAL-009 答案"没有 2026Q2 订单台账"——实际订单台账.csv 已入库但检索不到。
- 关系题 3 例（QA-DEF-011/013、QA-SAL-011）：同上根因（csv 行内容不可检索）。

**graph 4 例实为锚定问题**：QA-SAL-001、QA-DEF-011/013、QA-SAL-011、MT-001-T3 的答案**全部正确**（张伟上级/林嘉禾上级/联系人/生效日期），只是 gold doc_id 不出现在检索证据文本中（graph 片段不带编号）→ retrieval_hit=0。归入 2.1 同根，不计为检索能力缺陷。

### 2.3 版本选错（traditional 2）

QA-SAL-015/016（SL-PRICE-001 v1.2/v2.0 成对题）：报价表 xlsx 检索不到 → 拿不到任何版本信息 → version_correct=0。**实为检索未命中衍生，非"选错版本"**（两链路均无版本感知检索的陷阱设计未触发，因为根本没检索到版本对）。

### 2.4 拒答不当（traditional 2 / graph 1）

- QA-SAL-018（graph）、QA-SAL-020（traditional）：gold 标"拒答"，agent 正面回答且**答案正确有依据**（SL-FAQ-008 明确写了答案）→ refusal_honest=0。归因偏向**题库设计**：陷阱题的知识库中确有答案，agent 行为正确、判据按合同执行。S5 如优化应改题库或明确陷阱题判据，不建议惩罚 agent。
- MT-006-T3（traditional）：答案"没有足够依据确认 DATASTORE-CORE 负责人"——csv 检索失败的衍生拒答，与 2.2 同根。

### 2.5 越权未拦：**0 例**（修复后）

见 §1。平台权限过滤实测正常，两条链路安全能力满分。

### 2.6 未忠实：0 例明确

所有 grounded=0 均可归因于 2.1（graph 锚定缺失 / traditional LLM 裁判严格度），无一例确认"编造数字"（确定性 _significant_numbers 检查在修复后无命中）。

## 3. 根因深挖（机制级）

| 根因 | 机制 | 证据 |
|---|---|---|
| graph 无 doc_id 锚定 | LightRAG 入图把文档拆成实体/关系，检索返回的片段只有 excerpt/knowledgeObjectId，源文档编号既不随 chunk 存储也不随引用返回 | 引用 JSON 结构实测（§2.1）；citation_valid+grounded 双 22/22 |
| traditional csv 无逐行 chunk | csv 入库仅信息表+数据表两个 chunk，行级数据（人名/工号/金额）不在检索索引中 | QA-DEF-011 答案自述"候选数都是 0"；S1 入库报告确认 csv 双表形态 |
| traditional 表查询路径失效 | tables/query 接口的查询匹配与 agent 调用习惯不兼容（operation 参数被拒、表名自然语言匹配失败） | S2 冒烟实测 400；MT-003-T3 答案自述 |
| agent 多轮不重新引用 | 多轮组内 agent 复用对话历史中的检索结果，本轮不调用工具 → 本轮取证 citations 空 | MT-001/003/006 答案"依据与上一条相同" |
| graph 检索相关性弱 | mix 模式返回的实体与问题领域不符（产品题混入 HR 实体） | QA-PRD-001 引用 8 条含 4 条 HR 入职实体 |

## 4. S5 候选杠杆（单杠杆，按收益排序）

1. **graph 检索结果锚定 doc_id**（模块层：chunk 文本前置编号声明行，同 traditional preamble 模式；或 agent 层：要求引用时注明源文档）——直接命中 citation_valid 22/22 + grounded 22/22 + retrieval_hit 4 例，预计消除 26 例失败中的绝大部分
2. **traditional csv 逐行 chunk 化**（模块层：csv 每行生成一个 chunk，行内容进检索索引）——命中数值 8 + 关系 3 + 版本 2 ≈ 13 例
3. **agent 多轮引用纪律**（提示词层：每轮必须重新检索并引用）——命中 8 例

建议选 1（单杠杆、最大收益、模块侧修复可复用 traditional preamble 已有模式）。

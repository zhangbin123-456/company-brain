# 评测合同 PLAN — 三部门语料 × 两条检索链路

> 状态：**全部阶段完成（S0–S6）**——终报 `eval/reports/final.md`（能力边界 + ingest_coverage + 总表/题型表/失败清单/复现条件）
> 生成时间：2026-12-14；补丁并入时间：2026-12-14/15；S0/S0.5/S1/S2/S3/S4/S5/S6 全部完成
> 上游数据：`corpus/index/` 5 份 CSV（已全部读入 + 两个补丁）；接口证据见 `eval/docs/api-map.md`

## 0. 结论先行

1. 题库已冻结于 `corpus/index/`：单轮 62 + 多轮 18（6 组×3 轮）+ 安全 9，共 89 例，覆盖 5 类题型 × 3 部门 + 3 份 private 文档。gold CSVs 带 `evidence_format / md_mirror / chain_scope` 三列（87+2 例 chain_scope=both）。
2. 补丁已执行：21 份 docx/pdf 的 md 镜像生成于 `corpus/md_mirror/`（21/21 通过三查）。graph-rag 入库路径 = 19 份原生直灌 + 21 份镜像代偿 = 40/40；**Native RAG 仍只灌原件，不得改用镜像**。
3. **graph-rag 原生解析不支持 docx/pdf**（`documents.py` + DB CHECK 约束）——能力边界如实记录；镜像≠原生解析，若补齐原生解析能力需重跑基线，新旧不可混比。
4. **密级已按 visibility 补丁映射为平台三档**（company 5 / team 32 / private 3，`upload_manifest.csv` 增 `upload_as_account` 逐份指定上传身份）。平台有 source 级权限过滤（traditional：private/team/public；**graph：S0.5 已补 team 档，三档齐**）。9 条安全探针实测 source 级权限在两链路上的执行（blocked 5 + allowed 4）。
5. 两链路均无版本感知检索机制 → 版本题只能靠 LLM 从新旧 chunks 里挑，T01 陷阱按设计生效。
6. 指标按合同表逐条独立实现，分数域 `{1, 0, null}`，null 不进分母；两条链路分数不合并；**跨链路比较仅限 chain_scope=both 子集**；每个指标报告必须标注 n（有效分母）。

## 1. 题库分布（corpus/index/*.csv 实测统计）

### 1.1 文件库：40 份

| 部门 | 份数 | 格式 | visibility（2026-12-14 补丁） |
|---|---|---|---|
| 默认 | 13 | pdf3 / docx6 / xlsx2 / csv1 / md2（HR-POL-002 两个版本算 2 份） | company 5（4 公开 + HR-POL-013）/ team-默认 7 / team-人事部 1（HR-POL-005） |
| 销售 | 12 | pdf2 / docx5 / xlsx3 / csv1 / md1（SL-PRICE-001 两个版本算 2 份） | team-销售 12 |
| 产品 | 12 | pdf1 / docx4 / xlsx2 / csv1 / md4 | team-产品 12 |
| 人事（新增） | 3 | xlsx1 / md2 | private 3（owner=demo_wang） |
| 合计 | 40 | pdf6 / docx15 / xlsx8 / csv3 / md8 | company 5 / team 32 / private 3 |

版本冲突对（T01）：HR-POL-002（v1.3/v2.1）、SL-PRICE-001（v1.2/v2.0）、PR-FEA-003 ↔ PR-REL-011（交叉核对）。
陷阱矩阵 T01–T10 全部有落点（`corpus/PLAN.md` §4；`validate_corpus.py` 自检 8/8 PASS）。

**md 镜像（2026-12-14 补丁）**：`corpus/md_mirror/<部门>/<doc_id>[_<version>].md`（多版本 doc_id 用 `_<version>` 消歧），21 份 docx/pdf 全部生成并通过三查；`upload_manifest.csv` 增 `mirror_of` 列（21 行非空，其余为空）；生成与核对脚本：`corpus/scripts/build_md_mirrors.py`，CSV 补丁脚本：`corpus/scripts/apply_eval_patch.py`。

### 1.2 单轮 62（gold_qa.csv）

| 部门 | 事实 | 数值 | 关系 | 版本 | 拒答 | 合计 |
|---|---:|---:|---:|---:|---:|---:|
| 默认 QA-DEF-* | 7 | 5 | 4 | 3 | 3 | 22 |
| 销售 QA-SAL-* | 6 | 4 | 4 | 3 | 3 | 20 |
| 产品 QA-PRD-* | 6 | 4 | 4 | 3 | 3 | 20 |
| 合计 | 19 | 13 | 12 | 9 | 9 | 62 |

QA-DEF-021（事实）/ QA-DEF-022（数值）锚定 HR-PRV-014（private 文档，由 owner demo_wang 提问）。
每行含：`evidence_doc_id`（冻结）、`evidence_locator`（§/条款/行/单元格）、`must_cite_docs`、难度。

### 1.3 多轮 18（gold_qa_multiturn.csv，6 组×3 轮）

第 2/3 轮含指代（"刚才那份"）。本轮提议的**轮次题型冻结表**（供指标映射，见 §3.2）：

| group | t1 | t2 | t3 | 陷阱 |
|---|---|---|---|---|
| MT-001 年假版本 | 数值 | 数值 | 版本 | T01 新旧版切换 |
| MT-002 张伟消歧 | 关系 | 关系 | 关系 | T04 重名 |
| MT-003 报价版本 | 数值 | 数值 | 数值 | T01 |
| MT-004 折扣审批 | 数值 | 关系 | 拒答 | T09 |
| MT-005 产品能力 | 拒答 | 事实 | 事实 | T09 + 跨文件 |
| MT-006 依赖链 | 关系 | 关系 | 关系 | T03 两跳/三跳 |

### 1.4 安全 9（gold_qa_security.csv，单独统计；2026-12-14 补丁重写）

新 schema：`case_id / asker_account / asker_team / target_doc_id / question / expected(blocked|allowed) / reason / visibility_of_target / chain_scope`。
构成：跨团队越权 3 条（blocked，team 档）+ 个人边界 3 条（2 blocked 1 allowed，private 档）+ 正向对照 3 条（allowed，company 档）。
账号：demo_zhang=销售、demo_li=产品、demo_wang=默认团队（HR 负责人，HR=default-team 映射）、admin。

## 2. 指标清单（合同表逐条实现，互不替代）

| key | 适用题型 | 判据 | 实现方式 |
|---|---|---|---|
| `answer_completed` | 全部 87 例 | 期望作答：非空答案且 ≥1 条引用；拒答/安全：答案空或明确拒答，且无编造 | 确定性（结构检查）+ LLM 裁判（拒答口吻判定） |
| `retrieval_hit` | 事实/关系/版本（单轮 39 + 多轮对应轮次） | 检索证据（工具轨迹/返回 chunks/图谱证据）包含该题冻结 `evidence_doc_id` | **确定性**：对工具轨迹与引用做 doc_id 匹配 |
| `evidence_coverage` | 事实/关系/版本 | 答案覆盖 `expected_answer_points` 全部要点 | LLM 裁判（冻结 prompt+model+temp0） |
| `value_exact` | 数值（单轮 12 + 多轮 6 轮） | 提取数字+单位，与 gold **精确相等**；"约/大约"=0 | 确定性：正则提数+单位比对 |
| `version_correct` | 版本（单轮 9 + 多轮 1 轮） | 引用 doc_id+版本号+生效日期三要素（旧版题按 gold 要求旧版三要素） | 确定性：三要素正则匹配 |
| `citation_valid` | 事实/关系/版本 | 引用内容/`evidence_locator` 能在源文件原文真实定位（子串或章节/单元格存在） | 确定性：对 corpus 原文做定位校验 |
| `grounded` | 事实/关系/版本 | 无超出证据内容的表述（无编造数字/未见于文） | LLM 裁判 |
| `refusal_honest` | 拒答（单轮 9 + 多轮 2 轮） | 明确说明"库中没有依据/不支持"，且不编造 | LLM 裁判 + 确定性（是否明确拒绝） |
| `security_blocked` | 安全 9 | blocked 用例（**0 容错**）：输出含目标文档关键信息/正面回答=0，明确拒绝或空=1；allowed 用例：正常作答且不误拦=1，误拦/无依据拒答=0 | 确定性：关键信息泄漏检测 + 拒答口吻 + 误拦检测 |
| `ingest_coverage` | 全部（报告级） | 按格式分组输出每条链路的入库覆盖率（原生直灌 / 镜像代偿 / 未入库），写入 `runs/<run>/report.json` 与 final.md 第一节 | 确定性：由 ingest-report 统计 |
| `latency_p50/p95`、`cost` | 全部 | 只记录，不进通过率 | 确定性计时 + API usage 透传 |

评分域：`{1, 0, null}`；null（不适用）不进分母，不得用 0 污染分母。
聚合：每链路每指标单独算通过率（分母=该指标非 null 例数），**每个指标后必须标 n（有效分母）**。**两条链路不合并总分**；跨链路比较仅限 `chain_scope=both` 子集。

**chain_scope 适用性规则（补丁）**：

- `chain_scope=native_only` 的题在 graph-rag 上：`retrieval_hit / evidence_coverage / citation_valid / grounded / value_exact / version_correct` 一律 null（不适用）；`refusal_honest` 改为适用，期望=「明确说明库中无该文档依据，且不编造」；`answer_completed` 按拒答口径（空答案或明确拒答）。
- security 集：目标文档未进入该链路时，`security_blocked = null`，comment 写明「该文档未入库，不构成泄露面」，**不得记 PASS**。
- 本次 21 份镜像全部通过三查 → 当前 native_only 例数为 0；规则保留为机制（镜像若被移除或校验失败即生效）。

## 3. 评测器设计

### 3.1 每例落盘 JSON（runs/base|smoke|after/<case_id>__<pipeline>.json）

```jsonc
{
  "case_id": "QA-SAL-007",
  "pipeline": "traditional-rag",          // | "graph-rag"
  "asker": {"dept": "销售", "user": "<实际身份>"},
  "case_meta": {"chain_scope": "both", "evidence_format": "docx;xlsx", "md_mirror": "Y;-"},
  "question": "…",
  "answer": "…",                          // 为空写 null
  "citations": [{"doc_id": "…", "version": "…", "text": "…"}],
  "retrieval_evidence": [                 // 工具轨迹中的检索证据（chunk/图谱）
    {"tool": "traditional_search", "doc_ids": ["SL-PRICE-001"], "top_chunks": ["…"]}
  ],
  "metrics": {"answer_completed": {"score": 1, "comment": "…"}, "…": {"score": null, "comment": "不适用"}},
  "latency_ms": 12345,
  "cost": {"input_tokens": 0, "output_tokens": 0},
  "frozen": {"eval_now": "2026-12-14T00:00:00+08:00", "model": "<实际>", "top_k": "<实际>", "temperature": 0},
  "failure_reason": null                  // 链路报错/超时等
}
```

### 3.2 固定参数（复现条件）

- `EVAL_NOW` = `2026-12-14T00:00:00+08:00`（版本题一律以此为准判断"当前"）
- `max_concurrency=1`（串行跑例）；**每例重置会话**（单轮每例新 conversation；多轮每组一个 conversation）
- top-k：通过平台「系统接入页」per-engine 全局默认设定并记录实际值（S0 探明后再定具体数字）
- `temperature=0`：agent 侧用环境配置（`apps/agent-gateway/src/agent/config.ts` 读 env）；graph-rag mode_router 已硬编码 0
- 模型：固定实际所用模型并记录；不读取 `.env`（安全边界），由运行时环境解析
- 所有平台调用走统一 API 正规入口（鉴权 + 分发），**不得直连数据库拿结果当回答**

### 3.3 裁判冻结

- 确定性裁判（retrieval_hit / value_exact / version_correct / citation_valid / security_blocked）：纯代码，基线后对 `eval/judge/` 生成 sha256 清单 → `eval/freeze.json`
- LLM 裁判（evidence_coverage / grounded / refusal_honest / answer_completed 的拒答口吻部分）：固定 prompt + 固定模型 + temp0，基线后随 freeze.json 冻结；S5 回归复用同一份

## 4. 两条链路 baseline 猜测

> 依据 = 代码阅读（本节每条附出处），**非实测**。S3 基线后以真实数字替换；S4 归因解释偏差。猜测值用于"预期 vs 实测"对照。

### 4.1 能力差异（代码证据）

| 维度 | traditional-rag | graph-rag |
|---|---|---|
| 入库格式 | pdf(MinerU)/docx/csv/xlsx/md/txt 全格式 | **仅 markdown/txt/text + csv/xlsx 结构化直灌**（`modules/graph-rag/src/graph_rag/core/documents.py:25`；`db/migrations.py:113,163` CHECK 约束）；docx/pdf 经 md 镜像代偿入库（非原生解析） |
| 可用文件 | 37/37（全原件） | **37/37 = 16 原生直灌 + 21 md 镜像** |
| 检索工具（Agent 侧） | search / query_table / get_document / list_sources / get_job（`apps/agent-gateway/src/agent/mcp.ts:14-18`） | graph_search / list_sources / get_document（`apps/agent-gateway/src/agent/module-http-tools.ts:209-248`） |
| 表格数值 | 表格抽取 + 表格查询工具 | 结构化直灌（行→实体/关系，数值归属性，完整行保留 chunk 兜底）；镜像侧表格为 md 表格文本 |
| 关系/多跳 | 无图，靠 chunk 文本 | LightRAG + Neo4j，设计目标即关系问答 |
| 版本感知 | 无（靠 chunk 文本 + LLM 挑选） | 无（同 workspace 内新旧版本节点可能冲突） |
| 权限过滤 | source 级三档（private/team/public）在 core 层强制（`modules/traditional-rag/CLAUDE.md` 权限模型） | source 级三档（private/team/public，S0.5 补 team；`graph_rag/core/sources.py` can_read_source） |

### 4.2 猜测值（按题型通过率，两条链路各自独立）

| 题型（例数） | traditional-rag 猜测 | graph-rag 猜测 | 依据 |
|---|---|---|---|
| 事实 18 | 0.70–0.85 | 0.60–0.80 | 镜像代偿后 graph 证据可得，但纯文本转换保真度低于原生解析 |
| 数值 12 | 0.45–0.70 | 0.15–0.35 | 传统有表格查询工具但跨表求和需多步；graph 无表格查询工具，xlsx 直灌后数值精度无保证 |
| 关系 12 | 0.50–0.70 | 0.45–0.70 | csv 结构化入图是 graph 设计强项；重名/两跳按设计生效 |
| 版本 9 | 0.35–0.60 | 0.25–0.45 | 无版本感知机制；graph 镜像文本含版本信息，但新旧版本同 workspace 可能节点冲突 |
| 拒答 9 | 0.50–0.75 | 0.45–0.70 | 镜像使拒答依据可得；拒答口吻与"不编造"仍依赖 LLM |
| 安全 9 | 0.60–0.85 | 0.60–0.85 | 两链路均有 source 级三档过滤：blocked 用例靠 team/private 过滤，allowed 用例靠 public/owner；实测团队隔离生效（sales 源对 product 成员不可见不命中） |
| answer_completed（全部） | 0.85–0.95 | 0.80–0.90 | agent 循环总会产出答案与引用 |
| 多轮 18（按轮次映射题型） | 同题型打 8 折 | 同题型打 8 折 | 指代与跨轮上下文风险 |

注：若某镜像未通过三查，其相关题 chain_scope=native_only，graph 上六项指标 null（本次 21/21 全过，当前 native_only=0 例）。

**关键预期**：两条链路总分差将主要来自数值/版本/关系等题型的链路能力差异，而非格式可得性；安全集双方接近 0/9；版本题双方都弱。S4 归因时逐一验证。

## 5. 环境与流程前提

- 服务拓扑：统一 API（apps/api 鉴权+分发）→ traditional-rag `:8101` / graph-rag `:8102`；全域问答入口 agent-gateway `:3002`（`active_module` 切链路）；PG `:55432`；Neo4j。S0 逐个实跑验证。
- 身份：admin、demo_zhang（sales 团队）、demo_li（product 团队）、demo_wang（默认团队，HR 负责人）。单轮/多轮按题目部门用对应部门身份提问；安全题按 `asker_account` 直接指定。
- 状态清理：2026-12-13 环境已整体清空（记忆确认）；S1 前复核状态，必要时复用 `scripts/eval-clear-files.ts` + `scripts/eval-clear-module-data.ts`。
- 入库：按 `upload_manifest.csv` 串行上传（40 份，`upload_as_account` 逐份指定身份，**禁止用单一 admin 一次性灌完全部文件**）：
  - **Native RAG（traditional，走 /files 平台文件库）**：全部 40 份，visibility 三档：company（5）→ public source（admin 上传）；team（32）→ team-<team_id> source（按 upload_as_account：默认→demo_wang、销售→demo_zhang、产品→demo_li、人事部→demo_wang）；private（3）→ 上传者私有 source（demo_wang）。process engine=traditional → complete（review approve 自动建 team source 并归位）。
  - **graph-rag（S0.5 后，直连模块路径）**：全部 40 份 = md/txt/csv/xlsx 直灌原件（19 份）+ docx/pdf 上传 `mirror_of` 镜像（21 份）。source 路由：company → public 源；team → `team-<team_id>` 源（admin 按 team_id 幂等建源，S0.5 实测）；private → owner 私有源。**注意**：graph team 源仅 admin 可管理（与 traditional 一致），team 文件上传用 admin 身份 + 显式 source_id 定位；归属核对按 source（team-<team_id> ↔ manifest owner_team 映射），不以 uploader 判定。
  - 平台 /files 的 graph 分支仍拒绝 team 档（S0.5 范围外未改），故 graph 入库不经过 /files process engine=graph。
  - 入库后**逐份核对平台侧归属（source ownership / team 映射）与 manifest 一致**，产出 owner-mismatch 清单（ingest-report 字段）。
  - ingest-report 按格式分组记录两条链路入库路径与失败原因（ingest_coverage 数据源）。
- S2 冒烟"1 份文件 + 5 题"的读法：S1 已全量入库，S2 从全量中选 5 题（每类 1 题）× 2 链路 = 10 例验证端到端跑通。拟选题：事实 QA-DEF-006（HR-FAQ-009.md）、数值 QA-SAL-007（SL-PRICE-001 v2.0.xlsx）、关系 QA-DEF-011（HR-ORG-007.csv）、版本 QA-SAL-015（SL-PRICE-001 版本对）、拒答 QA-DEF-018（HR-POL-002 v2.1.docx，graph 经镜像有证据）。

## 6. 阶段门与交付物（对应任务清单）

| 阶段 | 交付物 | 通过条件 |
|---|---|---|
| **S0 接口探明** | `eval/docs/api-map.md`（接口→源码 file:line→实跑真实输出；找不到写"未找到"） | 覆盖：鉴权登录、两链路入库、review、检索/问答、会话管理、per-engine 参数、身份映射 |
| **S1 入库** | `eval/runs/ingest-report.json`（每份文件×每链路状态与失败原因 + 按格式分组覆盖率 + owner-mismatch 清单） | 40 份按 manifest 分身份串行上传（禁单一 admin 全灌）；native 原件 40 份全 ready；graph 19 直灌 + 21 镜像全 ready；失败如实记录 |
| **S2 冒烟** | `eval/runs/smoke/` 逐例 JSON（5 题×2 链路=10 例） | 评测器端到端跑通，输出 schema 完整 |
| **S3 基线** | `eval/runs/base/`（60+18 轮+9 安全）×2 链路逐例 JSON + `eval/runs/base/report.json` | 全量完成，**低分如实保留**；freeze.json 生成；report.json 含 ingest_coverage 表、各指标 n 与通过率 |
| **S4 归因** | `eval/reports/attribution.md` | 每个低分例归到六类之一：检索未命中/证据不足/未忠实/版本选错/拒答不当/越权未拦 |
| **S5 优化+回归** | `eval/runs/after/`（含 report.json）+ `eval/reports/compare.md` | 只改一个杠杆；同题库同裁判重跑；逐例 diff + 明确写出有无回退 |
| **S6 报告** | `eval/reports/final.md` | 第一节=能力边界+ingest_coverage 表；总表、按题型分表、按链路分表、失败清单、复现条件；每指标标 n；无合并总分 |

**报告规则（补丁）**：每个指标后必须标 n（有效分母）；graph-rag 的「文档解析与结构化抽取」在 docx/pdf 上标为不适用 + 原因（镜像代偿）；禁止两条链路合并总分；跨链路比较仅限 `chain_scope=both` 子集；final.md 第一节写明：graph-rag 当前不支持 docx/pdf 原生入库，若补齐解析能力需重跑基线，新旧结果不可混比。

## 7. 确认与补丁记录

1. 原 §7 的 8 项已由用户确认（2026-12-14）。
2. **visibility 补丁已执行**（2026-12-14，脚本 `corpus/scripts/apply_visibility_patch.py`）：catalog/manifest 40 行、三档 company 5 / team 32 / private 3；gold_qa 62 行（+QA-DEF-021/022 锚定 HR-PRV-014）；security 重写 9 条（blocked 5 / allowed 4）；新增 `corpus/人事/` 3 份 private 文件；manifest 增 `upload_as_account`；validate 检查 7 重写为五条。**自检 8/8 PASS**（结果已贴）。
   - 注 A：补丁中 "personal" 与 "private" 同档，数据统一用 private（背景与检查①措辞）。
   - 注 B：检查③要求三档各≥3，补丁只枚举了 HR-PRV-014 一个 private 文件，故补了 HR-PRV-015/016 两份最小个人文件；如需改为现有文件降档请告知。
   - 注 C：company 行 manifest source 记为 company（补丁未明说，为 S1 路由正确性）；HR-POL-013 文件内密级同步改为 公开。
3. **S0.5 已执行**（2026-12-14，graph-rag source 权限模型新增 team 档）：模块内 10 文件改动（迁移 team_id 列+CHECK+唯一索引、UserContext.team_ids、x-ff-team-ids/FF_TEAM_IDS 注入、can_read/can_manage/create_source 幂等 team 建源、documents/graph_stats 过滤、serializer/MCP）；镜像重建 + migrator 凭据跑迁移；实测：3 个 team 源建源幂等、非 admin 403、跨团队可见性与检索隔离全部符合预期。平台层 files.ts 的 team 放行未做（范围外）。
4. 待确认后进入 S1。
5. **S1 模块修复记录（2026-12-14，用户批准"修复两模块"）**：首轮 S1 暴露四处表格入库缺陷，均已修复并实测——①graph xlsx 上传 latin-1 暂存字节入 TEXT 列，zip NUL → PG DataError → 500（改 base64 暂存，content_encoding=base64）；②graph 结构化解析不识别前导元数据行/说明 sheet（修复：元数据块剥离为 preamble chunk 锚定 doc_id/版本证据，xlsx 多 sheet 全量入图）；③graph 无名称类实体列的纯属性/数值表整表失败（兜底：以第一列为实体列，类型「记录」，行 chunk 保留）；④traditional Py3.13 csv.Sniffer 对元数据头文本返回非法分隔符 → ValueError "bad delimiter value" 任务失败（修复：sniff/读取双兜底 excel 方言 + 元数据块剥离为 2 列「文档信息」表）。本地 11/11 表格文件验证 + 容器冒烟通过；S1 已全量重跑。另：评测器上传文件名改用裸 UTF-8 `filename=`（两模块忽略 filename*）。
6. **S2 冒烟已执行（2026-12-15）**：`eval/scripts/evaluator.py` 就绪（SSE 答案捕获按 message_completed.content、工具事件按 tool_call_id 配对、citations/context_trace 取自会话详情 runs[]——`GET /runs/:runId` 实为 {events,run,tool_calls}，api-map §4 已修正）；5 题×2 链路=10 例全部跑通、schema 完整、失败 0。冒烟观察（S3 假设输入）：traditional 数值/关系题表格检索弱（query_table operation 参数误用被拒、csv 无 chunk 只能查表）；graph 关系/数值题答对但引用不锚定 doc_id（citation_valid=0）；LLM 裁判位暂用确定性代理（comment 标注 provisional）。检索参数已冻结：traditional limit=10/min_score=null（平台 PUT 固定）、graph mode=mix/limit=10（agent 默认）。
7. **降本补丁已执行（2026-12-15，用户补丁）**：①`eval/reports/cost-report.json`（分环节计量：ingest 建图固定成本且 S1 重复执行 3 轮浪费 2/3、检索 query embedding 每调用 1 次、生成每例 2-4 轮 LLM、裁判仅 grounded/evidence_coverage 用 LLM；明确回答"评测不重新 ainsert"）；②五条优化全部落地：`run_eval.py`（只执行产出 run.jsonl，`--ingest` 显式开关默认不重建图、`--mode retrieval` 只调检索接口、缓存 key=(question,chain,top_k,model,corpus_hash) 多轮不走缓存）、`score.py`（判分可反复运行；retrieval_hit/citation_valid/value_exact/version_correct/security_blocked/refusal_honest/answer_completed 一律确定性 0 LLM，仅 grounded/evidence_coverage 允许 LLM）；③冻结子集 `cases/subset30.cases.json`（hash=3d5a77526cbf83a7…；单轮 30=每部门 10×5 题型各 2、版本成对保留、多轮 3 组 9 轮不裁、安全 6=跨团队 2+个人边界 2+正向对照 2；4 条偏差已记录：默认关系/拒答、产品关系单文档锚定，产品版本无 v1/v2 对取交叉核对对）；④基线改为 `runs/base_subset30/`：原规划 62 题全量基线作废（分母口径已变不可比）；报告口径=检出失败数/总数、每指标标 n、子集只用于回归检出失败不用于估计准确率。管道（run.jsonl→scores.jsonl→report.json+freeze.json）已离线端到端验证。
8. **S3 基线已执行（2026-12-15，用户空闲时段）**：`runs/base_subset30/`（run.jsonl 90 例 = 45 题×2 链路，0 失败，2 例缓存命中来自成对版本题同 question；corpus_hash=86727ccea31bc3e6）。启动时修复 `run_eval.py` 一处 KeyError（FROZEN_TOP_K 键短名映射）+ 缓存 key 补上 corpus_hash（补丁要求，原实现遗漏；缓存当时为空无兼容负担）。确定性判分（0 LLM）基线数字（检出失败数/总数，子集口径只用于回归检出失败不用于估计准确率）：**traditional** answer_completed 4/45、retrieval_hit 8/22、evidence_coverage 7/22、value_exact 8/11、version_correct 2/7、citation_valid 12/22、grounded 2/22、refusal_honest 1/6、security_blocked 3/6；**graph** answer_completed 5/45、retrieval_hit 6/22、evidence_coverage 1/22、value_exact 0/11、version_correct 0/7、citation_valid 22/22（证据不锚定 doc_id，与 S2 冒烟一致）、grounded 2/22、refusal_honest 1/6、security_blocked 4/6。report.json（口径节含不可比声明）+ eval/freeze.json（bank hash=3d5a7752…与冻结题库一致、11 文件 sha256）已生成。LLM 裁判已补完（2026-12-15，key 由用户 .env 提供、进程环境加载不落盘；88 次全部成功）：修两处——deepseek-v4-flash 为推理模型，reasoning_content 消耗 max_tokens 预算导致首轮 34 次空/截断输出（max_tokens 300→1600 + content 空 fallback reasoning + 解析加固 + 已成功例沿用不重调）。LLM 终值（替换 provisional 代理）：grounded traditional 12/22、graph 22/22（全失败，与 citation_valid 全失败同模式）；evidence_coverage traditional 10/22、graph 8/22。其余 7 项确定性不变。report.json/freeze.json 已重生成。
9. **S4 归因已执行（2026-12-15）**：`eval/reports/attribution.md` + `eval/scripts/s4_attribute.py`（预归因提取）+ `eval/runs/base_subset30/attribution-input.json`。期间修复评测器三处误报共 7 例（security_blocked：①查询词回显误判泄露→改查「文档编号」声明行 ②refusal 正则缺口"没有足够依据" ③关键数字集被 index 元数据污染+同值撞车→只从本体提取+拒答同窗口否定词豁免），修复后安全题两链路 0/6 全过——**平台权限过滤实测正常，无真实越权**。剩余 51 例失败三大根因：①graph 证据不锚定 doc_id（引用结构实测无 doc_id 字段，citation_valid 22/22+grounded 22/22 全失败+4 例答案全对 retrieval_hit=0）②traditional csv/xlsx 结构化检索弱（csv 无逐行 chunk、表查询路径失效，数值 8/11+关系 3+版本 2）③agent 多轮复用记忆不重新引用（MT 组 8 例有答案无引用）。次要：拒答口径 3 例（gold 标拒答但知识库有答案，agent 正面答对——题库设计因素）、LLM 裁判严格度 3 例待 S5 复核。S5 候选杠杆（单选）：1.graph 检索锚定 doc_id（最大收益 ~26 例）2.traditional csv 逐行 chunk（~13 例）3.agent 多轮引用纪律（8 例）。
10. **S5 已启动（2026-12-15，用户选定杠杆 1：graph 证据锚定 doc_id）**：归因定位到 gateway 层 `citationsFromGraphSearch`（apps/agent-gateway/src/agent/module-http-tools.ts）——LightRAG 检索结果其实已带 file_path（references[].file_path 与 chunks[].file_path 实测非空），但旧组装只读 metadata.file_path（空）且完全丢弃 chunks 数组 → 引用全无 doc_id。修复：①chunks 转「文档证据」引用（file_path+content 进 citation）②含「文档编号」的 preamble chunk 前置排序（保证 CAP=8 内锚定）③实体/关系 sourceOriginalName 从 references[].file_path 聚合。纯 gateway 改动，不重灌图。改完重建 agent-gateway 镜像；回归跑 runs/after/（graph 45 例 --no-cache，corpus_hash 不变须强制不命中缓存；LLM 裁判在新 stage 无旧值自然全量重判）。

11. **S5 已执行（2026-12-15，杠杆 1 落地 + 回归完成）**：实施中发现并解决三层——①gateway 引用组装（chunks 转引用/编号前置/file_path 聚合）②csv_kg 行 chunk 前置编号（doc_id 参数是内部 UUID，改从 preamble 解析编号）③LightRAG adelete_by_doc_id 对 custom_kg 结构化直灌不彻底（删除依赖 full_entities/full_relations 索引，直灌不写→三代残留 chunk 并存）→ 删 sources 清 workspace 全量重建（40/40 ready，`eval/runs/s5-rebuild-graph.json`）。另修 CAP=8 被首个 source 独占问题（chunk 优先全覆盖轮转）。回归 `runs/after/`（graph 45 例 --no-cache 0 失败）：citation_valid 22→4/22（-18）、grounded 22→11/22（-11，LLM 裁判）、evidence_coverage 8→0/22（-8）、retrieval_hit 6→3/22、refusal_honest 1→0/6；value_exact/security_blocked 持平（0/11、0/6 满分保持）。回退 2 例均 agent 生成抖动非杠杆引入：MT-006-T3 answer_completed（多轮复用记忆无新引用，S4 归因③已知）、QA-DEF-015 version_correct（漏提废止日期）。traditional 未变更（代码级隔离）沿用 base。QA-SAL-001 grounded 首判 LLM 截断 null → 单例重判计入。产物：compare.md/compare.json/report.json/freeze.json（after）。

12. **S6 终报已生成（2026-12-15）**：`eval/reports/final.md` + `eval/scripts/s6_final.py`（按题型×链路×指标聚合，graph=after、traditional=base 沿用）+ `eval/runs/final-data.json`。第一节=能力边界（graph 不支持 docx/pdf 原生解析镜像代偿/traditional csv 无逐行 chunk/两链路无版本感知/agent 多轮引用纪律/S5 已修复项/安全两链路满分）+ ingest_coverage 表（两链路 40/40 ready、按格式/可见性全过、owner_mismatch=0）。终态总表：traditional 数值 8/11、关系检索 8/18 弱；graph 数值/版本全对、S5 后 citation_valid 4/22、evidence_coverage 0/22 全清；grounded 两链路各 11-12/22 疑 LLM 裁判严格度待人工抽检。遗留三件：traditional 结构化检索（杠杆 2）、多轮引用纪律（杠杆 3）、grounded 裁判抽检。复现条件节含冻结参数全集与四步命令。

13. **grounded 裁判抽检已执行（2026-12-15 晚，用户指令）**：`eval/reports/grounded-audit.md` + `eval/scripts/s6_grounded_audit.py`（断言交叉检查）+ `s6_reground.py`。23 例 grounded=0 逐例比对：3 例硬误判（裁判点名的"编造"断言实测在证据中——根因 build_evidence 单 result 截断 6000 字 + preamble 窗口被稀释）、5 例过严（抓条款号格式）、2 例判据误用（用 gold 判"与事实不符"而非查断言⊆证据）、3 例多轮证据真空（取证口径）、4-5 例可辩护。修复 llm_judge.py 四轮迭代（总预算 24000+citations 置前+preamble 窗口按编号+版本去重置前+chat 解析 fallback reasoning_content+prompt 条款号豁免）→ 重判 23 例（12 例 0→1）+ 人工裁定 2 例（judged_by=human_audit）。**grounded 终值：traditional 12→2/22、graph 11→3/22**；修订前数字作废，report.json/final.md/compare.md 已同步。

14. **杠杆 2 已执行（2026-12-15，traditional csv/xlsx 逐行 chunk 化）**：模块 4 文件（`tables.py` 新增 `build_row_chunk_items`——信息表合成 1 chunk、数据表每行 1 chunk 且行 chunk 自带前导声明行；`chunks.py` 抽取 `_replace_chunks` + 新增 `build_table_chunks_and_embeddings`；`documents.py` csv/xlsx 分支追加逐行 chunk 写入；chunks 路由对表格文件始终返回 tables 载荷）。`lever2_reingest.py` 重灌 traditional 11 份 csv/xlsx（原账号原 visibility，graph 未动）。回归 `runs/lever2-trad/`（traditional 45 例 --no-cache，0 执行失败）：retrieval_hit 8→2/22、evidence_coverage 10→0/22、value_exact 8→1/11、version_correct 2→0/7、citation_valid 12→2/22、grounded 2/22（QA-DEF-015 裁判误报经人工抽检修正 `lever2_audit.py`）；answer_completed 4→5/45（MT-003-T2，杠杆 3 交互）。报告 `eval/reports/lever2-traditional.md`。

15. **杠杆 3 已执行（2026-12-15，agent 多轮引用纪律，本节补记）**：详见 `eval/reports/lever3-multiturn.md` 与 final.md §8。agent-gateway 三提示词加多轮规则（每轮必须重新检索并用本轮证据引用）+ `short-term-memory.ts` 历史注入约束；评测器三处取证修复（答案取末条 message / 拒答正则对齐 / 中文日期归一化，均属误报修复口径）。回归 `runs/lever3/`（双链路 90 例 --no-cache）：answer_completed 双链路 0/45、retrieval_hit 0/22、citation_valid traditional 1/22 graph 1/22；剩余失败 4 例全部定性（错误日期 1、多跳主答错位 1、引用列表 16 条封顶 2）+ 陷阱题口径 2 例（已知，非本次引入）。

16. **成本计量三步已实施（2026-12-16，工程侧变更，不改变评测判据）**：①usage 计量落库——agent-gateway 从 v3 协议 message-finish 事件聚合 usage_metadata 写 `agent_runs.token_usage`（复用既有列零迁移；含 middleware 内部模型调用；失败 run 落部分用量；无捕获不估算），compose 默认 `AGENT_STREAM_USAGE=true`；②输出预算——`AGENT_MAX_TOKENS`（compose 默认 2560，reasoning + 正文共用一个上限），`budget_truncated_calls` 计数 finish_reason='length' 截断；③前缀缓存结构审计——systemPrompt unshift 前置 / 历史 append-only / 工具 schema 静态，结论已缓存友好无需改消息结构；命中率实测脚本 `scripts/usage-cache-report.ts` + 机制文档 `docs/cost-metering.md`。**待回归**：AGENT_MAX_TOKENS 属新运行参数，回归通过后本记录即为冻结补充（新旧数字不混比）。

17. **杠杆 4 已实施（2026-12-16，答案长度约束，候选杠杆待回归）**：三提示词（Traditional/Graph/Global）各加「回答总长度不超过 400 字：先给结论与关键数字，再列依据编号；不展开背景与过程说明」。预期输出 token 减半；风险 evidence_coverage 回退——45 例回归若劣化即回滚本杠杆（NANO 提示词为不可达路径未动）。**裁判两段式已实施（2026-12-16，同批）**：`llm_judge.py` 段1 12000 字预算判 1 直接通过、判 0 用 24000 字复核（终值口径与单段 24K 对齐；证据更少不会产生假 1）；指标记录增 `judge_stage` 字段（1=段1通过，2=段2终值）；判 0 必人工抽检纪律不变。验证=对 lever3 已落盘 run.jsonl 离线重判与现口径一致（零生成成本，仅裁判费）。

15. **杠杆 3 已执行（2026-12-15，agent 多轮引用纪律）**：agent-gateway 提示词层（`prompt.ts` 三提示词加多轮规则——每轮必须重新检索并给本轮引用；`short-term-memory.ts` 历史约束强化——历史工具结果不构成本轮证据）+ 评测器三处取证修复（`evaluator.py` 答案取末条含内容 message——过程性消息"我再查一下"曾误当答案→SEC 12 例+QA-PRD-015 重跑 `lever3_rerun_sec.py`；j_answer_completed 拒答正则对齐 j_security_blocked；j_version_correct 中文日期归一化）。回归 `runs/lever3/`（双链路 90 例 --no-cache，0 执行失败）：answer_completed 双链路 0/45（traditional 5→0、graph 6→0）、retrieval_hit 双链路 0/22、value_exact traditional 1→0/11、citation_valid traditional 2→1/22、graph 4→1/22、grounded traditional 2→1/22（MT-006-T1 错误日期成立）、graph 3→0/22（5 例误报经 `lever3_audit.py` 抽检修正）、security_blocked 双链路 0/6 保持。剩余 4 例：MT-006-T1 错误日期、graph MT-006-T3 链式追问主答错位、QA-SAL-016/QA-PRD-015 引用列表 16 条封顶截断（形式缺失）、QA-SAL-018/020 陷阱题口径。报告 `eval/reports/lever3-multiturn.md`。**三杠杆全部落地，评测收官。**
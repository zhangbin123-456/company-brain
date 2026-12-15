# API Map — 统一 API 接口探明（S0）

> 生成：2026-12-14（全部条目均实跑一次，输出为真实截断值；找不到的如实标"未找到"）
> 环境：portfolio 栈 docker（web :3000 / api :3001 / agent-gateway :3002 / traditional-rag :8101 内部 / graph-rag :8102 内部 / PG :55432 / Neo4j :7474）

## 0. 身份与账号（实跑确认）

| 账号 | 密码来源 | team_ids | 角色 |
|---|---|---|---|
| admin | 用户提供（会话内使用，不落盘） | platform-admin | 管理员（review/process/complete/settings 唯一入口） |
| demo_zhang | demo123456（seed 默认） | sales | 销售 |
| demo_li | demo123456 | product | 产品 |
| demo_wang | demo123456 | default-team | 默认团队（HR 负责人，HR=default-team） |

团队（GET /teams 实测）：default-team（默认团队）/ sales（销售团队）/ product（产品团队）/ platform-admin。
**无"人事部"团队**——corpus 的 owner_team=人事部 在平台侧映射 default-team。

## 1. 鉴权与基础

| 接口 | 源码 | 实跑输出（真实） |
|---|---|---|
| POST /auth/login | `apps/api/src/routes/auth.ts:88` | 200 `{"token":"ff_4f57e55c-…","token_type":"Bearer","user":{"username":"demo_zhang","team_ids":["sales"]}}` |
| GET /auth/me | `apps/api/src/routes/auth.ts:98` | 200 `{"user":{"id":"…","username":"demo_wang","is_admin":false,"team_ids":["default-team"]}}` |
| GET /health | `apps/api/src/routes/system.ts:7` | 200 `{"status":"ok","service":"api"}` |
| GET /modules | `apps/api/src/routes/system.ts:9` | 200 两模块，`httpBaseUrl: http://traditional-rag:8101` / `http://graph-rag:8102` |
| GET /modules/health | `apps/api/src/routes/system.ts:11` | 200 `{"modules":[{"status":"ok","service":"traditional-rag"},{"status":"ok","service":"graph-rag","graph":"ready"}]}` |
| GET /teams | `apps/api/src/routes/admin.ts:14` | 200 4 个团队（见上表） |
| GET /admin/users | `apps/api/src/routes/admin.ts:34` | 200 4 用户；非 admin 403 |
| GET/PUT /admin/search-defaults | `apps/api/src/routes/admin.ts:72/84` | 200 `{"defaults":{"limit":null,"min_score":null}}`（=模块默认；PUT 可设 1-30 / 0-1 或 null 恢复默认） |

分发与鉴权：`/traditional/*` → `apps/api/src/routes/rag.ts:34`（proxyModule），`/graph/*` → `rag.ts:35`；网关 `packages/gateway/src/index.ts:95-105` 注入内部头 `x-ff-internal-token / x-ff-user-id / x-ff-username / x-ff-is-admin / x-ff-team-ids`。

## 2. 文件库（平台正规入库动线，S1 主路径）

| 接口 | 源码 | 实跑输出（真实） |
|---|---|---|
| POST /files（multipart: file + visibility） | `apps/api/src/routes/files.ts:21` → `packages/platform/src/files.ts:143` | 201 `{"file":{"id":"d8b302de…","name":"s0_probe.md","visibility":"private","review_status":"awaiting_review","module_document_id":"995dd188…"}}`（上传即落 traditional 私有 source，defer_processing=true，files.ts:166） |
| GET /files | `apps/api/src/routes/files.ts:38` → `files.ts:212` | 200 列表（admin 全见 / owner 自己 / ready 后 company+team 范围可见，files.ts:212-227） |
| POST /files/:id/process `{engine:"traditional"\|"graph", chunkSize?, chunkOverlap?}` | `apps/api/src/routes/files.ts:91` → `files.ts:469` | 200 `{"result":{"engine":"traditional","refId":"432bd0b7…(job)","documentId":"…"}}`；graph 返 `refId=graph document id`。**graph 路径硬拒绝 team 档文件**（files.ts:508-510：`GraphRAG 暂不支持团队空间文件`）与 md/txt/csv/xlsx 之外格式（files.ts:511-515） |
| POST /files/:id/complete | `apps/api/src/routes/files.ts:127` → `files.ts:565` | 200 `{"file":{…,"review_status":"ready"}}`。traditional 分支：校验 awaiting_review → resolveTargetSourceId（private→上传者私有 source；team→`team-<team_id>`（ensureTeamSource files.ts:263-272）；company→public source）→ review approve（files.ts:577-600）；graph 分支：校验 graph doc ready → 标 ready（files.ts:601-624）。**单文件单引擎**：pipelineEngine 单列，最后一次 process 决定 complete 走哪支 |
| POST /files/:id/review `{action, note}` | `apps/api/src/routes/files.ts:62` → `files.ts:284` | approve 归位 / reject 记原因；非 admin 403 |
| DELETE /files/:id | `apps/api/src/routes/files.ts:143` → `files.ts:650` | purge 链路：graph doc `?purge=true` 清实体/关系，traditional doc `?purge=true` 硬删 cascade（files.ts:656-674） |

**双链路入库结论（S1 设计依据）**：同一份文件要进两条链路 = 上传两次（两条 files 记录，各 process 一个 engine 再 complete）。team 档文件无法经 /files 进 graph。

## 3. 模块接口（统一 API 下）

### traditional-rag

| 接口 | 源码 | 实跑输出（真实） |
|---|---|---|
| GET /traditional/sources | `modules/traditional-rag/src/traditional_rag/http/routes/sources.py:24` | 200 私有 source 自动创建（`user/<username>`，kind=private）；team source 仅成员+管理员可见；public 全员可见 |
| POST /traditional/sources | `sources.py:35` | 201 `{"source":{"id":"3a224599…","name":"公司知识库","kind":"public"}}`（admin 建 public，S0 已建） |
| POST /traditional/internal/team-sources/:team_id | `sources.py` 同模块 `http/routes/internal.py:27` | 经统一 API `/traditional/*` 前缀 → **404 实测**（内部路径不暴露给客户端）；平台在 review approve 时经 gateway 内部自动调用（files.ts:263-272, 349），S1 无需手工建 |
| POST /traditional/documents（multipart, defer_processing） | `http/routes/documents.py:63` | 201（见 /files 上传） |
| POST /traditional/documents/:id/process | `documents.py:95` | 200 job id；文档 `processing` → `awaiting_review`（实测 3s） |
| GET /traditional/documents | `documents.py:111` | 200 `{"documents":[…status/source_id/file_type/…]}` |
| GET /traditional/documents/:id | `documents.py:123` | 200 状态机：uploaded/processing/awaiting_review/ready/rejected/failed |
| GET /traditional/documents/:id/file | `documents.py:132` | 200 原始字节（平台 graph 上传时取字节转送，files.ts:520-539） |
| DELETE /traditional/documents/:id?purge=true | `documents.py:147` | purge 硬删 + cascade |
| POST /traditional/search | `http/routes/search.py:24`（QueryRequest：query/limit(1-30)/min_score/source_id/source_ids/document_id/file_types） | 200 `{"results":[{"chunk":{"id":"…","document_id":"…","source_id":"…","chunk_index":0,"text":"…","snippet":"…","metadata":{…},"score":…}}]}` |

### graph-rag

| 接口 | 源码 | 实跑输出（真实） |
|---|---|---|
| GET /graph/sources | `modules/graph-rag/src/graph_rag/http/routes/sources.py:27` | 200 私有自动创建；**权限模型三档 private/team/public（S0.5 新增 team）**（`core/sources.py`：admin / public / owner / 同团队成员可读） |
| POST /graph/sources | `sources.py:38` | 201 `{"source":{"id":"958c0fa4…","name":"销售团队图谱","kind":"team","team_id":"sales","workspace":"gsrc_…"}}`；kind ∈ private/public/team（team 仅 admin、必须带 team_id、按 team_id 幂等——实测重复创建返回同 id）；非 admin 建 team 源 403 实测 |
| POST /graph/documents/upload（multipart: source_id + file） | `http/routes/documents.py:40` | 201 `{"document":{"id":"60eee631…","file_type":"markdown","status":"processing","content_hash":"…"}}` → 轮询至 `ready`（实测 9s，LightRAG 后台 ingest） |
| GET /graph/documents | `documents.py:56` | 200 列表 |
| GET /graph/documents/:id | `documents.py:68` | 200 status processing/ready/failed |
| DELETE /graph/documents/:id?purge=true | `documents.py:77` | purge 清实体/关系 |
| POST /graph/search | `http/routes/search.py:93`（QueryRequest：query/limit(1-30)/source_id/mode(auto\|local\|global\|hybrid\|naive\|mix)/chunk_top_k(1-200)/max_total_tokens/enable_rerank/conversation_history） | 200 `{"results":[{"source_id":"…","source_kind":"private","workspace":"…","mode":"mix","entities":[{"entity_name":"…","description":"…","source_id":"…-chunk-000","file_path":"s0_probe_graph.md"}]}]}` |

## 4. 全域问答（agent-gateway，两链路 QA 入口）

| 接口 | 源码 | 实跑输出（真实） |
|---|---|---|
| POST /agent/conversations `{active_module:"traditional-rag"\|"graph-rag"\|"global", metadata?}` | `apps/agent-gateway/src/http/server.ts:106` | 201 `{"conversation":{"id":"66e07e80…","active_module":"traditional-rag","thread_id":"66e07e80…","status":"active"}}` |
| GET /agent/conversations | `server.ts:122` | 200 列表 |
| GET /agent/conversations/:id（?message_limit&run_limit） | `server.ts:133` | 200 messages（langgraph_checkpoint）/ runs |
| POST /agent/conversations/:id/stream `{message}` | `server.ts:176` | SSE 事件序列实测：`run_started → message_delta×(N) → [tool_call_started/finished] → message_completed → run_completed`；鉴权 requireAuth（server.ts:36-52，与统一 API 同一 Bearer token） |
| GET /agent/conversations/:id/runs/:runId | `server.ts:270` | 200 `{events, run, tool_calls}`——**注意：citations/context_trace/token_usage/model 不在本接口**，在 `GET /agent/conversations/:id?run_limit=N` 的 `runs[]` 对象里（S2 实测修正）。tool_calls 含完整工具输入输出，供取证合并 |
| DELETE /agent/conversations/:id | `server.ts:259` | 幂等删除 |
| Web 代理 /api/agent/* | `apps/web/app/api/agent/[...path]/route.ts:17-21` | 全方法转发 gateway（同 token 同路径）→ 评测器直连 3002 与 web 前端等价 |

QA 链路切换：`active_module` 决定 agent 工具面（`apps/agent-gateway/src/agent/mcp.ts`：traditional-rag → traditional_search/query_table/get_document/list_sources/get_job；graph-rag → graph_search/list_sources/get_document）；每例新会话 = 新建 conversation（硬约束：每例重置会话）。

## 5. 参数与模型（固定参数落地路径）

| 项 | 源码 | 实跑值 |
|---|---|---|
| 回答模型 | web `GET /api/platform/admin/settings`（`apps/web/app/api/platform/[...path]/route.ts:638`） | **deepseek-v4-flash**（openai-compatible, base_url api.deepseek.com） |
| temperature | `apps/agent-gateway/src/agent/config.ts:31-54` 读 `AGENT_TEMPERATURE`；admin-settings 显示 `env.AGENT_TEMPERATURE ?? "0"` | 默认 **0**（S1 复跑时用 settings 接口确认后记入 freeze） |
| traditional 全局检索默认 | GET/PUT `/admin/search-defaults`（`apps/api/src/routes/admin.ts:72/84`） | `{limit:null, min_score:null}`（=模块默认；S1 固定值经 PUT 设定并记录） |
| graph 检索旋钮 | `POST /graph/search` 入参 mode/chunk_top_k/max_total_tokens/enable_rerank（search.py:20-36）；平台 per-engine 配置入口 `POST /api/platform/admin/engine-retrieval-config`（route.ts:685，GET 实测 404） | MCP `graph_search` 不暴露旋钮（graph docs/API.md:499），agent 路径走模块默认——S1 用 per-engine 配置固定并记录 |
| EVAL_NOW | 评测器冻结 | 2026-12-14T00:00:00+08:00 |

## 6. 关键发现（能力边界，影响 S1 路由）

1. **graph-rag 已支持 team 档（S0.5，2026-12-14 立项完成）**：source 三档 private/team/public，权限过滤经 `can_read_source`（`graph_rag/core/sources.py`）+ `x-ff-team-ids`（HTTP）/`FF_TEAM_IDS`（MCP）注入；实测：sales 团队源对 sales 成员可见可检索、对 product 成员不可见不命中；admin 按 team_id 幂等建源。**遗留**：平台文件库 /files 的 graph 引擎路径仍拒绝 team 档（`packages/platform/src/files.ts:508-510` 未改，S0.5 范围外）→ 评测入库走统一 API 直连模块路径（`POST /graph/sources` + `POST /graph/documents/upload`），不上 /files 的 graph 分支。
2. **单文件单引擎**：/files 记录的 pipelineEngine 单列，一份文件进两条链路 = 上传两次（files.ts:577-627）。
3. **/traditional/internal/* 不暴露**：统一 API 客户端路径下 404；平台在 review approve 时自动调用（files.ts:263-272），无需手工建 team source。
4. **编码坑**：Git Bash `curl -d` 发中文会乱码（agent 实测收到 "���"）；评测器用 Python stdlib（UTF-8 body）或 `--data-binary @file`。
5. **存量脏数据**：/files 有 1 份用户存量文件 + S0/S0.5 探针产物（s0_probe 文件记录、graph 探针 doc、team_probe doc、3 个 team 源、探针会话）。S1 第一步清理（`scripts/eval-clear-files.ts` + `eval-clear-module-data.ts`，均需 admin token）会全清，执行前确认。
6. 清理脚本走 `DELETE /files/:id` purge 链路（files.ts:650-679），模块直删走 `DELETE /:module/documents/:id?purge=true`；graph team 源删除走 `DELETE /graph/sources/:id`（admin）。
7. **文件名编码（S1 实测）**：multipart `filename*`（RFC 5987）被两模块忽略（Hono/undici 与 python-multipart 均取 `filename=` 参数）；`filename=` 裸 UTF-8 中文名两模块均正确落库。评测器上传一律用裸 UTF-8 `filename=`，勿用 filename* 或 ascii 兜底名。
8. **graph xlsx 入库 bug 已修（2026-12-14）**：曾按 latin-1 暂存字节入 TEXT 列，zip 内 NUL 字节 → PG `DataError: text fields cannot contain NUL` → 上传 500/502（任何真实 xlsx 必炸）。已改 base64（`content_encoding=base64`，ingest 还原）。同时结构化表格解析支持：前导元数据块（文档编号/版本/密级等 ≤2 列 key-value 行）剥离为 preamble chunk（锚定 doc_id/版本证据）；xlsx 遍历全部 sheet，纯元数据 sheet（说明页）跳过，数据 sheet 全量入图（多表工作簿不丢后置 sheet）；无名称类实体列的纯属性/数值表兜底以第一列为实体列（类型「记录」）。
9. **traditional csv 入库 bug 已修（2026-12-14）**：Py3.13 `csv.Sniffer` 对带元数据头的 CSV 返回非法分隔符 → `csv.reader` 抛 `ValueError: bad delimiter value`（注意是 ValueError 不是 csv.Error）→ 任务失败。修复：sniff/读取双兜底 excel 方言 + 元数据块剥离为 2 列「文档信息」表（doc_id/版本可被表格查询检索）；xlsx 每 sheet 同样剥离，说明 sheet 不产出数据表。

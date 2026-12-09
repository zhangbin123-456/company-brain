# 企业知识中台 · 求职版

**一句话定位**：一套可演示、可面试的入门级 RAG 全栈项目——三档权限文件上传、管理员审核流、多轮问答与双 RAG 检索链路（传统混合检索 + 知识图谱），带 10 分钟演示剧本与端到端验证脚本。

> 本仓库由 6 万行教学版企业知识中台改造而来：删除教学链路（nano-brain）与课堂数据，收敛为「上传 → 审核 → 权限隔离检索 → 双链路问答」一条完整闭环，服务从 10+ 精简为 7 个。

## 核心能力

| 能力 | 说明 | 面试追问 |
|---|---|---|
| 三档权限文件上传 | 文件可选仅自己 / 团队 / 全公司可见；团队归属上传时定格 | 权限过滤写在哪一层？ |
| 管理员审核流 | 上传即待审，通过才可检索；驳回必填原因，可重传 | 状态机为什么放模块内？ |
| 双 RAG 链路 | 传统混合检索（全文 + 向量 + 表格）与知识图谱链路可切换对比 | 两种证据形态的差异？ |
| 多轮对话问答 | 连续追问保留上下文，答案附 chunk 原文引用与图谱路径 | 会话记忆与证据怎么组织？ |

实现讲解见下文 [四能力实现讲解](#四能力实现讲解面试追问)，演示剧本见 [docs/DEMO.md](docs/DEMO.md)。

## 技术栈

| 层 | 技术 |
|---|---|
| 前端 | Next.js（App Router）+ React + TypeScript |
| 平台层 | Bun + Hono（apps/api）、LangGraph TS（agent-gateway）、pg |
| 检索模块 | Python 3.11 + FastAPI + pgvector（traditional-rag）；LightRAG + Neo4j（graph-rag） |
| 数据 | PostgreSQL 单实例 5 库隔离 + Neo4j 图数据库 |
| 测试 | pytest（Python 模块）、bun test（TS 包）、端到端冒烟脚本 |
| 部署 | Docker Compose（7 服务 + 一次性迁移服务） |

模型供应商不写死：embedding / LLM / rerank 全部走 `EMBEDDING_*` / `AGENT_*` / `RERANK_*` 环境变量的 OpenAI-compatible 接口。

## 架构

```mermaid
flowchart LR
    U[浏览器] --> W[web Next.js :3000]
    W -->|HTTP /api| A[api Hono :3001]
    A --> ID[(platform_identity_db)]
    A --> PL[(platform_core_db)]
    A -->|内部 headers 转发| T[traditional-rag FastAPI :8101]
    A -->|内部 headers 转发| G[graph-rag FastAPI :8102]
    W -->|SSE 对话| AG[agent-gateway LangGraph TS :3002]
    AG -->|MCP tools| T
    AG -->|MCP tools| G
    T --> TR[(traditional_rag_db pgvector)]
    G --> GR[(graph_rag_db)]
    G --> N[(Neo4j)]
    AG --> CK[(agent_gateway_db + checkpoint)]
```

- 平台层只做认证、`UserContext` 注入与转发，不直接操作模块数据库；审核状态机与权限过滤在模块内闭环（模块自治）。
- 新上传只进 traditional-rag，图谱数据由 seed 预置（演示固定内容）。
- 详细设计见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 快速开始

要求：Docker Desktop（Compose v2）、本机 Bun ≥ 1.2（仅灌数据一步需要）。

```sh
# 1) 配置环境变量（替换所有 CHANGE_ME_* 值）
cp deploy/compose/.env.example deploy/compose/.env

# 2) 构建并启动（7 服务 + 迁移，自动等待 web 健康）
FF_COMPOSE_ENV_FILE=deploy/compose/.env deploy/compose/start.sh

# 3) 灌入演示数据（幂等，可重复执行；把脚本拷进 api 容器后执行，免宿主机挂载路径差异）
docker compose --project-name ff-companybrain-portfolio \
  --env-file deploy/compose/.env -f deploy/compose/compose.portfolio.yml \
  cp scripts/seed-demo-data.ts api:/app/apps/api/seed-demo-data.ts
docker compose --project-name ff-companybrain-portfolio \
  --env-file deploy/compose/.env -f deploy/compose/compose.portfolio.yml \
  exec -T api bun apps/api/seed-demo-data.ts --env-file /dev/stdin < deploy/compose/.env
```

打开 `http://localhost:3000`。

必填变量（`.env.example` 内注释齐全）：`POSTGRES_BOOTSTRAP_PASSWORD`、`POSTGRES_MIGRATOR_PASSWORD`、5 个最小权限应用库密码（`*_APP_PASSWORD`）、`ADMIN_PASSWORD`、`NEO4J_PASSWORD`、`RAG_INTERNAL_TOKEN`（≥32 位随机串）、`EMBEDDING_BASE_URL/API_KEY`、`AGENT_BASE_URL/API_KEY/MODEL`。`MINERU_API_KEY` 选填（不填则跳过 PDF 解析能力）。

### 登录账号

| 账号 | 密码 | 角色 |
|---|---|---|
| `ADMIN_USERNAME`（默认 admin） | 你的 `ADMIN_PASSWORD` | 管理员 |
| `demo_zhang` | `demo123456` | 销售团队 |
| `demo_li` | `demo123456` | 产品团队 |
| `demo_wang` | `demo123456` | 默认团队（注册未选团队） |

演示账号密码可用 `--password` 参数或 `DEMO_PASSWORD` 环境变量覆盖。

### 常用命令

```sh
# 服务状态 / 日志 / 停止 / 彻底重置
FF_COMPOSE_ENV_FILE=deploy/compose/.env deploy/compose/status.sh
docker compose -p ff-companybrain-portfolio --env-file deploy/compose/.env \
  -f deploy/compose/compose.portfolio.yml logs --tail 100
docker compose -p ff-companybrain-portfolio --env-file deploy/compose/.env \
  -f deploy/compose/compose.portfolio.yml down
FF_COMPOSE_ENV_FILE=deploy/compose/.env deploy/compose/reset.sh --yes

# 端到端冒烟（起栈后执行）
bun run scripts/smoke-portfolio.ts
```

## 四能力实现讲解（面试追问）

### 1. 三档权限上传与审核状态机

- 上传时平台层 `portfolio_files` 表登记一行（真值），同时把文件转发到 traditional-rag 的用户 private source 并挂起解析；解析完成后文档进入 `awaiting_review`——**该状态对所有人（含上传者本人）都不可检索**，检索 SQL 三路召回与结构化表格路径都带 `status = 'ready'` 条件。
- 管理员审核走 `review_document`：**只允许从 `awaiting_review` 流转**；通过时按文件记录的 visibility 计算归位目标（private → 原 source；team → 上传时定格 `team_id` 的 team source；company → public source）并把状态置 `ready`；驳回置 `rejected` 并记录原因。
- **追问点**：为什么真值放平台表、状态机放模块内？——模块自治（spec 5.1/5.2），平台只转发动作，模块内 `documents/search` 闭环保证任何入口都不漏过滤。驳回后重传同内容文件？——`content_hash` 去重只查非 `rejected` 记录，重传走新建路径，驳回文档不可被复活。

### 2. 团队权限与换团队

- identity 侧用户单团队，`updateUserTeam` 替换语义（事务内 DELETE 旧 membership + INSERT 新）。gateway 把 `teamIds` 通过 `x-ff-team-ids` header 透传模块；模块 `build_scope_filters` 生成四类组合：admin 全见 / public 全见 / private 仅 owner / team 仅 `team_id ∈ 用户团队`。
- 团队文件归属 `team_id` 且**上传时定格**：用户换团队后立即失去原团队文件访问（检索与列表双向过滤），private 文件始终跟随本人；待审核文件按上传时的 `team_id` 归位，不随审核时用户的当前团队漂移。
- **追问点**：过滤为什么在 SQL 而不是前端？——权限不能靠隐藏入口；`build_scope_filters` 是模块 core 的公共函数，三路召回与结构化检索共用同一过滤。

### 3. 双 RAG 链路

- **traditional-rag**：PostgreSQL + pgvector + pg_trgm，全文/向量混合检索（RRF），csv/xlsx 走结构化表格路径（`tables`/`table_rows` + 受控 SQL 查询）。
- **graph-rag**：LightRAG + Neo4j，文档异步抽取实体/关系，检索返回多跳路径与社区摘要作为证据。
- agent-gateway（LangGraph TS）通过 MCP 工具按 `active_module` 路由到对应链路；模块 HTTP API 与 MCP Server 复用同一套 core 业务逻辑。
- **追问点**：两种证据形态差异（chunk 原文引用 vs 实体关系路径）；为什么用 MCP（Agent 与检索解耦、按用户会话起进程注入权限上下文）。

### 4. 多轮对话与来源

- 会话由 agent-gateway 管理（LangGraph checkpoint 记忆历史），SSE 流式返回；每轮答案携带引用（chunk 证据 / 图谱路径），前端来源面板逐条可打开核对。

## 项目结构

```text
apps/web/                Next.js 前端（登录 / 对话 / 文件库 / 审核 / 用户 / 设置）
apps/api/                Hono 统一 API（认证 / 文件 / 审核 / 团队 / 模块转发）
apps/agent-gateway/      LangGraph TS Agent（会话 / SSE / MCP 工具路由）
packages/identity/       用户 / 团队 / 会话（PostgreSQL）
packages/gateway/        模块注册与内部 header 透传
packages/platform/       文件库领域（上传登记 / 列表过滤 / 审核转发）+ 迁移
packages/contracts/      平台与模块共享薄契约
modules/traditional-rag/ 文档解析 / chunk / embedding / 混合检索 / 审核状态机
modules/graph-rag/       LightRAG 图谱构建与检索（PostgreSQL + Neo4j）
deploy/compose/          Docker Compose 编排与启停脚本
scripts/                 seed / 迁移 / 冒烟脚本
docs/                    架构、演示剧本、模块 API
```

## 文档

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 服务拓扑、数据模型、核心流程与设计决策
- [docs/DEMO.md](docs/DEMO.md) — 10 分钟演示剧本 + Cloudflare Tunnel 公网演示说明
- [PRD.md](PRD.md) — 产品范围（压缩版）
- [docs/API.md](docs/API.md) — Traditional RAG 模块 HTTP / MCP 接口

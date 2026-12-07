# 企业知识中台「求职版」改造设计

日期：2026-12-06
状态：待批准（已通过 builder check，含 reviewer 问题后的修订）

## 1. Intent（为什么做）

现有 `company-brain` 是教学交付版（约 6.2 万行代码），结构为教学演示设计：7+ Docker 服务、6 个 PostgreSQL 库 + Neo4j、课堂数据快照导入、三 RAG 链路 + 双语言微服务。目标是将其改造为**入门级企业知识中台求职项目**，用于郑州 AI 应用开发 / 前端 AI / AI 全栈岗位求职，**一周内完成、能部署演示、更新到简历**。

核心场景（用户描述）：
- 用户端：上传文件 → 选择权限（仅自己 / 团队 / 全公司可见）→ 管理员审核 → 审核通过后可就该文件提问，也可在全局问答问其他问题
- 管理端：管理员审核用户上传的文件，通过 → 入库可检索；驳回 → 用户端可见

## 2. Goals / Non-goals / Anti-goals

**Goals**
1. 四个核心能力完整可演示：多轮对话、用户权限隔离（三档真实实现）、多格式上传、多链路 RAG 检索
2. 文件审核流：上传 → 待审核 → 通过（可检索）/ 驳回，待审与驳回文件在检索层不可见
3. 产品形态去场景化：知识库按文件组织（对话页 / 文件库页 / 审核页 / 设置页）
4. 一周内完成：GitHub 公开仓库 + 本地 Docker Compose 一键启动 + Cloudflare Tunnel 临时公网链接
5. README 重写为求职门面：架构图、四能力实现讲解、演示脚本、面试追问点

**Non-goals（一周内不做）**
- 不重写 TS 平台层为 FastAPI（列为后续演进方向，写进 README）
- 不迁移/不删平台数据模型（scenarios 表留在库中不使用）
- 不做评估、审计、监控、策略等教学版治理功能
- 不做公网正式部署（备案周期 1-2 周，超出约束）
- 新上传的文件不进 GraphRAG 链路（图谱演示用 seed 预置数据）

**Anti-goals（做成了就是失败）**
- 用前端 hack 假装审核或团队权限——面试讲不清
- 删减过程中破坏现有可运行链路（traditional-rag / graph-rag / agent 对话）
- 交付包残留教学痕迹（student-data 快照、verify 脚本、课堂账号密码）
- GitHub 仓库携带教学期旧历史（可能含课堂账号密码）

## 3. Constraints

- 时间：一周（7 天）
- 技术栈保留：Next.js + Bun/Hono + TS 平台层 + LangGraph TS + Python RAG 模块 + pgvector + Neo4j
- 模型：国内 OpenAI 兼容 API（embedding / LLM / rerank 均走 base_url 配置，代码不写死供应商）
- 模块自治原则沿用：审核状态与权限过滤由 traditional-rag 模块内部闭环，平台层转发动作
- 项目当前**不是 git 仓库**——第一步 git init 作安全网；**干净新仓库**，每日 commit，绝不引入旧历史

## 4. Approaches

### 方案 A：嫁接式改造（已选定）
- traditional-rag 模块内加 `awaiting_review`/`rejected` 状态与 team 权限维度；检索过滤加文档状态条件与团队条件
- packages/platform 新增轻量文件 API（上传 + visibility/team + 审核动作转发）+ teams 表与团队管理
- 前端删场景页面，新写精简页面集，复用现有组件（visibility radio、上传、auth）
- 收益：架构故事干净、后端改动集中、一周内可控

### 方案 B：前端重建 + 后端零改动（排除）
- 现有 API 围绕场景组织，去场景化只能前端自动建隐藏场景——hack，面试讲不清

### 其他已排除
- 重写 FastAPI（用户已确认保留 TS）
- 全新小项目（用户要求复用现有代码）
- 「团队档平台层过滤」「砍掉团队档只做两档」（用户已确认真做团队）

## 5. 设计细节（How，已确认部分）

### 5.1 审核状态机（traditional-rag）
现有：`uploaded → processing → ready`（documents 表 status，`core/documents.py`，5 处 `SET status='ready'` 写入点需改）
新增：processing 完成后进入 `awaiting_review`；管理员通过 → `ready`；驳回 → `rejected`（带原因）

```
上传 → 解析/分块/embedding（现有 pipeline 不动）→ awaiting_review
      管理员通过 → ready（可检索）
      管理员驳回 → rejected（不可检索，原因可见）
```

- 检索隔离：`search.py` 三条 recall（`run_lexical_recall`/`run_literal_recall`/`run_vector_recall`，已 JOIN `traditional_documents d`）各加 `AND d.status = 'ready'`
- 审核动作接口：traditional-rag HTTP API 新增 review 端点（仅管理员可用，沿用 RAG_INTERNAL_TOKEN 模式）
- graph-rag 现有实体审核机制（`extraction_review.py`，pending 不入图）保留，默认关闭，作为加分项在文档中说明

### 5.2 团队权限（复用 identity 现有模型，约 1 天）
现状（调研核实）：identity 库已有 `organizations` / `teams` / `user_team_memberships` 三表（`packages/identity/src/migrations.ts:21-75`），预置 default-team/sales/product 三个可注册团队，注册已支持选团队（`apps/api/src/routes/auth.ts:47`）。**用户单团队**（每用户一行 membership）。
缺口与新增：
- **变更团队接口**：identity 新增 `updateUserTeam`（替换语义：先删后插 membership）；仅管理员操作，入口在 admin 用户管理页；用户设置页只展示当前团队
- **契约透传团队**：gateway 转发增加 `x-ff-team-ids` header（`packages/gateway/src/index.ts:105-108`）；traditional-rag `UserContext` 加 `team_ids` 字段（`http/auth.py:32-48`、`core/types.py:5-8`）
- traditional-rag：`traditional_sources.visibility` 加 `'team'` 值 + `team_id` 列（建团队时由平台层调模块创建对应 team source；现有 3 个预置团队 seed 时创建）
- 检索过滤（`build_scope_filters`，search.py:47）扩展为文档级：admin 全见；public 全见；private 仅 owner；team 仅 `team_id = 用户当前团队`（按当前 membership 实时计算，换团队即时生效）
- 上传归位：待审文件解析后留在用户 private source 且 status=awaiting_review（检索不可见）；**审核通过时执行归位**——按 visibility 把 document 移入目标 source（private 保持 / team → 上传时记录的 team source / company → public source）并将 status 置 ready
- **文件归属语义（换团队场景）**：private 文件跟随本人；team 文件归属 team_id（上传时定格），用户换团队后自动失去原团队文件访问权；company 文件无影响；待审核文件按上传时记录的 team_id 归位，不随上传者换团队漂移

### 5.3 文件元数据真值
- 真值在平台库 `files` 表（新增列：visibility / team_id / review_status / reject_reason）
- traditional-rag 模块内 documents.status 自治同步（平台发起审核动作 → 转发模块接口）
- graph-rag 不参与新上传流程（5.5），无状态分叉

### 5.4 平台层文件 API（packages/platform + apps/api 新增）
- `POST /files`：multipart 上传 + `visibility`（private/team/company；team 档自动取用户当前团队）→ 转发 traditional-rag sources
- `GET /files`：文件列表（按用户权限过滤 + 审核状态）
- `POST /files/:id/review`：管理员通过/驳回（原因），转发模块接口
- 问答：现有全域问答保留；「单文件提问」= 检索时按 source_id 过滤（模块 MCP 工具已支持 source_id 参数，有现成通道）
- scenarios 数据模型与 API 保留在代码中但不暴露于前端（降低风险，不删数据层）

### 5.5 GraphRAG 链路范围（已确认：新上传不进图谱）
- 新上传只进 traditional-rag；graph-rag 演示用 seed 预置图谱数据（实体/关系已入图，直接可检索）
- graph-rag 现有实体审核机制保留作加分项展示

### 5.6 前端页面集（去场景化）
保留：`login`、`/`（工作台入口卡）、`/ask`（对话页）、`/settings`（账号/团队）
新增：`/library`（文件库：上传 + visibility 三选一 + 审核状态列表 + 单文件提问入口）、`/admin/review`（审核队列：通过/驳回+原因）
简化：`/admin/users`（用户管理：含**变更团队**操作）
改造：`/ask` 由 CompanyChatPage 改造——流式输出、来源面板、链路切换（traditional/graph）
删除：`app/scenarios/**`（8 页）、`app/templates/**`（2 页）、`app/create`、`app/tasks`、`app/outputs`、`app/my-scenarios`、admin 的 audit/diagnostics/evaluations/monitoring/pipelines/strategies/templates/graph 维护等
组件复用：`components/app/platform.tsx:340` visibilityOptions radio 组、上传组件、auth 流程
换肤：design-system/companybrain 统一视觉
会话：现有 owner 隔离已实现（`global-qa-arch.ts:67` preflight），无需改造；场景会话表弃用，global_chat_sessions 为唯一会话表

### 5.7 删减清单
- `modules/nano-brain` 全删 + 引用清理：web `admin/knowledge-bases/gbrain`、api nano 路由、agent-gateway nano 工具、compose nano 服务、`NANO_*` env、nano_brain_db
- deploy：student-data 快照机制、`compose.m1-6-isolated.yml`、verify-* 脚本、restore-student-data.sh
- 前端场景/模板页面及对应组件
- 文档：README / docs/ARCHITECTURE.md 重写，PRD.md 压缩，删除教学验收文档

### 5.8 部署与交付
- compose 服务：web / api / agent-gateway / traditional-rag / graph-rag / postgres / neo4j / migrate
- `start.sh` 简化（build + up + 健康检查）；`.env.example` 精简（去 NANO_*，保留 EMBEDDING_*/AGENT_*/RERANK_* 等）
- Cloudflare Tunnel / ngrok 临时公网链接说明写入 README
- **git：干净新仓库 + 每日 commit，不引入教学旧历史**（anti-goal）
- seed 数据：新 seed 脚本建 1 admin + 3-4 demo 账号 + 2 团队 + 覆盖三档权限的文件样例 + 预置图谱数据（专为演示权限隔离与图谱问答设计）；丢弃 student01-15 与 student-data 机制

## 6. 留给 Builder 的决策（My calls）

- 审核时管理员可见信息：文件名、上传者、权限范围、文件预览/摘要、解析状态
- 驳回原因：管理员填写，用户端文件列表展示
- 待审文件对上传者本人也不可检索（审核前统一不可检索，规则最简单）
- 文件删除：上传者可删除自己文件，管理员可删除任意文件（复用现有 source 删除能力）
- 团队 source 创建时机：seed 时为预置团队创建；admin 建新团队时由平台层同步创建
- 单团队约束：用户只属于一个团队；变更团队为「替换」语义（先删后插），仅管理员操作，用户设置页只读展示
- 团队文件归属：team 文件归属 team_id（上传时定格），换团队后自动失去原团队文件访问；待审核文件按上传时 team_id 归位
- seed 账号命名与演示数据内容（与 student 机制完全解耦）

## 7. 一周排期

| 天 | 任务 |
|---|---|
| D1 | git init + 删 nano-brain + 引用清理 + compose 跑通 |
| D2 | 审核状态机 + 团队权限（teams 表 + team 过滤 + 归位逻辑） |
| D3 | 平台文件 API + 审核端点 + 团队管理 API |
| D4-5 | 前端页面改造（对话/文件库/审核/团队）+ 删页面 + 换肤 |
| D6 | seed 数据 + README/文档重写 + 端到端验证 + 录屏 + Tunnel 说明 |
| D7 | 缓冲 + 简历条目 |

## 8. 验证标准

1. `start.sh` 一键起，全部服务 healthy
2. 冒烟：上传 md/txt/pdf/docx/csv → 待审核状态 → 管理员通过 → 检索命中；驳回 → 检索不命中
3. 多轮对话 3 轮追问记忆正确；来源面板展示 chunk 与图谱路径
4. 权限隔离三档：用户 A 看不到用户 B 的 private 文件与私有会话；team 文档仅团队成员可见；company 文档全员可见；管理员全见；用户换团队后即时失去原团队文件访问、保留 private 文件
5. Next.js build 通过；README 快速开始从零走通

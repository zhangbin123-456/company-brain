# 企业知识中台「求职版」改造 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 6.2 万行教学版企业知识中台改造成一周内可完成、可演示、可写进简历的入门级求职项目（核心：三档权限文件上传 + 管理员审核 + 多轮问答 + 双 RAG 链路）。

**Architecture:** 嫁接式改造——保留 TS 平台层（apps/api、agent-gateway、packages）与两条 Python RAG 链路，删除 nano-brain，审核状态机与团队权限落在 traditional-rag 模块内闭环，平台层新增轻量文件 API 转发动作，前端去场景化重建 4 个核心页面。

**Tech Stack:** Next.js + Bun/Hono（平台层）+ LangGraph TS（agent）+ Python FastAPI（RAG 模块）+ pgvector + Neo4j + Docker Compose；测试：pytest（Python，新增）+ bun test（TS，新增）+ 端到端冒烟脚本。

**Spec:** `docs/superpowers/specs/2026-12-06-knowledge-platform-portfolio-design.md`（计划从 spec 出发，执行时两份一起读）

## Global Constraints

- 一周内完成；每任务结束必须可运行、可提交（frequent commits）
- 模块自治：审核状态与权限过滤由 traditional-rag 模块内部闭环，平台层只转发动作（spec 5.1/5.2）
- 新上传只进 traditional-rag，不进 graph-rag（spec 5.5）
- 用户单团队；上传 visibility 仅三档 private/team/company；team 档自动取用户当前团队（spec 5.4）
- 团队文件归属 team_id（上传时定格）；换团队后自动失去原团队文件访问（spec 5.2）
- git 干净新仓库：首次 commit 前必须删除 student-data 等教学敏感物，之后每日 commit，绝不引入旧历史（spec 2/5.8）
- 不迁移不删平台数据模型；scenarios 表留在库中不使用（spec 2）
- 模型供应商不写死：embedding/LLM/rerank 全部走 env base_url（spec 3）
- 密钥（EMBEDDING_API_KEY/AGENT_API_KEY 等）只进本地 `.env`，不进 git（spec 3）

## Review Focus

以下 5 类输入/失败模式是 spec 暗示但最容易被漏掉的，各有测试挂到对应任务：

1. **待审文件对上传者本人也不可检索**——status 过滤必须覆盖 owner 自己的检索路径，不能只拦别人（Task 3）
2. **驳回后重新上传相同内容文件**——documents.py 有 content_hash 去重逻辑，与新状态机交互需验证不产生死锁/误判（Task 3）
3. **换团队瞬间的待审核文件归位**——归位按上传时记录的 team_id，不按审核时用户的当前团队（Task 6）
4. **csv/xlsx 走结构化检索路径**（tables，非 chunks）——状态过滤必须覆盖结构化检索，不能只拦 chunks 三路 recall（Task 3）
5. **未加入任何团队的用户上传 team 可见文件**——注册选团队为选填（spec 5.2 现状），此输入必须报友好错误而非静默归错（Task 6）

---

### Task 1: git 安全网 + 去敏基线

**Files:**
- Create: `.gitignore` 审查补充（已有大部分规则：`.env`/`.platform-data`/`.traditional-rag-storage` 等已覆盖）
- Delete: `deploy/compose/student-data/`、`deploy/compose/restore-student-data.sh`、`deploy/compose/student-start.sh`、`deploy/compose/compose.student.yml`（学生交付机制整体移除，`up.sh`/`status.sh`/`reset.sh` 改为直接读 `compose.build.yml`，或留到 Task 8 再统一改——本任务只删含课堂账号密码的文件）
- Delete: `deploy/compose/compose.m1-6-isolated.yml`、`deploy/compose/verify-*`（教学验收机制）

**Interfaces:**
- Produces: 一个已初始化的 git 仓库，首次 commit 为「去敏后的教学版基线」；后续任务每步 commit 都基于此

- [ ] **Step 1: git init + 初始配置**

Run: `git init && git config user.name/email`（询问用户 GitHub 身份后配置）

- [ ] **Step 2: 审查 .gitignore 覆盖敏感物**

Run: `git status --short` 检查不应出现 `apps/web/.platform-data/`、`modules/traditional-rag/.traditional-rag-storage/`、`.env`；未覆盖则补规则

- [ ] **Step 3: 删除含课堂账号密码的教学交付物**

Run: `rm -rf deploy/compose/student-data deploy/compose/restore-student-data.sh deploy/compose/student-start.sh deploy/compose/compose.student.yml deploy/compose/compose.m1-6-isolated.yml deploy/compose/verify-*`
Expected: README.md 中 `student123456` 等明文仍存在（README 在 Task 9 重写），但除 README/docs 外无 student 密码残留：`grep -rn "student123456" --include="*.yml" --include="*.sh" --include="*.ts" --include="*.py" deploy/ packages/ apps/ modules/` 无输出

- [ ] **Step 4: 首次 commit（基线）**

```bash
git add -A && git commit -m "chore: 教学版基线（去敏）"
```

- [ ] **Step 5: 验证**

Run: `git log --oneline` 显示 1 个 commit；`git status` 干净

---

### Task 2: 删除 nano-brain 模块及全部引用

**Files:**
- Delete: `modules/nano-brain/`（整体）
- Modify: `package.json`（workspaces 移除 `modules/*` 中的 nano；若 workspaces 是 glob 则无需改，确认即可）
- Modify: `apps/api/src/app.ts`（移除 nanoRouter 挂载）、Delete: `apps/api/src/routes/nano.ts`、`apps/api/src/routes/pages.ts`（先 grep 确认 pages 属 nano）
- Modify: `apps/agent-gateway/src/agent/mcpRegistry.ts`、`src/agent/config.ts`、`src/agent/global-knowledge-tool.ts`（nano 工具与 MCP 注册）
- Modify: `packages/platform/src/module-adapters.ts`、`packages/platform/src/ports/module-client.ts`（nano 分支）
- Delete: `apps/web/app/admin/knowledge-bases/gbrain/page.tsx`（naive/graph 页面留到 Task 7 统一处理）
- Modify: `deploy/compose/compose.build.yml`（nano 服务定义）、`.env.example`（NANO_* 变量）、`deploy/database/`（nano_brain_db 初始化）、`docs/`（Task 9 统一重写，本任务不动）

**Interfaces:**
- Consumes: Task 1 的 git 基线
- Produces: 全仓无 nano-brain 代码引用（文档除外）；`ModuleId` 联合类型缩为 `'traditional-rag' | 'graph-rag'`（`packages/contracts/src/index.ts`）

- [ ] **Step 1: 全仓 grep 画引用地图**

Run: `grep -rln "nano" --include="*.ts" --include="*.tsx" --include="*.yml" --include="*.json" --include="*.py" --include="*.sh" apps packages deploy scripts | grep -v node_modules | grep -v ".platform-data"`
Expected: 输出即删除/修改清单，逐项处理；`modules/nano-brain` 自身与 `docs/`、`README.md` 除外

- [ ] **Step 2: 删除模块目录与工作区声明**

Run: `rm -rf modules/nano-brain`

- [ ] **Step 3: 清理 apps/api**

`app.ts` 移除 `nanoRouter`；删除 `routes/nano.ts`、`routes/pages.ts`（确认 pages 无 traditional/graph 引用后删）

- [ ] **Step 4: 清理 agent-gateway 与 packages**

mcpRegistry 移除 nano MCP 注册与工具；config 移除 NANO_BRAIN_HTTP_URL 读取；`contracts/src/index.ts` 的 `ModuleId` 去掉 `'nano-brain'`

- [ ] **Step 5: 验证编译**

Run: `cd apps/api && bunx tsc --noEmit && cd ../agent-gateway && bunx tsc --noEmit && cd ../../packages/platform && bunx tsc --noEmit`
Expected: 全部 0 error；若 web 有引用报错（gbrain 页），执行 Step 6 后再跑一次

- [ ] **Step 6: 删除 web gbrain 页面**

Run: `rm -rf apps/web/app/admin/knowledge-bases/gbrain`

- [ ] **Step 7: 残留检查 + commit**

Run: `grep -rn "nano" --include="*.ts" --include="*.tsx" --include="*.yml" apps packages deploy scripts | grep -viE "nanoid|nano-second" | head`
Expected: 仅文档/compose 中的 nano_brain_db 初始化残留（Task 8 清理）或 0 输出
Commit: `git add -A && git commit -m "refactor: 删除 nano-brain 模块及引用"`

---

### Task 3: traditional-rag 审核状态机（Python）

**Files:**
- Modify: `modules/traditional-rag/src/traditional_rag/core/types.py`（`DocumentStatus` 加 `'awaiting_review'`、`'rejected'`；document row 加 `review_note TEXT`）
- Modify: `modules/traditional-rag/src/traditional_rag/core/documents.py`（5 处 `SET status='ready'` 写入点改为 `awaiting_review`；新增 `review_document(user, document_id, action: 'approve' | 'reject', note: str | None, target_source_id: str | None) -> dict`；approve 时执行归位：UPDATE source_id + status='ready'，reject 时 status='rejected' + review_note）
- Modify: `modules/traditional-rag/src/traditional_rag/core/search.py`（三路 recall 各加 `AND d.status = 'ready'`；`structured_search` 路径同加——覆盖 Review Focus #4）
- Create: `modules/traditional-rag/src/traditional_rag/http/routes/review.py`（`POST /api/review/documents/{id}`，仅 is_admin，沿 `require_internal_user` 模式）
- Modify: `modules/traditional-rag/src/traditional_rag/http/main.py`（挂载 review 路由）
- Modify: `modules/traditional-rag/pyproject.toml`（dev deps 加 pytest）
- Create: `modules/traditional-rag/tests/test_review_state.py`、`tests/test_scope_filters.py`
- Modify: `modules/traditional-rag/src/traditional_rag/db/`（若表结构需要 review_note 列，加 migration）

**Interfaces:**
- Consumes: `UserContext(user_id, username, is_admin)`（已有，Task 4 加 team_ids）
- Produces: `review_document(user: UserContext, document_id: str, action: Literal['approve','reject'], note: str | None = None, target_source_id: str | None = None) -> dict`；approve 必传 target_source_id（由平台层按 visibility 算出后传入）；后续 Task 6 依赖此签名

- [ ] **Step 1: 写失败测试（状态过滤）**

`tests/test_review_state.py`：断言 `search_projection()` 构造出的三路 recall SQL 包含 `d.status = 'ready'` 条件；`review_document` 对非 admin 抛错、对未知 document 抛错、reject 必须带 note。用 mock connection（monkeypatch `get_connection`），不依赖真实 PG

- [ ] **Step 2: 跑测试确认失败**

Run: `uv run --project modules/traditional-rag pytest tests/ -v`
Expected: FAIL（review_document 未定义 / SQL 无状态条件）

- [ ] **Step 3: 实现状态机与过滤**

documents.py 状态写入点改 `awaiting_review`；`review_document` 实现（归位 UPDATE + 状态流转 + admin 校验）；search.py 三路 recall 与 structured 路径加 `d.status = 'ready'`

- [ ] **Step 4: 跑测试确认通过**

Run: `uv run --project modules/traditional-rag pytest tests/ -v`
Expected: PASS；同时确认传统检索路径未被破坏：`uv run --project modules/traditional-rag python -c "import traditional_rag.core.search"` 成功

- [ ] **Step 5: 验证 Review Focus #2（content_hash 重复上传路径）**

Run: `grep -n "content_hash" modules/traditional-rag/src/traditional_rag/core/documents.py` 阅读去重分支，确认「驳回后重传同内容文件」会新建 document 记录而非复活 rejected 记录；若有复活风险，在 review_document 中加 rejected 状态短路
Expected: 重复上传走新建路径，rejected 文档不可被复活

- [ ] **Step 6: commit**

```bash
git add modules/traditional-rag/ && git commit -m "feat: traditional-rag 审核状态机（awaiting_review/rejected + 检索过滤）"
```

---

### Task 4: traditional-rag 团队权限（Python）

**Files:**
- Modify: `modules/traditional-rag/src/traditional_rag/core/types.py`（`UserContext` 加 `team_ids: list[str] = []`；`Visibility` 若模块内已有 private/public 常量则加 `'team'`）
- Modify: `modules/traditional-rag/src/traditional_rag/http/auth.py`（解析 `x-ff-team-ids` header，逗号分隔）
- Modify: `modules/traditional-rag/src/traditional_rag/db/`（sources 表加 `team_id TEXT NULL`；visibility 约束放宽含 'team'）
- Modify: `modules/traditional-rag/src/traditional_rag/core/sources.py`（建 team source 接口：`create_team_source(team_id: str, team_name: str) -> dict`，visibility='team'）
- Modify: `modules/traditional-rag/src/traditional_rag/core/search.py`（`build_scope_filters` 扩展：admin 全见；public 全见；private 仅 owner；team 仅 `s.team_id = ANY(user.team_ids)`——文档级过滤用 `d.uploaded_by`/source 归属）
- Create: `modules/traditional-rag/tests/test_team_scope.py`

**Interfaces:**
- Consumes: Task 3 的 `UserContext`（加字段后兼容）；契约 header `x-ff-team-ids`（Task 5 从平台层发出）
- Produces: `create_team_source(team_id: str, team_name: str) -> dict`（Task 9 seed 依赖）；`build_scope_filters` 支持四类可见性组合

- [ ] **Step 1: 写失败测试（团队过滤 SQL）**

`tests/test_team_scope.py`：mock `get_connection`，断言 build_scope_filters 输出——(a) team 用户仅能构造出含 `team_id` 命中其团队的条件；(b) 非成员构造的条件不含该 team；(c) admin 无可见性条件；(d) private 仅 owner；public 全见

- [ ] **Step 2: 跑测试确认失败**

Run: `uv run --project modules/traditional-rag pytest tests/test_team_scope.py -v`
Expected: FAIL

- [ ] **Step 3: 实现 UserContext/契约/DB/过滤**

auth.py 解析 header；types.py 加字段；db migration 加 team_id 列；sources.py 加 create_team_source；search.py 过滤扩展

- [ ] **Step 4: 跑测试确认通过**

Run: `uv run --project modules/traditional-rag pytest tests/ -v`
Expected: 全部 PASS（含 Task 3 的测试回归）

- [ ] **Step 5: commit**

```bash
git add modules/traditional-rag/ && git commit -m "feat: traditional-rag 团队维度权限过滤"
```

---

### Task 5: TS 平台层团队能力（identity + gateway + api）

**Files:**
- Modify: `packages/identity/src/index.ts`（新增 `updateUserTeam(userId: string, teamId: string): Promise<IdentityUser>`——替换语义：事务内 DELETE membership + INSERT 新 membership；新增 `listTeams(): Promise<Team[]>`）
- Modify: `packages/identity/src/db.ts`（如需 pool 事务辅助）
- Modify: `packages/gateway/src/index.ts`（`x-ff-team-ids` header 转发，值 = `user.teamIds.join(',')`；约 105-108 行处）
- Modify: `apps/api/src/routes/auth.ts` 或新建 `apps/api/src/routes/admin.ts`（`PUT /api/admin/users/:userId/team`，仅管理员，body `{ teamId: string }`；`GET /api/teams` 公开列表）
- Create: `packages/identity/test/update-user-team.test.ts`（bun test）

**Interfaces:**
- Consumes: `IdentityUser.teamIds: string[]`（已有，index.ts:14）；`UserContext`（contracts，已有 teamIds 可选字段）
- Produces: `updateUserTeam(userId, teamId) -> IdentityUser`（Task 6/9 依赖）；`x-ff-team-ids` header（Task 4 的模块侧消费，Task 6 冒烟验证）

- [ ] **Step 1: 写失败测试（替换语义）**

`packages/identity/test/update-user-team.test.ts`：mock pool（复用 index.ts 现有依赖注入方式），断言——(a) 调用后旧 membership 被 DELETE 且新 membership 存在；(b) 目标团队不存在时抛 `IdentityError('team_not_found')`；(c) 返回的 IdentityUser.teamIds 只含新团队

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/identity && bun test`
Expected: FAIL

- [ ] **Step 3: 实现 updateUserTeam/listTeams + gateway 转发 + admin 路由**

按 Files 清单实现；admin 路由校验 is_admin（沿用 auth.ts 现有 requireUser 模式）

- [ ] **Step 4: 跑测试确认通过 + 编译**

Run: `cd packages/identity && bun test && cd ../../apps/api && bunx tsc --noEmit && cd ../agent-gateway && bunx tsc --noEmit`
Expected: PASS + 0 error

- [ ] **Step 5: commit**

```bash
git add packages/identity packages/gateway apps/api && git commit -m "feat: 团队变更接口（替换语义）+ 网关透传 team 上下文"
```

---

### Task 6: TS 平台层文件 API（上传 + 审核转发）

**Files:**
- Modify: `packages/platform/src/migrations.ts`（`files` 表加列：`visibility TEXT NOT NULL DEFAULT 'private'`、`team_id TEXT NULL`、`review_status TEXT NOT NULL DEFAULT 'awaiting_review'`、`reject_reason TEXT NULL`；写增量 migration，不动现有数据）
- Create: `packages/platform/src/files.ts`（领域函数）：
  - `uploadFile(user: UserContext, file: File|Blob, visibility: 'private'|'team'|'company') -> Promise<FileRecord>`——team 档取 `user.teamIds[0]` 为 team_id（单团队）；未加入团队时抛 `PlatformError('no_team', '加入团队后才能上传团队可见文件')`（Review Focus #5）；转发 traditional-rag sources 上传接口，文件记录 review_status='awaiting_review'
  - `listFiles(user: UserContext) -> Promise<FileRecord[]>`（按权限过滤：admin 全见 / owner / team / company）
  - `reviewFile(admin: UserContext, fileId: string, action: 'approve'|'reject', note?: string) -> Promise<FileRecord>`——算出目标 source（private→用户 private source；team→上传时 team_id 对应 team source，**按上传时记录的 team_id 而非审核时用户当前团队**，Review Focus #3；company→public source），调用模块 `review_document`（Task 3 签名）
- Modify: `apps/api/src/routes/`（新建 `files.ts`：`POST /api/files`（multipart）、`GET /api/files`、`POST /api/files/:id/review`）
- Modify: `apps/api/src/app.ts`（挂载 files 路由）

**Interfaces:**
- Consumes: Task 3 `review_document(user, document_id, action, note, target_source_id)`；Task 5 `updateUserTeam` 语义（team_id 上传时定格）；traditional-rag 的 sources 上传 HTTP 接口（沿 gateway 现有转发模式）
- Produces: `uploadFile/listFiles/reviewFile` 三函数签名（Task 7 前端、Task 9 seed、Task 10 冒烟依赖）

- [ ] **Step 1: 写失败测试（三档归位 + 边界）**

`packages/platform/test/files.test.ts`（bun test，mock 模块 HTTP client）：断言——(a) team 档上传记录 team_id=上传者当前团队；(b) 无团队用户上传 team 档抛 `no_team`；(c) reviewFile approve 时 target_source_id 按文件记录的 team_id 计算（模拟上传者已换团队）；(d) reject 时 review_status='rejected' 且 reject_reason 存 note

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/platform && bun test`
Expected: FAIL

- [ ] **Step 3: 实现 files.ts + 路由 + migration**

按 Files 清单实现；multipart 解析沿用 web 侧现有上传 relay 的模式（`apps/web/lib/server/global-qa-relay.ts` 有 FormData 处理先例）

- [ ] **Step 4: 跑测试确认通过 + 编译**

Run: `cd packages/platform && bun test && cd ../../apps/api && bunx tsc --noEmit`
Expected: PASS + 0 error

- [ ] **Step 5: commit**

```bash
git add packages/platform apps/api && git commit -m "feat: 平台文件 API（三档上传 + 审核转发）"
```

---

### Task 7: 前端去场景化重建 + 换肤

**Files:**
- Delete: `apps/web/app/app/scenarios/`（8 页）、`apps/web/app/app/templates/`（2 页）、`apps/web/app/app/create/`、`apps/web/app/app/tasks/`、`apps/web/app/app/outputs/`、`apps/web/app/app/my-scenarios/`、`apps/web/app/admin/audit/`、`apps/web/app/admin/diagnostics/`、`apps/web/app/admin/evaluations/`、`apps/web/app/admin/monitoring/`、`apps/web/app/admin/pipelines/`、`apps/web/app/admin/strategies/`、`apps/web/app/admin/templates/`、`apps/web/app/admin/knowledge-bases/`（整个目录，Task 2 已删 gbrain，本任务删 naive/graph/index）、`apps/web/app/admin/graph/`
- Modify: `apps/web/components/app/platform.tsx`（删除 TemplateLibraryPage/CreateScenarioPage/MyScenariosPage 等场景组件；改造 CompanyChatPage→AskPage：流式渲染 + 来源面板 + 链路切换 traditional/graph；新增 LibraryPage：上传 + visibilityOptions（:340 已存在，复用）+ 审核状态列 + 单文件提问入口）
- Modify: `apps/web/components/admin/admin-pages.tsx`（删除场景/模板/策略管理组件；新增 ReviewQueuePage（通过/驳回+原因）；UsersPage 加变更团队操作）
- Modify: `apps/web/app/app/library/page.tsx`（挂 LibraryPage）、`apps/web/app/ask/page.tsx`（挂 AskPage）、`apps/web/app/admin/review/page.tsx`（新建挂 ReviewQueuePage）
- Modify: `apps/web/app/page.tsx`、`apps/web/app/app/page.tsx`（工作台简化入口卡）
- Modify: `design-system/companybrain/`（换肤：统一配色/间距/圆角 token，全站生效）

**Interfaces:**
- Consumes: Task 6 的 `POST /api/files`、`GET /api/files`、`POST /api/files/:id/review`；现有登录/会话流程（不动）；agent-gateway SSE 对话接口（现有 relay 通道，契约不变）
- Produces: 4 个核心页面的可点击 UI；admin 审核队列

- [ ] **Step 1: 删除页面目录（保留 /ask、/library、/settings、admin/users、admin/review、admin 首页）**

Run: 按 Files 清单 rm；删除后 `cd apps/web && bunx tsc --noEmit` 收集类型错误清单作为 Step 2-4 的待办

- [ ] **Step 2: 改造对话页（AskPage）**

流式渲染（沿用现有 SSE relay 通道）、来源面板（chunk 引用 + 图谱路径）、链路切换（traditional/graph 切换 active_module，契约已有）

- [ ] **Step 3: 新建文件库页（LibraryPage）**

上传（FormData POST /api/files）+ visibility 三选一（复用 :340 visibilityOptions）+ 文件列表（名称/权限/审核状态：待审核/已通过/已驳回+原因）+ 单文件提问（跳转 /ask?file=id，检索按 source_id 过滤——模块 MCP 工具已支持）

- [ ] **Step 4: 新建管理审核页 + 用户管理改造**

ReviewQueuePage：待审列表（文件名/上传者/权限/预览）+ 通过/驳回（驳回必填原因）；UsersPage 加「变更团队」下拉（调 PUT /api/admin/users/:id/team）

- [ ] **Step 5: 换肤 + 工作台简化**

design-system token 更新；工作台首页改为 4 个入口卡（对话/文件库/审核(admin)/设置）

- [ ] **Step 6: 验证 build + 残留检查**

Run: `cd apps/web && bunx next build`
Expected: build 成功；`grep -rn "scenario\|Scenario" apps/web/app --include="*.tsx" | grep -v "test"` 仅剩后端契约字段引用或 0 输出

- [ ] **Step 7: commit**

```bash
git add apps/web design-system && git commit -m "feat: 前端去场景化重建（对话/文件库/审核）+ 换肤"
```

---

### Task 8: 部署简化

**Files:**
- Modify: `deploy/compose/compose.build.yml`（移除 nano 服务与 nano_brain_db 初始化；服务清单：web/api/agent-gateway/traditional-rag/graph-rag/postgres/neo4j/migrate）
- Modify: `deploy/compose/up.sh`、`status.sh`、`reset.sh`（去掉 student 模式分支，直接读 compose.build.yml；新增 `start.sh`：build + up + 健康检查等待）
- Modify: `.env.example`（删 NANO_*；保留 EMBEDDING_*/AGENT_*/RERANK_*/POSTGRES_*/NEO4J_*/ADMIN_USERNAME/PASSWORD；删 MINERU 必填项）
- Modify: `deploy/database/`（nano_brain_db 初始化移除）
- Modify: `scripts/init-db.ts`、`scripts/start-dev.sh`（nano 服务分支移除）

**Interfaces:**
- Consumes: Task 2 的 nano 删除结果
- Produces: `deploy/compose/start.sh`（Task 10 端到端验证依赖）

- [ ] **Step 1: compose 文件清理**

Run: `docker compose -f deploy/compose/compose.build.yml config` 逐步验证：删 nano 服务块后 config 仍合法

- [ ] **Step 2: 数据库初始化清理**

删 nano_brain_db 建库语句（`deploy/database/`、`scripts/init-db.ts`）

- [ ] **Step 3: .env.example 精简 + start.sh**

.env.example 按 Files 清单精简；写 `start.sh`（build + up -d + 等待 web healthy）

- [ ] **Step 4: 本地冒烟起停**

Run: `FF_COMPOSE_ENV_FILE=deploy/compose/.env deploy/compose/start.sh`（若本机 Docker 可用）
Expected: 全部服务 healthy，无 nano 服务；`docker compose down` 干净停止

- [ ] **Step 5: commit**

```bash
git add deploy/ scripts/ .env.example && git commit -m "refactor: 部署简化（7 服务 + start.sh）"
```

---

### Task 9: seed 数据 + 文档重写 + 演示脚本

**Files:**
- Create: `scripts/seed-demo-data.ts`（bun 脚本，幂等）：
  - 团队：复用 identity 预置 default-team/sales/product；为 sales/product 各建一个 team source（调 Task 4 的 `create_team_source`）
  - 账号：admin（.env ADMIN_USERNAME/PASSWORD 或脚本参数）+ `demo_zhang`（销售团队）+ `demo_li`（产品团队）+ `demo_wang`（无团队）
  - 文件：每账号若干 md/txt/pdf/csv，覆盖三档 visibility；其中 2 个保持 awaiting_review（演示审核流用）、其余直接 approve
  - 图谱：graph-rag 预置数据（沿现有课堂数据导入的通道，若删除 student-data 后通道消失，则写最小 graph seed：实体/关系若干 + 关联 source）
- Rewrite: `README.md`（求职门面：一句话定位/架构 mermaid/四能力实现讲解（对应面试追问）/快速开始 3 条命令/演示脚本/Cloudflare Tunnel 说明）
- Rewrite: `docs/ARCHITECTURE.md`；Compress: `PRD.md`；Delete: `docs/PRODUCT_ACCEPTANCE.md`、`docs/SERVICE_BOUNDARIES.md`（内容并入 ARCHITECTURE 或删除）
- Create: `docs/DEMO.md`（10 分钟演示剧本：登录 demo_zhang → 上传 team 文件 → admin 审核 → 提问 → 换团队演示权限隔离 → 图谱链路）

**Interfaces:**
- Consumes: Task 4 `create_team_source`；Task 6 `uploadFile/reviewFile`；Task 5 团队接口
- Produces: 可重复执行的 seed 与演示剧本（Task 10 依赖）

- [ ] **Step 1: seed 脚本（幂等：重复执行不产生重复账号/文件）**

实现 scripts/seed-demo-data.ts；验证：`bun run scripts/seed-demo-data.ts` 跑两遍，第二遍输出「已存在，跳过」

- [ ] **Step 2: README/docs 重写**

按 Files 清单；README 的「快速开始」必须能在全新环境按步骤走通（Task 10 验证）

- [ ] **Step 3: 演示剧本 + Tunnel 说明**

docs/DEMO.md；Tunnel 段落写明 cloudflared 快速通道命令

- [ ] **Step 4: commit**

```bash
git add scripts/seed-demo-data.ts README.md docs/ PRD.md && git commit -m "docs: README 求职版重写 + seed + 演示剧本"
```

---

### Task 10: 端到端验证

**Files:**
- Create: `scripts/smoke-portfolio.ts`（重写精简版冒烟，参照 `scripts/smoke-platform-scenario.ts` 模式：起服务后跑 HTTP 断言）

**Interfaces:**
- Consumes: 全部前序任务的对外接口

- [ ] **Step 1: 全栈起 + 健康检查**

Run: `FF_COMPOSE_ENV_FILE=deploy/compose/.env deploy/compose/start.sh`
Expected: web/api/agent-gateway/traditional-rag/graph-rag/postgres/neo4j 全部 healthy

- [ ] **Step 2: 冒烟一（上传→审核→检索）**

seed 后：登录 demo_zhang → 上传 md/txt/pdf/docx/csv 各一 → 断言 review_status=awaiting_review → 检索不命中 → admin 通过 → 检索命中 → 另一文件驳回 → 断言检索不命中且列表可见驳回原因
Expected: 全部断言通过（对应 spec 验证标准 2）

- [ ] **Step 3: 冒烟二（三档权限 + 换团队）**

demo_zhang 的 private 文件对 demo_li 不可见/不可检索；team 文件仅同团队成员可检索；company 文件全员可检索；admin 把 demo_zhang 换到 product 团队后：原 sales team 文件不可检索、private 文件仍可检索
Expected: 全部断言通过（spec 验证标准 4）

- [ ] **Step 4: 冒烟三（多轮对话 + 双链路）**

/ask 连续 3 轮追问（历史记忆正确）；同问题分别走 traditional/graph 链路返回不同证据形态；来源面板有 chunk/图谱路径
Expected: 全部断言通过（spec 验证标准 3）

- [ ] **Step 5: 前端 build + README 从零走通**

Run: `cd apps/web && bunx next build`；按 README 快速开始从空环境走一遍
Expected: build 成功；README 步骤无卡点

- [ ] **Step 6: commit + 打 tag**

```bash
git add scripts/smoke-portfolio.ts && git commit -m "test: 端到端冒烟" && git tag v1.0.0
```

---

## Self-Review 记录

**1. Spec coverage**：spec 5.1→Task 3；5.2→Task 4/5/6；5.3→Task 6；5.4→Task 6；5.5→seed(Task 9) 预置图谱；5.6→Task 7；5.7→Task 1/2/8；5.8→Task 1/8/9；验证标准 1-5→Task 10 Step 1-5。无缺口。

**2. Step scan**：每个 Step 是单动作 + 可检查结果；实现细节留给执行者（如 documents.py 5 处写入点的具体行号，执行时 grep 定位）。

**3. Type consistency**：`review_document`（Task 3 定义）→ Task 6 消费，签名一致；`create_team_source`（Task 4）→ Task 9 消费；`updateUserTeam`（Task 5）→ Task 6 语义依赖；`UserContext.team_ids`（Task 4 加）→ 上游 header 由 Task 5 发出。

**4. Review Focus**：5 条均挂到任务——#1→Task 3 Step 3；#2→Task 3 Step 5；#3→Task 6 Step 1(c)；#4→Task 3 Step 3（structured 路径）；#5→Task 6 Step 1(b)。

**5. Proportion**：本计划约 300 行 vs spec 约 200 行，比例合理；代码块仅保留命令与 SQL 条件片段。

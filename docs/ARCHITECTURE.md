# 架构设计

版本：v1.0（求职版）
范围：7 服务拓扑、数据模型、核心流程、权限模型与关键设计决策。

---

## 1. 设计原则

1. **模块自治**：审核状态机、权限过滤在 RAG 模块内闭环；平台层只做认证、`UserContext` 注入与动作转发，不直接操作模块数据库。
2. **真值分离**：文件库真值在平台 `portfolio_files` 表；模块内 document 状态由 `review_document` 自治同步，双方以 document id 关联。
3. **上传即待审**：新上传只进 traditional-rag，解析完成后 `awaiting_review`——对所有人（含上传者）不可检索；通过审核才归位可见。
4. **权限过滤在 SQL**：不依赖前端隐藏入口；模块 core 的 `build_scope_filters` 被三路召回与结构化检索共用。
5. **模型供应商不写死**：embedding / LLM / rerank 全走 env base_url，密钥只进本地 `.env`。

## 2. 服务拓扑

```mermaid
flowchart LR
    U[浏览器] --> W[web :3000]
    W -->|HTTP /api/*| A[api :3001]
    W -->|SSE 对话| AG[agent-gateway :3002]

    A --> ID[(platform_identity_db)]
    A --> PL[(platform_core_db)]
    A -->|x-ff-* 内部 headers| T[traditional-rag :8101]
    A -->|x-ff-* 内部 headers| G[graph-rag :8102]

    AG --> CK[(agent_gateway_db + langgraph checkpoint)]
    AG -->|MCP tools| T
    AG -->|MCP tools| G

    T --> TR[(traditional_rag_db)]
    G --> GR[(graph_rag_db)]
    G --> N[(Neo4j)]
```

| 服务 | 技术 | 职责 |
|---|---|---|
| web | Next.js | 登录/注册、对话、文件库、审核队列、用户管理、设置 |
| api | Bun + Hono | 认证、文件/审核/团队路由、模块 HTTP 转发 |
| agent-gateway | Bun + LangGraph TS | 会话管理、SSE 流式、MCP 工具路由（active_module） |
| traditional-rag | Python FastAPI | 文档解析、chunk、embedding、混合检索、表格查询、审核状态机 |
| graph-rag | Python FastAPI + LightRAG | 实体/关系抽取、图谱构建、多跳检索 |
| postgres | pgvector/pgvector | 单实例 5 库（见下） |
| neo4j | Neo4j + APOC | 图谱存储 |

所有宿主机端口只绑定 `127.0.0.1`；服务间只走 Compose 内部网络。

## 3. 数据库划分

一个 PostgreSQL 实例、5 个 database 隔离，各库由独立最小权限角色连接：

| database | 角色 | 内容 |
|---|---|---|
| `platform_identity_db` | ff_identity_app | users / teams / organizations / user_team_memberships / sessions |
| `platform_core_db` | ff_platform_app | portfolio_files（文件库真值） |
| `agent_gateway_db` | ff_agent_app | 会话 / 消息 / trace；checkpoint 存 langgraph schema |
| `traditional_rag_db` | ff_traditional_app | traditional_sources / documents / jobs / chunks / tables / table_rows |
| `graph_rag_db` | ff_graph_app | graph_sources / documents / KV / doc-status |

Neo4j 独立：实体、关系、社区（LightRAG workspace 按 source 隔离）。

## 4. 核心流程

### 4.1 上传 → 审核 → 归位 → 检索

```mermaid
sequenceDiagram
    participant U as 用户
    participant P as 平台 files API
    participant T as traditional-rag
    participant A as 管理员

    U->>P: POST /files（multipart + visibility）
    P->>P: portfolio_files 登记（visibility / team_id 定格）
    P->>T: POST /traditional/documents（用户 private source）
    T->>T: 解析 → chunk/表格 → embedding（异步 job）
    T->>T: status=awaiting_review（检索不可见，含上传者）
    A->>P: POST /files/:id/review {action, note?}
    P->>T: review_document(document_id, action, target_source_id)
    T->>T: approve：归位（private/team→team-<team_id>/company→public）+ status=ready
    T->>T: reject：status=rejected + review_note
    P->>P: 同步 review_status / reject_reason
    U->>T: 检索仅命中 status='ready' 且可见范围内的文档
```

- 归位目标由**文件记录**计算：private → 上传时 private source；team → **上传时定格 `team_id`** 的 team source；company → public source。不随上传者/审核者当前团队漂移。
- team source 幂等创建（`create_team_source`，id 固定 `team-<team_id>`），仅管理员（平台层）可调。
- 驳回必须带原因；驳回后重传同内容文件走新建路径（content_hash 去重排除 rejected），不可复活被驳文档。

### 4.2 对话链路

```mermaid
sequenceDiagram
    participant U as 用户（/app/ask）
    participant W as web relay
    participant AG as agent-gateway
    participant M as traditional/graph MCP

    U->>W: 新建会话（scope + active_module）
    W->>AG: 创建 thread（SSE）
    U->>W: 追问
    W->>AG: /agent/conversations/:id/stream
    AG->>M: MCP tools（search / graph query，注入用户权限上下文）
    M-->>AG: 证据（chunks + 引用 / 实体关系路径）
    AG-->>W: SSE 流式答案 + citations
```

- 会话记忆：LangGraph checkpoint（agent_gateway_db）。
- `active_module` 三值：global（自动）/ traditional-rag / graph-rag；scope 三值：private / team / company，与会话绑定后锁定。

## 5. 权限模型

| 可见性 | 谁可检索 | 过滤位置 |
|---|---|---|
| private | 仅 owner（+admin） | `owner_user_id = 用户` |
| team | 同 team_id 成员（+admin） | `team_id ∈ 用户 teamIds` |
| company（public source） | 全员 | 无额外条件 |
| admin | 全见 | 跳过可见性条件 |

- 身份链：web 登录 → api 校验 Bearer → gateway 注入 `x-ff-user-id` / `x-ff-username` / `x-ff-is-admin` / `x-ff-team-ids` → 模块 `require_internal_user` 校验 `x-ff-internal-token` + 解析上下文。
- 用户单团队（每用户一行 membership）；换团队为替换语义（事务 DELETE + INSERT），管理员操作，立即生效。
- 列表过滤（平台 `listFiles`）与检索过滤（模块 SQL）双重兜底：待审文件不泄露给非 owner；`status='ready'` 条件覆盖三路召回与结构化表格路径。

## 6. 关键设计决策

1. **审核状态机放 traditional-rag**：文档生命周期（uploaded → processing → awaiting_review → ready/rejected/archived）与检索过滤同库同模块，任何入口都无法绕过状态条件。
2. **文件库真值放平台库**：visibility / team_id / review_status / reject_reason 的列表展示、审核队列不需要模块 join；模块侧以 document id 关联。
3. **team_id 上传时定格**：换团队后自动失去原团队文件访问；待审文件归位不随审核时团队漂移（Review Focus #3）。
4. **新上传只进 traditional-rag**：graph-rag 面向预置的图谱演示数据，避免上传链路与图谱抽取的双重审核复杂度。
5. **MCP 只读工具 + 进程级隔离**：agent-gateway 按用户会话启动 MCP 子进程并注入权限上下文，检索工具不复制模块业务逻辑。

## 7. 接口契约

- 平台 → 模块 HTTP：内部 headers（见 §5），统一由 `packages/gateway` 注入；模块路由前缀 `/traditional/*`、`/graph/*` 经 api 转发。
- Agent → 模块：MCP stdio，环境变量 `FF_USER_ID` / `FF_TEAM_IDS` / `*_MCP_TOKEN`。
- `ModuleId = 'traditional-rag' | 'graph-rag'`（contracts）。
- 文件 API：`POST /files`（multipart + visibility）、`GET /files`、`POST /files/:id/review`；团队 API：`GET /teams`、`GET /admin/users`、`PUT /admin/users/:userId/team`。

## 8. 本地端口

```txt
web :3000   api :3001   agent-gateway :3002
traditional-rag :8101   graph-rag :8102
postgres 宿主 127.0.0.1:55432   neo4j 127.0.0.1:7474 / bolt 7687
```

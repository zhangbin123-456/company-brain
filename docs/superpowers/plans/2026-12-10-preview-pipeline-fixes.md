# 上下文交接：Task 10 后续三项修复（2026-12-10）— 任务 1/3 已提交，任务 2 管线重构进行中

> 用途：会话上下文压缩后的续接依据。

## 已提交（3 个 commit）

- `1610757` Task 10 整包（冒烟 36 项 + 模块会话追踪 + 教学脚本清理）
- `b3b77ad` 任务 3 团队下拉 snake_case 修复
- `42cf496` 任务 1 文件预览三层链路（含 preview-probe 探针）

## 任务 2 管线重构（进行中，未提交）

用户新动线（2026-12-10 晚确认）：审核页待审核文件 [预览] [去处理] [驳回]；去处理跳 `/admin/pipelines?file=<id>`；管线页参考旧版（`8622ae2^` 的 AdminPipelinesPage）：待处理文件 + 引擎策略（Traditional RAG/GraphRAG 单选）+ 可配置参数 + 入库进度。**延迟处理**：上传只落盘登记，管线页入库时才处理；GraphRAG 按能力禁用（仅 md/txt 非 team）；驳回保留审核页。

实施状态：
- ✅ 模块 traditional-rag：upload 加 `defer_processing`；新 `POST /traditional/documents/{id}/process`（chunk 参数写 metadata.chunk_config 后调度处理）；修复既有缺陷 `get_readable_job` 的 TraditionalSource 构造缺 team_id（新轮询路径暴露）
- ✅ 平台：portfolio_files 加列 pipeline_engine/pipeline_params/graph_document_id（migrations.ts 已改；**容器栈需手动迁移**：`docker compose ... exec postgres psql -U postgres -d platform_core_db -c "ALTER TABLE ..."` 或 `docker compose ... run --rm migrate`——api 启动不自动跑迁移）；files.ts 加 processFile/completeFileIngestion、uploadFile 传 defer、reviewFile reject 适配延迟处理（模块未到 awaiting_review 时仅平台标记）
- ✅ api：POST /files/:id/process、POST /files/:id/complete；serializers 加 pipeline_engine
- ✅ 前端：审核页三按钮（去处理=Link）；pipeline-page.tsx 重写（左列表+右工作台：文件信息/引擎卡/参数面板/进度轨道，2s 轮询 job 或 graph document，完成自动 complete 归位）；样式复用 globals.css 旧 admin-engine-*/admin-process-track/admin-intake-*（仍在）+ app.css 追加少量
- ✅ 冒烟适配：approveWhenReady → ingestWhenReady（process→轮询→complete）；新增 graph 链路入库断言（GAMMA token，/graph/search 命中）
- ✅ **验证全通过**：tsc ✓、web build ✓（管线页路由已生成并发布到 web 容器）、冒烟 40 项 failed=[]（含传统 5 文件延迟入库、GraphRAG 入库+图谱检索命中、驳回、P2 权限、P3 双链路）、preview-probe 8/8 ✓
- 实施中修复的两个问题：① platform_core_db 缺管线三列（api 不自动迁移，已手动 ALTER，正式流程用 `docker compose run --rm migrate`）；② 平台调 graph 默认 source 路径错误（/graph/internal/... → /internal/...，internal 路由无引擎前缀）；③ traditional get_readable_job 的 TraditionalSource 构造缺 team_id（既有缺陷）
- **未 commit**：任务 2 新动线全部变更在工作区，等用户确认后提交

## 遗留决策（用户已拍板）

1. traditional-rag 存储目录暂不加 volume；用户从零重建删除所有数据时**提醒加 named volume**
2. scripts/preview-probe.ts 项目完成后再删除

## 环境事实

- 运行栈 `ff-companybrain-portfolio`（7 服务）；容器已 rebuild 至最新代码
- 本机根 `.env` 与 `deploy/compose/.env` 的 ADMIN_PASSWORD 不一致（栈用 compose env 的值）；脚本一律以 deploy/compose/.env 为准
- 平台迁移：api 启动**不**自动跑 migratePlatformDatabase；compose 有一次性 migrate 服务（ff_migrator 身份，`docker compose run --rm migrate`）
- 常用：冒烟 `bun scripts/smoke-portfolio.ts`；登录 `POST /api/platform/auth/login`；模块直连验证用容器内 python urllib（容器无 curl）

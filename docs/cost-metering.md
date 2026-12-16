# 成本计量与缓存审计（steps 1–3）

> 状态：代码已落地（未随评测合同冻结，属工程侧能力）。生成时间：2026-12-16。

## 1. 计量机制（第一步 + 第二步）

- **数据来源**：LangGraph v3 协议（`@langchain/langgraph` messages-v2）在每个 AI 消息结束时
  发 `message-finish` 事件，消息带 usage_metadata 时附 `usage` 字段、带 response_metadata 时
  附 `responseMetadata`（含 finish_reason）。实现见 `apps/agent-gateway/src/agent/usage-meter.ts`。
- **覆盖范围**：主 agent 每轮模型调用（含工具调用循环）+ middleware 内部模型调用（global 摘要）。
  流式调用需 `AGENT_STREAM_USAGE=true`（`stream_options.include_usage`，compose 默认已开）才有
  usage；非流式调用天然携带。
- **落库形状**（`agent_runs.token_usage`，复用既有列，零迁移）：

  ```jsonc
  {
    "input_tokens": 27000, "output_tokens": 1800, "total_tokens": 28800,
    "input_token_details": { "cache_read": 20000, "cache_creation": 7000 },
    "output_token_details": { "reasoning": 150 },
    "model_calls": 2,
    "budget_truncated_calls": 0   // finish_reason='length' 的调用数，仅非零时存在
  }
  ```

- **输出预算**（第二步）：`AGENT_MAX_TOKENS`（compose 默认 2560）同时约束 reasoning 与正文；
  未捕获时不估算——token_usage 保持 `'{}'`，成本口径仍以账单差校准为准。
- **失败 run 也落部分用量**：模型调用已发生、费用已产生。

## 2. 前缀缓存结构审计（第三步，2026-12-16）

审计目标：确认每次模型请求的"稳定前缀"（system prompt、工具定义）在消息序列最前且字节稳定，
历史 append-only——这是 OpenAI-compatible 提供方（DeepSeek 等）自动前缀缓存命中的前提。

| 检查点 | 结论 | 依据 |
|---|---|---|
| systemPrompt 位置 | 每次模型调用 `unshift` 前置 | `@langchain/langgraph/dist/prebuilt/react_agent_executor.js:239` |
| systemPrompt 字节稳定性 | 稳定（基础段 + 当前用户/是否管理员/当前模块三行，无时间戳/requestId） | `apps/agent-gateway/src/agent/prompt.ts` |
| 历史消息顺序 | 模块 profile（traditional/graph）不挂 middleware，纯 append-only | `apps/agent-gateway/src/agent/stream.ts`（middleware 仅 global） |
| 工具 schema 稳定性 | 静态 Zod 映射 + 固定顺序，无每次请求漂移 | `module-http-tools.ts` `TOOL_SCHEMAS`；`mcp.ts` flatMap 固定序 |
| 并发干扰 | 评测串行 max_concurrency=1，无交错破坏缓存窗口 | 评测合同冻结口径 |

**结论**：消息结构已缓存友好，第三步无需结构性改动。命中率是否兑现取决于提供方缓存机制与
运行数据，由报告脚本实测判定。

## 3. 命中率报告

```sh
# 宿主机（能连 agent_gateway_db 时）
AGENT_DATABASE_URL=postgresql://ff_agent_app:...@127.0.0.1:5432/agent_gateway_db \
  bun run scripts/usage-cache-report.ts
# 容器内（无端口暴露时，仿 seed 脚本先 cp 再 exec，见脚本头部注释）
```

口径：`hit_rate = cache_read / (cache_read + cache_creation)`；无 details 字段的 run 不计入分母。

**决策阈值（建议口径）**：

- 命中率普遍 ≥ 50% → 前缀缓存工作正常，本步骤完结；
- 命中率普遍 < 30% 且输入成本占大头 → 立项消息结构优化（候选：per-user 三行移出 system
  prompt 以扩大跨用户共享前缀；属提示词变更，按单杠杆纪律回归，不得与旧口径混比）；
- 全部为 0 → 先排查提供方是否支持 prefix cache / stream_options，以及第一步运行时验证
  是否通过（usage 未落库的症状）。

## 4. 与评测合同的关系

- 计量不改变任何评测判据与冻结参数；`AGENT_MAX_TOKENS=2560` 属新增运行参数，回归通过后
  按合同惯例在 `eval/PLAN.md` §7 补记一条（新旧结果不混比）。
- cost-report 的口径升级路径：token_usage 实数据稳定后，`eval/reports/cost-report.json`
  的"账单差校准"可替换为 usage 汇总，仅保留账单对账验证。

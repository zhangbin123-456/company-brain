/**
 * 成本计量第一步：聚合一次 agent run 内全部模型调用的 token 用量。
 *
 * 数据来源：LangGraph v3 协议（@langchain/langgraph messages-v2）在每个 AI 消息结束时
 * 发 `message-finish` 事件；消息带 usage_metadata 时事件附 `usage` 字段（形状为
 * OpenAI-compatible：input_tokens / output_tokens / total_tokens +
 * input_token_details{cache_read, cache_creation} + output_token_details{reasoning}）。
 * 覆盖范围：主 agent 每轮模型调用（含工具调用循环）与 middleware 内部模型调用
 * （如 global 会话的摘要模型），两者都走同一事件协议。
 *
 * 捕获前提：流式调用只有启用 streamUsage（AGENT_STREAM_USAGE=true，即
 * stream_options.include_usage）时 usage 才随最终 chunk 返回；非流式调用天然携带。
 *
 * 未捕获时不估算：聚合结果为空时调用方保持 token_usage = '{}' 的既有语义，
 * 成本口径仍以账单差校准为准——计量只记录真实用量，不引入估算噪声。
 */

export type ProviderUsage = Record<string, unknown>;

/** usage 对象里的数值叶子（tokens 计数）。 */
export function isNumericLeaf(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 至少含一个数值叶子的普通对象才算 usage 负载，防把无关事件数据误并入。 */
export function isUsageLike(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.values(record).some(
    (leaf) => isNumericLeaf(leaf) || isUsageLike(leaf),
  );
}

/** 深合并：数值叶子相加，嵌套对象递归合并；非数值标量忽略（不覆盖、不拼接）。 */
export function mergeUsage(
  current: Record<string, unknown>,
  next: Record<string, unknown>,
): Record<string, unknown> {
  const merged = { ...current };
  for (const [key, value] of Object.entries(next)) {
    if (isNumericLeaf(value)) {
      merged[key] = (isNumericLeaf(merged[key]) ? merged[key] : 0) + value;
    } else if (isUsageLike(value)) {
      merged[key] = mergeUsage(
        isUsageLike(merged[key]) ? merged[key] : {},
        value,
      );
    }
  }
  return merged;
}

/**
 * 从 streamEvents 的原始事件数据里取出 message-finish 事件的 usage 负载；
 * 非该事件或负载无效时返回 null（调用方跳过）。
 */
export function usageFromMessageFinishEvent(rawData: unknown): Record<string, unknown> | null {
  if (typeof rawData !== 'object' || rawData === null) return null;
  const data = rawData as { event?: unknown; usage?: unknown };
  if (data.event !== 'message-finish') return null;
  return isUsageLike(data.usage) ? data.usage : null;
}

/**
 * 从 message-finish 事件的 responseMetadata 里取 finish_reason；非该事件或缺失时返回 null。
 * finish_reason === 'length' 表示本次模型调用触达 max_tokens 输出预算（reasoning + 正文），
 * 由累加器记为 budget_truncated_calls——评测据此区分"预算截断"与"模型行为"。
 */
export function finishReasonFromMessageFinishEvent(rawData: unknown): string | null {
  if (typeof rawData !== 'object' || rawData === null) return null;
  const data = rawData as { event?: unknown; responseMetadata?: { finish_reason?: unknown } };
  if (data.event !== 'message-finish') return null;
  return typeof data.responseMetadata?.finish_reason === 'string'
    ? data.responseMetadata.finish_reason
    : null;
}

/**
 * run 级累加器：同一个 run 内出现多少次带 usage 的模型调用就加多少次；
 * 触达输出预算（finish_reason='length'）的调用单独计数。snapshot() 在无任何捕获时
 * 返回 null，调用方据此保持 token_usage 原状。
 */
export class RunUsageAccumulator {
  private merged: Record<string, unknown> = {};
  private modelCalls = 0;
  private truncatedCalls = 0;

  add(usage: unknown): void {
    if (!isUsageLike(usage)) return;
    this.merged = mergeUsage(this.merged, usage);
    this.modelCalls += 1;
  }

  markBudgetTruncated(): void {
    this.truncatedCalls += 1;
  }

  snapshot(): Record<string, unknown> | null {
    if (this.modelCalls === 0) return null;
    return {
      ...this.merged,
      model_calls: this.modelCalls,
      // 只记录非零计数，保持 token_usage 精简；缺失即视为 0。
      ...(this.truncatedCalls > 0 ? { budget_truncated_calls: this.truncatedCalls } : {}),
    };
  }
}

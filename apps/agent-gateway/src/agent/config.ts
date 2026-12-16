export type AgentProvider = 'openai-compatible';

export type AgentModelConfig = {
  provider: AgentProvider;
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
  streamUsage: boolean;
  /**
   * 输出预算（max_tokens）：同时约束 reasoning_content 与回答正文；null = 不设上限。
   * 推理模型无上限时 reasoning 可失控膨胀；设限后截断情况由 usage-meter 的
   * budget_truncated_calls 计数（finish_reason === 'length'）在评测中可见。
   */
  maxTokens: number | null;
};

export class AgentConfigError extends Error {
  constructor(
    message: string,
    public readonly code: 'missing_config' | 'unsupported_provider' | 'invalid_config' = 'missing_config',
  ) {
    super(message);
    this.name = 'AgentConfigError';
  }
}

function readRequiredEnv(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new AgentConfigError(`未配置 ${name}，无法初始化 Agent 模型`, 'missing_config');
  }
  return value;
}

function readTemperature(env: NodeJS.ProcessEnv): number {
  const raw = env.AGENT_TEMPERATURE?.trim();
  if (!raw) return 0;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 2) {
    throw new AgentConfigError('AGENT_TEMPERATURE 必须是 0 到 2 之间的数字', 'invalid_config');
  }
  return value;
}

function readMaxTokens(env: NodeJS.ProcessEnv): number | null {
  const raw = env.AGENT_MAX_TOKENS?.trim();
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new AgentConfigError('AGENT_MAX_TOKENS 必须是正整数', 'invalid_config');
  }
  return value;
}

export function getAgentModelConfig(env: NodeJS.ProcessEnv = process.env): AgentModelConfig {
  const provider = readRequiredEnv(env, 'AGENT_PROVIDER');
  if (provider !== 'openai-compatible') {
    throw new AgentConfigError(
      `AGENT_PROVIDER=${provider} 暂不支持；M26 仅支持 openai-compatible`,
      'unsupported_provider',
    );
  }

  return {
    provider,
    baseUrl: readRequiredEnv(env, 'AGENT_BASE_URL'),
    apiKey: readRequiredEnv(env, 'AGENT_API_KEY'),
    model: readRequiredEnv(env, 'AGENT_MODEL'),
    temperature: readTemperature(env),
    // usage streaming（stream_options.include_usage）是成本计量第一步的数据来源：开启后每次
    // 流式模型调用的 usage_metadata 才随最终 chunk 返回并汇入 token_usage。直连 DeepSeek 支持；
    // 经不支持该参数的 OpenAI-compatible proxy / router 转发时用 AGENT_STREAM_USAGE=false 关闭。
    streamUsage: env.AGENT_STREAM_USAGE === 'true',
    maxTokens: readMaxTokens(env),
  };
}

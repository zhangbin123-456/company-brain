import { getPlatformPool } from './db';

// 全局检索默认参数（Traditional RAG 链路）：存 platform_config 单例键。
// 检索时参数（返回条数/相似度阈值）不随文件入库收集，由管理员在系统接入页全局设置；
// agent-gateway 执行 traditional_search 时读取并注入检索请求。

export type TraditionalSearchDefaults = {
  /** 单次检索返回条数（1-30）；null=未设置，用模块默认 10 */
  limit: number | null;
  /** 相似度阈值（0-1，归一化 RRF）；null/0=不过滤 */
  minScore: number | null;
};

const CONFIG_KEY = 'traditional_search_defaults';

function parseDefaults(data: unknown): TraditionalSearchDefaults {
  const record = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  return {
    limit: typeof record.limit === 'number' ? record.limit : null,
    minScore: typeof record.min_score === 'number' ? record.min_score : null,
  };
}

export async function getTraditionalSearchDefaults(): Promise<TraditionalSearchDefaults> {
  const pool = getPlatformPool();
  const result = await pool.query('SELECT data FROM platform_config WHERE key = $1', [CONFIG_KEY]);
  return parseDefaults(result.rows[0]?.data);
}

export async function updateTraditionalSearchDefaults(input: {
  limit: number | null;
  minScore: number | null;
}): Promise<TraditionalSearchDefaults> {
  const pool = getPlatformPool();
  await pool.query(
    `
      INSERT INTO platform_config (key, data, updated_at)
      VALUES ($1, $2::jsonb, now())
      ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = now()
    `,
    [CONFIG_KEY, JSON.stringify({ limit: input.limit, min_score: input.minScore })],
  );
  return { limit: input.limit, minScore: input.minScore };
}

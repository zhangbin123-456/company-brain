/**
 * usage / 缓存命中率报告（成本计量第三步的决策依据）。
 *
 * 聚合 agent_runs.token_usage（第一步落库），输出每次 run 的输入 token 构成与
 * 前缀缓存命中率（cache_read / (cache_read + cache_creation)），以及输出预算截断
 * 计数（第二步 budget_truncated_calls）。
 *
 * 用法（宿主机直接读库，需能连到 agent_gateway_db）：
 *   AGENT_DATABASE_URL=postgresql://ff_agent_app:...@127.0.0.1:5432/agent_gateway_db \
 *     bun run scripts/usage-cache-report.ts
 *   bun run scripts/usage-cache-report.ts --database-url postgresql://...   # 或参数传入
 *
 * 容器内运行（无宿主机端口暴露时，仿 seed 脚本先拷入再 exec）：
 *   docker compose --project-name ff-companybrain-portfolio \
 *     --env-file deploy/compose/.env -f deploy/compose/compose.portfolio.yml \
 *     cp scripts/usage-cache-report.ts agent-gateway:/app/apps/agent-gateway/usage-cache-report.ts
 *   docker compose --project-name ff-companybrain-portfolio \
 *     --env-file deploy/compose/.env -f deploy/compose/compose.portfolio.yml \
 *     exec -T agent-gateway bun apps/agent-gateway/usage-cache-report.ts
 *
 * 读取口径：
 *   hit_rate = cache_read / (cache_read + cache_creation)；无 details 字段的提供方
 *   或未开启 AGENT_STREAM_USAGE 的 run 不计入分母（命中率只对可测 run 有意义）。
 *
 * 决策阈值（建议口径，非硬性）：
 *   - 命中率普遍 ≥ 50%：前缀缓存工作正常，第三步结构部分可跳过（当前消息结构已审计
 *     为缓存友好：systemPrompt unshift 前置、历史 append-only、工具 schema 静态）。
 *   - 命中率普遍 < 30% 且 input_tokens 占成本大头：进入结构优化立项（候选：per-user
 *     三行移出 system prompt 等，属提示词变更，按单杠杆纪律回归）。
 *   - 全部为 0：先查提供方是否支持 prefix cache / stream_options.include_usage，
 *     以及 usage 事件是否真实落库（第一步运行时验证未通过的症状）。
 */
import { Pool } from 'pg';

function getArg(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
}

type RunUsageRow = {
  id: string;
  model: string | null;
  active_module: string;
  status: string;
  model_calls: number;
  input_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  cache_read: number;
  cache_creation: number;
  budget_truncated_calls: number;
  created_at: Date;
};

async function loadRows(pool: Pool): Promise<RunUsageRow[]> {
  const result = await pool.query(
    `
      SELECT
        id,
        model,
        active_module,
        status,
        created_at,
        COALESCE((token_usage->>'model_calls')::int, 0)                                   AS model_calls,
        COALESCE((token_usage->>'input_tokens')::bigint, 0)                               AS input_tokens,
        COALESCE((token_usage->>'output_tokens')::bigint, 0)                              AS output_tokens,
        COALESCE((token_usage->'output_token_details'->>'reasoning')::bigint, 0)          AS reasoning_tokens,
        COALESCE((token_usage->'input_token_details'->>'cache_read')::bigint, 0)          AS cache_read,
        COALESCE((token_usage->'input_token_details'->>'cache_creation')::bigint, 0)      AS cache_creation,
        COALESCE((token_usage->>'budget_truncated_calls')::int, 0)                        AS budget_truncated_calls
      FROM agent_runs
      WHERE token_usage ? 'input_token_details' OR token_usage ? 'model_calls'
      ORDER BY created_at ASC
    `,
  );
  return result.rows as RunUsageRow[];
}

function hitRate(row: RunUsageRow): number | null {
  const total = row.cache_read + row.cache_creation;
  return total > 0 ? row.cache_read / total : null;
}

function fmtTokens(n: number): string {
  if (n >= 100_000) return `${(n / 1000).toFixed(0)}k`;
  return String(n);
}

export async function main(databaseUrl: string): Promise<void> {
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const rows = await loadRows(pool);
    if (rows.length === 0) {
      console.log('agent_runs 中无 usage 数据。');
      console.log('  - 确认已重建镜像并设置 AGENT_STREAM_USAGE=true（compose 默认已开）；');
      console.log('  - 提供方需支持 stream_options.include_usage（DeepSeek 直连支持）；');
      console.log('  - 跑若干次问答后再执行本脚本。');
      return;
    }

    const measurable = rows.filter((row) => row.cache_read + row.cache_creation > 0);
    console.log('run_id     module            status     calls   in     out    reasoning  cache_hit  miss  hit%   trunc');
    for (const row of rows) {
      const rate = hitRate(row);
      console.log(
        `${row.id.slice(0, 8)}  ${row.active_module.padEnd(16)}  ${row.status.padEnd(9)}  `
        + `${String(row.model_calls).padStart(5)}  ${fmtTokens(row.input_tokens).padStart(6)}  ${fmtTokens(row.output_tokens).padStart(5)}  `
        + `${fmtTokens(row.reasoning_tokens).padStart(9)}  ${fmtTokens(row.cache_read).padStart(8)}  ${fmtTokens(row.cache_creation).padStart(4)}  `
        + `${rate === null ? '  - ' : `${(rate * 100).toFixed(0).padStart(3)}%`}  ${String(row.budget_truncated_calls).padStart(5)}`,
      );
    }

    const totalInput = rows.reduce((sum, row) => sum + row.input_tokens, 0);
    const totalRead = rows.reduce((sum, row) => sum + row.cache_read, 0);
    const totalMiss = rows.reduce((sum, row) => sum + row.cache_creation, 0);
    const totalTruncated = rows.reduce((sum, row) => sum + row.budget_truncated_calls, 0);
    const overallRate = totalRead + totalMiss > 0 ? totalRead / (totalRead + totalMiss) : null;
    console.log('');
    console.log(`合计：run ${rows.length} 个，输入 ${fmtTokens(totalInput)} tokens，`
      + `缓存命中 ${fmtTokens(totalRead)} / 未命中 ${fmtTokens(totalMiss)}，`
      + `整体命中率 ${overallRate === null ? '不可测' : `${(overallRate * 100).toFixed(1)}%`}，`
      + `预算截断 ${totalTruncated} 次调用`);
    if (measurable.length > 0 && overallRate !== null && overallRate < 0.3) {
      console.log('提示：整体命中率 < 30%，若输入成本占大头，可立项消息结构优化（见 docs/cost-metering.md 第三步）。');
    }
  } finally {
    await pool.end();
  }
}

if (import.meta.main) {
  const databaseUrl = getArg('database-url') ?? process.env.AGENT_DATABASE_URL;
  if (!databaseUrl) {
    console.error('需要 AGENT_DATABASE_URL 或 --database-url=postgresql://...');
    process.exit(1);
  }
  main(databaseUrl).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

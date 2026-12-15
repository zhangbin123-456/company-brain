/**
 * 评估前清理：删除 traditional-rag / graph-rag 模块侧残留文档（含 purge）。
 *
 * 用法：
 *   bun run scripts/eval-clear-module-data.ts
 *   bun run scripts/eval-clear-module-data.ts --env-file <path>
 *
 * 说明：
 *  - 通过平台 API 代理调用模块 DELETE /documents/:id?purge=true，purge 连带清
 *    chunks / tables / neo4j 节点 / 存储文件。
 *  - 只打印摘要，不打印任何密钥。
 */
import { existsSync, readFileSync } from 'node:fs';

const SEED_ENV_KEYS = ['ADMIN_USERNAME', 'ADMIN_PASSWORD'] as const;

function resolveArg(name: string): string | undefined {
  const args = process.argv;
  const eqIndex = args.findIndex((arg) => arg.startsWith(`--${name}=`));
  if (eqIndex >= 0) return args[eqIndex].slice(`--${name}=`.length);
  const spaceIndex = args.findIndex((arg) => arg === `--${name}`);
  if (spaceIndex >= 0 && spaceIndex + 1 < args.length) return args[spaceIndex + 1];
  return undefined;
}

function loadEnvFile(path: string): void {
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!(SEED_ENV_KEYS as readonly string[]).includes(key)) continue;
    const value = trimmed.slice(eq + 1).trim();
    if (!value || value.startsWith('CHANGE_ME')) continue;
    process.env[key] = value;
  }
}

const envFile = resolveArg('env-file') ?? (existsSync('deploy/compose/.env') ? 'deploy/compose/.env' : existsSync('.env') ? '.env' : undefined);
if (envFile) {
  loadEnvFile(envFile);
  console.log(`env-file: ${envFile}`);
}
if (!process.env.ADMIN_USERNAME || !process.env.ADMIN_PASSWORD) {
  console.error('缺少 ADMIN_USERNAME / ADMIN_PASSWORD（--env-file 指定或环境变量提供）');
  process.exit(2);
}

const raw = resolveArg('base-url') ?? process.env.FF_SMOKE_BASE_URL ?? 'http://127.0.0.1:3000';
const BASE_URL = raw.replace(/\/+$/, '') + '/api/platform';

async function request(path: string, input: { method?: string; token?: string; body?: unknown } = {}): Promise<{ status: number; body: any; text: string }> {
  const headers = new Headers();
  if (input.token) headers.set('authorization', `Bearer ${input.token}`);
  if (input.body !== undefined) headers.set('content-type', 'application/json');
  const response = await fetch(`${BASE_URL}${path}`, {
    method: input.method ?? 'GET',
    headers,
    body: input.body === undefined ? undefined : JSON.stringify(input.body),
  });
  const text = await response.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // 非 JSON 响应由调用方处理
  }
  return { status: response.status, body, text };
}

async function login(username: string, password: string): Promise<string> {
  let lastError = '';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const result = await request('/auth/login', { method: 'POST', body: { username, password } });
      if (result.status < 300 && result.body?.token) return result.body.token;
      lastError = `HTTP ${result.status} ${result.text.slice(0, 120)}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    if (attempt < 4) await Bun.sleep(2000);
  }
  throw new Error(`登录 ${username} 失败：${lastError}`);
}

/** 列模块文档；列表接口不可用时返回空数组（由调用方决定是否报错）。 */
async function listModuleDocs(token: string, module: 'traditional' | 'graph'): Promise<Array<{ id: string; original_filename?: string; status?: string }>> {
  const result = await request(`/${module}/documents`, { token });
  if (result.status >= 300) {
    console.log(`  ! ${module} 列表接口不可用：HTTP ${result.status}`);
    return [];
  }
  return result.body?.documents ?? [];
}

async function main(): Promise<void> {
  const adminToken = await login(process.env.ADMIN_USERNAME!, process.env.ADMIN_PASSWORD!);
  console.log('admin 登录成功');

  const summary: Record<string, { total: number; deleted: number; skipped: number; failed: string[] }> = {};
  for (const module of ['traditional', 'graph'] as const) {
    const docs = await listModuleDocs(adminToken, module);
    console.log(`\n${module}-rag 文档：${docs.length} 个`);
    let deleted = 0;
    let skipped = 0;
    const failed: string[] = [];
    for (const doc of docs) {
      if (doc.status === 'archived') {
        skipped += 1;
        console.log(`  - ${doc.original_filename ?? doc.id}（已 archived，跳过）`);
        continue;
      }
      const result = await request(`/${module}/documents/${encodeURIComponent(doc.id)}?purge=true`, { method: 'DELETE', token: adminToken });
      if (result.status < 300) {
        deleted += 1;
        console.log(`  ✓ ${doc.original_filename ?? doc.id}（${doc.status}）`);
      } else {
        failed.push(`${doc.original_filename ?? doc.id}（HTTP ${result.status}）`);
        console.log(`  ✗ ${doc.original_filename ?? doc.id} — HTTP ${result.status} ${result.text.slice(0, 100)}`);
      }
    }
    summary[module] = { total: docs.length, deleted, skipped, failed };
  }

  console.log('\n' + JSON.stringify(summary, null, 2));
  const anyFailed = Object.values(summary).some((item) => item.failed.length > 0);
  if (anyFailed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`清理失败：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});

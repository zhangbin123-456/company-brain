/**
 * 评估前清理：删除 portfolio 栈文件列表中的全部文件（走 DELETE /files/:id purge 链路）。
 *
 * 用法：
 *   bun run scripts/eval-clear-files.ts                     # 默认 http://127.0.0.1:3000
 *   bun run scripts/eval-clear-files.ts --env-file <path>   # 读取 ADMIN_USERNAME / ADMIN_PASSWORD
 *
 * 说明：
 *  - 逐个调用管理员删除接口，连带 purge traditional-rag / graph-rag / Neo4j 模块数据。
 *  - 只打印文件删除结果摘要，不打印任何密钥。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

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

function resolveEnvFile(): string | undefined {
  const explicit = resolveArg('env-file');
  if (explicit) return explicit;
  for (const candidate of ['deploy/compose/.env', '.env']) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

const envFile = resolveEnvFile();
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

async function main(): Promise<void> {
  const adminToken = await login(process.env.ADMIN_USERNAME!, process.env.ADMIN_PASSWORD!);
  console.log('admin 登录成功');

  const listResult = await request('/files', { token: adminToken });
  if (listResult.status >= 300) throw new Error(`读取文件列表失败：HTTP ${listResult.status}`);
  const files: Array<{ id: string; name: string; review_status?: string }> = listResult.body?.files ?? [];
  console.log(`文件列表：${files.length} 个，开始逐个删除…`);

  let ok = 0;
  let failedList: string[] = [];
  for (const file of files) {
    const result = await request(`/files/${encodeURIComponent(file.id)}`, { method: 'DELETE', token: adminToken });
    if (result.status < 300 && result.body?.deleted === true) {
      ok += 1;
      console.log(`  ✓ ${file.name}`);
    } else {
      failedList.push(`${file.name}（HTTP ${result.status}）`);
      console.log(`  ✗ ${file.name} — HTTP ${result.status} ${result.text.slice(0, 100)}`);
    }
  }

  const after = await request('/files', { token: adminToken });
  const remain = (after.body?.files ?? []).length;
  console.log('\n' + JSON.stringify({ ok, failed: failedList.length, remain, failedList }, null, 2));
  if (failedList.length > 0 || remain > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`清理失败：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});

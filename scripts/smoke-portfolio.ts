/**
 * 求职版端到端冒烟：对 web 入口（/api/platform/*）做真实 HTTP 断言。
 * 不需要 workspace 依赖，宿主机 Bun 直接运行；先起栈并执行 seed。
 *
 * 用法：
 *   bun run scripts/smoke-portfolio.ts                          # 默认 http://127.0.0.1:3000
 *   bun run scripts/smoke-portfolio.ts --base-url <url>         # 自定义入口（含 /api/platform 后缀或裸主机）
 *   bun run scripts/smoke-portfolio.ts --env-file <path>        # 读取 ADMIN_USERNAME / ADMIN_PASSWORD
 *   bun run scripts/smoke-portfolio.ts --demo-password <pwd>    # 演示账号密码（默认 demo123456）
 *
 * 覆盖（对应计划 Step 1-4）：
 *   P0 健康检查：api health + 两模块 health
 *   P1 上传→审核→检索：md/txt/pdf/docx/csv 各一（team 档）→ 待审不可检索（含上传者、
 *      结构化表格路径）→ admin 通过 → 可检索；另一文件驳回 → 列表可见原因且不可检索
 *   P2 三档权限 + 换团队：private 仅本人、team 仅同团队、company 全员；换团队后失去
 *       原团队文件检索、private 保留（结束后还原团队归属）
 *   P3 多轮对话 + 双链路：traditional 链路 3 轮追问（历史记忆），graph 链路返回图谱证据
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// 配置与工具
// ---------------------------------------------------------------------------
const SEED_ENV_KEYS = ['ADMIN_USERNAME', 'ADMIN_PASSWORD', 'MINERU_API_KEY'] as const;

function resolveArg(name: string): string | undefined {
  const args = process.argv;
  const eqIndex = args.findIndex((arg) => arg.startsWith(`--${name}=`));
  if (eqIndex >= 0) return args[eqIndex].slice(`--${name}=`.length);
  const spaceIndex = args.findIndex((arg) => arg === `--${name}`);
  if (spaceIndex >= 0 && spaceIndex + 1 < args.length) return args[spaceIndex + 1];
  return undefined;
}

function loadEnvFile(path: string): void {
  // 注意：宿主机 Bun 会自动加载 CWD 的 .env 到 process.env；显式选定的文件必须覆盖，
  // 否则自动加载的根 .env 值（可能与本机 Compose 栈凭据不一致）会遮蔽正确值。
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

const DEMO_PASSWORD = resolveArg('demo-password') ?? process.env.FF_SMOKE_DEMO_PASSWORD ?? 'demo123456';
const RUN_ID = Date.now();
const MARK = `冒烟-${RUN_ID}`;
// 内容断言用每次运行唯一的 ASCII token：避免与历史 smoke 运行留下的文件内容撞车。
// 检索无相关性阈值时会返回 top-N 无关结果，断言必须检查「结果是否包含目标短语」而非结果数量。
const TOKEN = `ZETA${RUN_ID}`;
const REJECT_TOKEN = `BETA${RUN_ID}`;
const GRAPH_TOKEN = `GAMMA${RUN_ID}`;

function resolveBaseUrl(): string {
  const raw = resolveArg('base-url') ?? process.env.FF_SMOKE_BASE_URL ?? 'http://127.0.0.1:3000';
  const normalized = raw.replace(/\/+$/, '');
  if (normalized.endsWith('/api/platform')) return normalized;
  return `${normalized}/api/platform`;
}

const BASE_URL = resolveBaseUrl();

type Check = { name: string; ok: boolean; detail?: string };
const phases: Array<{ name: string; checks: Check[] }> = [];
let currentPhase = { name: '', checks: [] as Check[] };

function phase(name: string): void {
  currentPhase = { name, checks: [] };
  phases.push(currentPhase);
  console.log(`\n== ${name} ==`);
}

function check(name: string, ok: boolean, detail?: string): void {
  currentPhase.checks.push({ name, ok, detail });
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

function fail(message: string): never {
  throw new Error(message);
}

async function request(
  path: string,
  input: { method?: string; token?: string; body?: unknown; form?: FormData } = {},
): Promise<{ status: number; body: any; text: string }> {
  const headers = new Headers();
  if (input.token) headers.set('authorization', `Bearer ${input.token}`);
  if (input.body !== undefined) headers.set('content-type', 'application/json');
  const response = await fetch(`${BASE_URL}${path}`, {
    method: input.method ?? 'GET',
    headers,
    body: input.form ?? (input.body === undefined ? undefined : JSON.stringify(input.body)),
  });
  const text = await response.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // 非 JSON 响应（如 SSE 流）由调用方处理 text
  }
  return { status: response.status, body, text };
}

async function requestJson(
  path: string,
  input: { method?: string; token?: string; body?: unknown; form?: FormData } = {},
): Promise<any> {
  const result = await request(path, input);
  if (result.status < 200 || result.status >= 300) {
    fail(`${input.method ?? 'GET'} ${path} 失败：HTTP ${result.status} ${result.text.slice(0, 300)}`);
  }
  return result.body;
}

async function login(username: string, password: string): Promise<{ token: string; user: any }> {
  // 首次请求可能命中路由冷启动/瞬时网络抖动（web 侧 apiLogin 有 8s 超时兜底），重试 5 次。
  let lastError = '未知错误';
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      const result = await request('/auth/login', { method: 'POST', body: { username, password } });
      if (result.status < 300 && result.body?.token) {
        return { token: result.body.token, user: result.body.user };
      }
      lastError = `HTTP ${result.status} ${result.text.slice(0, 120)}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    if (attempt < 5) await Bun.sleep(2_000);
  }
  fail(`登录 ${username} 失败：${lastError}`);
}

/** 读取 SSE 响应中的 message_completed 事件（按顺序返回全部） */
async function streamCompletedMessages(path: string, input: { token: string; body: unknown }): Promise<any[]> {
  const result = await request(path, { method: 'POST', token: input.token, body: input.body });
  if (result.status < 200 || result.status >= 300) {
    fail(`POST ${path} 失败：HTTP ${result.status} ${result.text.slice(0, 300)}`);
  }
  const completed: any[] = [];
  for (const block of result.text.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/);
    const eventLine = lines.find((line) => line.startsWith('event:'));
    const dataLine = lines.find((line) => line.startsWith('data:'));
    if (eventLine?.trim() === 'event: message_completed' && dataLine) {
      try {
        completed.push(JSON.parse(dataLine.slice('data:'.length).trim()));
      } catch {
        fail(`message_completed 事件数据不是合法 JSON：${dataLine.slice(0, 200)}`);
      }
    }
    if (eventLine?.trim() === 'event: error') {
      fail(`对话流返回错误事件：${dataLine ?? ''}`);
    }
  }
  if (completed.length === 0) fail(`未收到 message_completed 事件（响应前 300 字：${result.text.slice(0, 300)}）`);
  return completed;
}

/** 循环重试审核动作，直到模块文档处理完成进入 awaiting_review（最多 5 分钟） */
async function reviewWhenReady(adminToken: string, fileId: string, action: 'approve' | 'reject', note: string | undefined, label: string): Promise<any> {
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    const result = await request(`/files/${fileId}/review`, {
      method: 'POST',
      token: adminToken,
      body: action === 'approve' ? { action } : { action, note },
    });
    if (result.status < 300) return result.body;
    await Bun.sleep(5_000);
  }
  fail(`文件 ${label} 审核未在 5 分钟内进入可审核状态`);
}

/**
 * 入库（延迟处理动线）：触发处理 → 轮询模块进度 → 归位（最多 5 分钟）。
 * traditional 轮询模块 job；graph 轮询 graph document。处理失败直接 fail。
 */
async function ingestWhenReady(
  adminToken: string,
  fileId: string,
  label: string,
  engine: 'traditional' | 'graph' = 'traditional',
  params: Record<string, unknown> = {},
): Promise<any> {
  const processResult = await request(`/files/${fileId}/process`, {
    method: 'POST',
    token: adminToken,
    body: { engine, ...params },
  });
  if (processResult.status >= 300) {
    fail(`文件 ${label} 入库触发失败：HTTP ${processResult.status} ${processResult.text.slice(0, 200)}`);
  }
  const refId = processResult.body?.result?.refId;
  if (!refId) fail(`文件 ${label} 入库触发未返回 refId`);

  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    const progress = engine === 'traditional'
      ? await requestJson(`/traditional/jobs/${refId}`, { token: adminToken })
      : await requestJson(`/graph/documents/${refId}`, { token: adminToken });
    const status = engine === 'traditional' ? progress?.job?.status : progress?.document?.status;
    if (status === 'failed') {
      const detail = engine === 'traditional'
        ? JSON.stringify(progress?.job?.error ?? {}).slice(0, 200)
        : `status=${status}`;
      fail(`文件 ${label} 处理失败：${detail}`);
    }
    if (status === 'ready') {
      const completeResult = await request(`/files/${fileId}/complete`, { method: 'POST', token: adminToken });
      if (completeResult.status >= 300) {
        fail(`文件 ${label} 归位失败：HTTP ${completeResult.status} ${completeResult.text.slice(0, 200)}`);
      }
      return completeResult.body;
    }
    await Bun.sleep(2_000);
  }
  fail(`文件 ${label} 处理未在 5 分钟内完成`);
}

/** 检索结果（三路 recall / 结构化行）是否包含任一目标短语（覆盖 chunk 文本、文件名、单元格值） */
function resultContains(results: any[], ...phrases: string[]): boolean {
  return results.some((result) => {
    const haystack = JSON.stringify(result);
    return phrases.some((phrase) => haystack.includes(phrase));
  });
}

async function searchTraditional(token: string, query: string, input: Record<string, unknown> = {}): Promise<any[]> {
  const result = await requestJson('/traditional/search', {
    method: 'POST',
    token,
    body: { query, ...input },
  });
  return result.results ?? [];
}

async function searchStructured(token: string, query: string): Promise<any[]> {
  const result = await requestJson('/traditional/structured/search', {
    method: 'POST',
    token,
    body: { query },
  });
  return result.results ?? [];
}

function fileOf(files: any[], name: string): any {
  return files.find((file: any) => file.name === name);
}

function toUploadFile(name: string, mime: string, bytes: Uint8Array<ArrayBuffer>): File {
  return new File([bytes], name, { type: mime });
}

// 最小 CJK PDF（与 seed 同款生成器）
function buildSimplePdfBytes(text: string): Uint8Array<ArrayBuffer> {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0x20;
    bytes.push((code >> 8) & 0xff, code & 0xff);
  }
  const hex = bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const stream = `BT /F1 12 Tf 40 770 Td 16 TL <FEFF${hex}> Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [6 0 R] >>',
    `<< /Length ${new TextEncoder().encode(stream).byteLength} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /FontDescriptor 7 0 R >>',
    '<< /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(new TextEncoder().encode(body).byteLength);
    body += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = new TextEncoder().encode(body).byteLength;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

// 最小 docx（zip 内含 word/document.xml，内容含唯一标记）
const DOCX_BASE64 =
  'UEsDBBQAAAAIAKepiV36zmBSTAEAAKgBAAARAAAAd29yZC9kb2N1bWVudC54bWx9kM1OwkAUhfc+RdO9FFgYQ2jZ+QT6ALUdgYTONJ0qssOfGFD5EWIg2oQYIBKCRQ2JtdXwMM5M68pXsC2Jboybk3vz5Zybe7K5Q63EHQADFxEU+VQiyXMAKkgtwrzI72xvrW/yHDZlqMolBIHIVwDmc9JatpxRkbKvAWhyYQLEmbLIF0xTzwgCVgpAk3EC6QCGbA8ZmmyGq5EXyshQdQMpAOPwgFYS0snkhqDJRcjHmbtIrcSDLoViRGJK/smA3j4F9h2tdYg7Il4/mC9Yv5kVIhqpEav+r9O/OV2Z/WmPtoasP+dSaY5ZNX82I06dXk2+3i6DxSBYDInrhpg919hF96N6TJxz313SwWtgP1C7zpodak1WWbTeIE515WXXj6xhB8sj/977tKqs1Y7piDhT+jIm7xbrjemZ53td5rapGyX/9YHw04Lw27H0DVBLAQIUABQAAAAIAKepiV36zmBSTAEAAKgBAAARAAAAAAAAAAAAAACAAQAAAAB3b3JkL2RvY3VtZW50LnhtbFBLBQYAAAAAAQABAD8AAAB7AQAAAAA=';

function docxBytes(): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(DOCX_BASE64), (char) => char.charCodeAt(0));
}

// ---------------------------------------------------------------------------
// 各冒烟阶段
// ---------------------------------------------------------------------------
async function main() {
  const envFile = resolveArg('env-file') ?? process.env.FF_SMOKE_ENV_FILE;
  let loadedEnvPath = '(none)';
  if (envFile) {
    if (!existsSync(envFile)) fail(`环境文件不存在：${envFile}`);
    loadEnvFile(envFile);
    loadedEnvPath = envFile;
  } else {
    // 冒烟针对运行中的 Compose 栈：优先 compose 私有 env（admin 凭据与其一致），回退根 .env（dev 模式）。
    for (const candidate of [join(import.meta.dir, '..', 'deploy', 'compose', '.env'), join(import.meta.dir, '..', '.env')]) {
      if (existsSync(candidate)) {
        loadEnvFile(candidate);
        loadedEnvPath = candidate;
        break;
      }
    }
  }
  const adminUsername = process.env.ADMIN_USERNAME ?? 'admin';
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPassword) fail('缺少 ADMIN_PASSWORD（--env-file 或环境变量）');

  console.log(`冒烟入口：${BASE_URL}（标记 ${MARK}）`);
  console.log(`[env] file=${loadedEnvPath} admin=${adminUsername} passwordLen=${adminPassword.length}`);

  // ---- P0 健康检查 ----
  phase('P0 健康检查');
  {
    const health = await requestJson('/health');
    check('api 健康', health?.status === 'ok', JSON.stringify(health));
    const modules = await requestJson('/modules/health');
    const list = modules?.modules ?? [];
    check(
      '两模块健康',
      list.length === 2 && list.every((item: any) => item.status === 'ok'),
      list.map((item: any) => `${item.service}=${item.status}`).join(', '),
    );
  }

  const zhang = await login('demo_zhang', DEMO_PASSWORD);
  const li = await login('demo_li', DEMO_PASSWORD);
  const admin = await login(adminUsername, adminPassword);

  // ---- P1 上传 → 审核 → 检索 ----
  phase('P1 上传 → 审核 → 检索');
  const smokeFiles: Array<{ name: string; mime: string; bytes: Uint8Array<ArrayBuffer> }> = [
    {
      name: `${MARK}-云杉计划.md`,
      mime: 'text/markdown',
      bytes: new TextEncoder().encode(`# 云杉计划 ${TOKEN}\n\n云杉计划的里程碑评审安排在 12 月 20 日，评审材料需提前一天归档（${TOKEN}）。`),
    },
    {
      name: `${MARK}-云杉计划.txt`,
      mime: 'text/plain',
      bytes: new TextEncoder().encode(`云杉计划的预算上限是 88 万元，超出部分需要财务总监特批（${TOKEN}）。`),
    },
    {
      name: `${MARK}-云杉计划.pdf`,
      mime: 'application/pdf',
      bytes: buildSimplePdfBytes(`云杉计划的风险等级评估为中等，主要风险来自数据迁移窗口不足（${TOKEN}）。`),
    },
    {
      name: `${MARK}-云杉计划.docx`,
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      bytes: docxBytes(),
    },
    {
      name: `${MARK}-云杉计划.csv`,
      mime: 'text/csv',
      bytes: new TextEncoder().encode(
        ['里程碑,日期,负责人', `云杉计划-方案评审(${TOKEN}),2026-12-20,沈拓`, '云杉计划-数据迁移,2026-12-22,林乔', '云杉计划-上线培训,2026-12-24,沈拓'].join('\n'),
      ),
    },
  ];

  for (const smokeFile of smokeFiles) {
    const form = new FormData();
    form.set('visibility', 'team');
    form.set('file', toUploadFile(smokeFile.name, smokeFile.mime, smokeFile.bytes));
    const created = await requestJson('/files', { method: 'POST', token: zhang.token, form });
    check(`上传 ${smokeFile.name}`, created?.file?.review_status === 'awaiting_review', `review_status=${created?.file?.review_status}`);
  }

  {
    const pendingHits = await searchTraditional(zhang.token, TOKEN);
    check('待审文件对上传者不可检索（三路 recall）', !resultContains(pendingHits, TOKEN, `${MARK}-云杉计划.docx`), `${pendingHits.length} 条无关结果`);
    const structuredHits = await searchStructured(zhang.token, TOKEN);
    check('待审文件结构化表格路径不可检索', !resultContains(structuredHits, TOKEN), `${structuredHits.length} 条无关结果`);
  }

  const zhangFiles = (await requestJson('/files', { token: zhang.token })).files;
  for (const smokeFile of smokeFiles) {
    const record = fileOf(zhangFiles, smokeFile.name);
    if (!record) fail(`文件列表缺少 ${smokeFile.name}`);
    const ingested = await ingestWhenReady(admin.token, record.id, smokeFile.name, 'traditional', {
      chunkSize: 1200,
      chunkOverlap: 160,
    });
    check(`入库（Traditional RAG）${smokeFile.name}`, ingested?.file?.review_status === 'ready', `review_status=${ingested?.file?.review_status}`);
  }

  {
    const hits = await searchTraditional(zhang.token, TOKEN);
    check('通过后三路召回命中（md/txt/pdf/docx）', resultContains(hits, TOKEN, `${MARK}-云杉计划.docx`), `${hits.length} 条结果`);
    const structuredHits = await searchStructured(zhang.token, TOKEN);
    check('通过后结构化表格路径命中（csv）', resultContains(structuredHits, TOKEN), `${structuredHits.length} 条结果`);
  }

  {
    const rejectName = `${MARK}-待驳回.txt`;
    const form = new FormData();
    form.set('visibility', 'team');
    form.set('file', toUploadFile(rejectName, 'text/plain', new TextEncoder().encode(`云杉计划的备选方案 C 包含外包实施选项（${REJECT_TOKEN}）。`)));
    const created = await requestJson('/files', { method: 'POST', token: zhang.token, form });
    check(`上传待驳回文件 ${rejectName}`, created?.file?.review_status === 'awaiting_review');
    const rejected = await reviewWhenReady(admin.token, created.file.id, 'reject', '冒烟驳回原因-材料不完整', rejectName);
    check('驳回生效', rejected?.file?.review_status === 'rejected' && rejected?.file?.reject_reason === '冒烟驳回原因-材料不完整', `review_status=${rejected?.file?.review_status}`);
    const afterRejectFiles = (await requestJson('/files', { token: zhang.token })).files;
    const rejectedRecord = fileOf(afterRejectFiles, rejectName);
    check('驳回文件列表可见原因', rejectedRecord?.reject_reason === '冒烟驳回原因-材料不完整');
    const rejectedHits = await searchTraditional(zhang.token, REJECT_TOKEN);
    check('驳回文件不可检索', !resultContains(rejectedHits, REJECT_TOKEN), `${rejectedHits.length} 条无关结果`);
  }

  {
    // GraphRAG 链路入库：md 文件（private）走 graph 引擎 → 图谱检索命中
    const graphName = `${MARK}-图谱链路.md`;
    const graphForm = new FormData();
    graphForm.set('visibility', 'private');
    graphForm.set(
      'file',
      toUploadFile(
        graphName,
        'text/markdown',
        new TextEncoder().encode(`# 图谱链路验证 ${GRAPH_TOKEN}\n\n猎户座数据平台的图谱检索验证段落：星尘科技与猎户座数据平台签署了联合研发协议（${GRAPH_TOKEN}）。`),
      ),
    );
    const graphCreated = await requestJson('/files', { method: 'POST', token: zhang.token, form: graphForm });
    check(`上传图谱链路文件 ${graphName}`, graphCreated?.file?.review_status === 'awaiting_review');
    const graphIngested = await ingestWhenReady(admin.token, graphCreated.file.id, graphName, 'graph');
    check(
      '入库（GraphRAG）并记录引擎',
      graphIngested?.file?.review_status === 'ready' && graphIngested?.file?.pipeline_engine === 'graph',
      `review_status=${graphIngested?.file?.review_status} engine=${graphIngested?.file?.pipeline_engine}`,
    );
    const graphHits = await requestJson('/graph/search', {
      method: 'POST',
      token: zhang.token,
      body: { query: '星尘科技与猎户座数据平台的联合研发协议' },
    });
    const graphResults = graphHits?.results ?? [];
    check('图谱链路：新入库文件可检索', resultContains(graphResults, GRAPH_TOKEN, '星尘科技'), `${graphResults.length} 条结果`);
  }

  {
    // GraphRAG 链路入库：csv 文件（private）走 graph 引擎 → 结构化直灌后图谱检索命中
    const graphCsvName = `${MARK}-图谱链路.csv`;
    const graphCsvForm = new FormData();
    graphCsvForm.set('visibility', 'private');
    graphCsvForm.set(
      'file',
      toUploadFile(
        graphCsvName,
        'text/csv',
        new TextEncoder().encode(`客户名称,对接人,行业\n${GRAPH_TOKEN} 星云网络,张明,卫星通信\n`),
      ),
    );
    const graphCsvCreated = await requestJson('/files', { method: 'POST', token: zhang.token, form: graphCsvForm });
    check(`上传图谱链路 CSV ${graphCsvName}`, graphCsvCreated?.file?.review_status === 'awaiting_review');
    const graphCsvIngested = await ingestWhenReady(admin.token, graphCsvCreated.file.id, graphCsvName, 'graph');
    check(
      '入库（GraphRAG·CSV 结构化直灌）并记录引擎',
      graphCsvIngested?.file?.review_status === 'ready' && graphCsvIngested?.file?.pipeline_engine === 'graph',
      `review_status=${graphCsvIngested?.file?.review_status} engine=${graphCsvIngested?.file?.pipeline_engine}`,
    );
    const graphCsvHits = await requestJson('/graph/search', {
      method: 'POST',
      token: zhang.token,
      body: { query: `${GRAPH_TOKEN} 星云网络的对接人` },
    });
    const graphCsvResults = graphCsvHits?.results ?? [];
    check('图谱链路：CSV 结构化实体可检索', resultContains(graphCsvResults, GRAPH_TOKEN), `${graphCsvResults.length} 条结果`);

    // 新映射断言：行业类别列节点化（客户名称为主体实体，行业成为独立节点）。
    const industryHits = await requestJson('/graph/search', {
      method: 'POST',
      token: zhang.token,
      body: { query: '卫星通信 行业' },
    });
    const industryResults = industryHits?.results ?? [];
    check('图谱链路：行业节点化可检索', resultContains(industryResults, '卫星通信'), `${industryResults.length} 条结果`);

    // 全局接入链路（active_module=global）：管线页入库文件须已登记 module reference，
    // 否则全域问答检索不到（回归断言：module_references 登记）。
    const globalQaCreated = await requestJson('/chat-sessions', {
      method: 'POST',
      token: zhang.token,
      body: { query: `${GRAPH_TOKEN} 星云网络的签约情况`, scope: 'private', active_module: 'global' },
    });
    if (!globalQaCreated?.session?.id) fail('创建全局接入会话失败');
    const globalQaMessages = await streamCompletedMessages(`/chat-sessions/${globalQaCreated.session.id}/messages`, {
      token: zhang.token,
      body: { query: `${GRAPH_TOKEN} 星云网络的签约情况` },
    });
    const globalQaLast = globalQaMessages[globalQaMessages.length - 1];
    check(
      '全局接入：管线页入库文件可检索（关系图谱引用）',
      (globalQaLast?.citations ?? []).some((citation: any) => citation.knowledgeType === '关系图谱'),
      `citations=${(globalQaLast?.citations ?? []).length} answer=${String(globalQaLast?.message?.content ?? '').slice(0, 80)}`,
    );

    // 管理员删除按钮链路：purge 图谱数据 → 删除平台行 → 重新上传重灌 → 可检索。
    const deleteRes = await request(`/files/${graphCsvCreated.file.id}`, { method: 'DELETE', token: admin.token });
    check('管理员删除图谱文件（purge）', deleteRes.status < 300 && deleteRes.body?.deleted === true, `HTTP ${deleteRes.status}`);
    const afterDeleteFiles = (await requestJson('/files', { token: admin.token })).files;
    check('删除后文件列表无该文件', !fileOf(afterDeleteFiles, graphCsvName));

    const reUploadForm = new FormData();
    reUploadForm.set('visibility', 'private');
    reUploadForm.set(
      'file',
      toUploadFile(
        graphCsvName,
        'text/csv',
        new TextEncoder().encode(`客户名称,对接人,行业\n${GRAPH_TOKEN} 星云网络,张明,卫星通信\n`),
      ),
    );
    const reCreated = await requestJson('/files', { method: 'POST', token: zhang.token, form: reUploadForm });
    check('重新上传 CSV（删除后重灌）', reCreated?.file?.review_status === 'awaiting_review');
    const reIngested = await ingestWhenReady(admin.token, reCreated.file.id, graphCsvName, 'graph');
    check(
      '重灌入库完成',
      reIngested?.file?.review_status === 'ready' && reIngested?.file?.pipeline_engine === 'graph',
      `review_status=${reIngested?.file?.review_status}`,
    );
    const reHits = await requestJson('/graph/search', {
      method: 'POST',
      token: zhang.token,
      body: { query: `${GRAPH_TOKEN} 星云网络` },
    });
    check('重灌后图谱可检索', resultContains(reHits?.results ?? [], GRAPH_TOKEN), `${reHits?.results?.length ?? 0} 条结果`);
  }

  // ---- P2 三档权限 + 换团队 ----
  phase('P2 三档权限 + 换团队');
  {
    const zhangPrivateHits = await searchTraditional(zhang.token, '卫星通信行业案例给售前');
    const liPrivateHits = await searchTraditional(li.token, '卫星通信行业案例给售前');
    check('private：owner 可检索', resultContains(zhangPrivateHits, '卫星通信行业案例给售前'), `${zhangPrivateHits.length} 条结果`);
    check('private：他人不可检索', !resultContains(liPrivateHits, '卫星通信行业案例给售前'), `${liPrivateHits.length} 条无关结果`);

    const zhangTeamHits = await searchTraditional(zhang.token, '启明星科技进入续约谈判');
    const liTeamHits = await searchTraditional(li.token, '启明星科技进入续约谈判');
    check('team：同团队可检索', resultContains(zhangTeamHits, '启明星科技进入续约谈判'), `${zhangTeamHits.length} 条结果`);
    check('team：跨团队不可检索', !resultContains(liTeamHits, '启明星科技进入续约谈判'), `${liTeamHits.length} 条无关结果`);

    const liCompanyHits = await searchTraditional(li.token, '单晚不超过 600 元');
    check('company：全员可检索', resultContains(liCompanyHits, '单晚不超过 600 元'), `${liCompanyHits.length} 条结果`);
  }

  {
    const users = (await requestJson('/admin/users', { token: admin.token })).users;
    const zhangRecord = users.find((user: any) => user.username === 'demo_zhang');
    if (!zhangRecord) fail('admin 用户列表缺少 demo_zhang');
    const zhangId = zhangRecord.id;
    const changed = await requestJson(`/admin/users/${zhangId}/team`, {
      method: 'PUT',
      token: admin.token,
      body: { teamId: 'product' },
    });
    check('admin 变更 demo_zhang 到 product 团队', changed?.user?.team_ids?.includes('product'), `team_ids=${JSON.stringify(changed?.user?.team_ids)}`);

    const zhangAfter = await login('demo_zhang', DEMO_PASSWORD);
    const lostTeamHits = await searchTraditional(zhangAfter.token, '启明星科技进入续约谈判');
    check('换团队后失去原 sales 团队文件检索', !resultContains(lostTeamHits, '启明星科技进入续约谈判'), `${lostTeamHits.length} 条无关结果`);
    const keptPrivateHits = await searchTraditional(zhangAfter.token, '卫星通信行业案例给售前');
    check('换团队后 private 文件仍可检索', resultContains(keptPrivateHits, '卫星通信行业案例给售前'), `${keptPrivateHits.length} 条结果`);

    // 还原团队归属，保持演示数据状态与 seed 一致
    await requestJson(`/admin/users/${zhangId}/team`, { method: 'PUT', token: admin.token, body: { teamId: 'sales' } });
    check('还原 demo_zhang 到 sales 团队（清理）', true);
  }

  // ---- P3 多轮对话 + 双链路 ----
  phase('P3 多轮对话 + 双链路');
  {
    // 图谱数据预检：seed 的客户档案已抽取完成
    const graphPreflight = await requestJson('/graph/search', {
      method: 'POST',
      token: zhang.token,
      body: { query: '启明星科技的续约情况' },
    });
    const graphPreflightHits = graphPreflight?.results ?? [];
    check('图谱预检：启明星科技实体已可检索', graphPreflightHits.length >= 1, `${graphPreflightHits.length} 条结果`);
  }

  {
    const created = await requestJson('/chat-sessions', {
      method: 'POST',
      token: zhang.token,
      body: { query: '一线城市住宿报销标准是多少？', scope: 'company', active_module: 'traditional-rag' },
    });
    const sessionId = created?.session?.id;
    if (!sessionId) fail(`创建 traditional 会话失败：${JSON.stringify(created).slice(0, 200)}`);

    const first = await streamCompletedMessages(`/chat-sessions/${sessionId}/messages`, {
      token: zhang.token,
      body: { query: '一线城市住宿报销标准是多少？' },
    });
    const firstAnswer = first[first.length - 1];
    const firstText = String(firstAnswer?.message?.content ?? '');
    check('第 1 轮：报销标准命中 600', firstText.includes('600'), `答案 ${firstText.slice(0, 60)}…`);
    check(
      '第 1 轮：chunk 证据（文档证据）',
      (firstAnswer?.citations ?? []).some((citation: any) => citation.knowledgeType === '文档证据'),
      `citations=${(firstAnswer?.citations ?? []).length}`,
    );

    const second = await streamCompletedMessages(`/chat-sessions/${sessionId}/messages`, {
      token: zhang.token,
      body: { query: '超标部分怎么处理？' },
    });
    const secondText = String(second[second.length - 1]?.message?.content ?? '');
    check('第 2 轮：追问超标处理命中审批', secondText.includes('审批'), `答案 ${secondText.slice(0, 60)}…`);

    const third = await streamCompletedMessages(`/chat-sessions/${sessionId}/messages`, {
      token: zhang.token,
      body: { query: '把上面两个问题的答案合成一句话。' },
    });
    const thirdText = String(third[third.length - 1]?.message?.content ?? '');
    check('第 3 轮：历史记忆（仍含 600）', thirdText.includes('600'), `答案 ${thirdText.slice(0, 60)}…`);
  }

  {
    const created = await requestJson('/chat-sessions', {
      method: 'POST',
      token: zhang.token,
      body: { query: '启明星科技的续约情况怎么样？', scope: 'private', active_module: 'graph-rag' },
    });
    const sessionId = created?.session?.id;
    if (!sessionId) fail(`创建 graph 会话失败：${JSON.stringify(created).slice(0, 200)}`);

    const completed = await streamCompletedMessages(`/chat-sessions/${sessionId}/messages`, {
      token: zhang.token,
      body: { query: '启明星科技的续约情况怎么样？' },
    });
    const answer = completed[completed.length - 1];
    const text = String(answer?.message?.content ?? '');
    check('图谱链路：答案命中实体', text.includes('启明星'), `答案 ${text.slice(0, 60)}…`);
    check(
      '图谱链路：图谱路径证据（关系图谱）',
      (answer?.citations ?? []).some((citation: any) => citation.knowledgeType === '关系图谱'),
      `citations=${(answer?.citations ?? []).length}`,
    );
  }

  // ---- 汇总 ----
  const allChecks = phases.flatMap((item) => item.checks);
  const failed = allChecks.filter((item) => !item.ok);
  console.log('\n' + JSON.stringify({
    ok: failed.length === 0,
    baseUrl: BASE_URL,
    phases: phases.map((item) => ({
      name: item.name,
      ok: item.checks.every((entry) => entry.ok),
      checks: item.checks.map((entry) => entry.name),
    })),
    failed: failed.map((item) => item.name),
  }, null, 2));
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`冒烟失败：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});

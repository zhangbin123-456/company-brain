/**
 * 求职版演示数据 seed（幂等，可重复执行）。
 *
 * 覆盖：
 *  - 管理员账号（环境变量 ADMIN_USERNAME / ADMIN_PASSWORD，复用 identity 预置平台管理员团队）
 *  - 3 个演示账号：demo_zhang（销售团队）、demo_li（产品团队）、demo_wang（注册未选团队 → 默认团队）
 *  - traditional-rag：sales/product 团队 source + 公司 public source
 *  - 覆盖 private/team/company 三档 visibility 的示例文件；其中 2 个保留 awaiting_review 供审核流演示
 *  - graph-rag：3 篇含实体/关系的图谱预置文档（异步抽取）
 *
 * 用法：
 *   bun run scripts/seed-demo-data.ts                     # 仓库根目录（自动加载 .env 或 deploy/compose/.env）
 *   bun run scripts/seed-demo-data.ts --env-file <path>   # 显式指定环境文件
 *   bun run scripts/seed-demo-data.ts --password <pwd>    # 演示账号密码（默认 demo123456）
 *
 * 说明：
 *  - 依赖 traditional-rag / graph-rag HTTP 服务可用；在 Docker 栈容器内执行时自动走容器网络地址。
 *  - 幂等规则：账号（username）/ 团队 source / public source / 文件（上传者 + 文件名）/ 图谱文档（标题）
 *    已存在则跳过；账号团队与计划不符时自动修正（替换语义）。
 *  - 脚本只打印执行摘要，不打印任何密钥或连接串。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  closeIdentityPool,
  createUser,
  ensureAdminUser,
  IdentityError,
  listTeams,
  listUsers,
  updateUserTeam,
  type IdentityUser,
} from '@ff/identity';
import {
  closePlatformPool,
  completeFileIngestion,
  listFiles,
  processFile,
  uploadFile,
  type FileRecord,
  type Visibility,
} from '@ff/platform';
import { callModuleJson } from '@ff/gateway';
import type { UserContext } from '@ff/contracts';

// ---------------------------------------------------------------------------
// 环境加载：白名单键，只补 process.env 缺失项，绝不覆盖容器/进程已有值。
// ---------------------------------------------------------------------------
const SEED_ENV_KEYS = [
  'IDENTITY_DATABASE_URL',
  'PLATFORM_DATABASE_URL',
  'RAG_INTERNAL_TOKEN',
  'TRADITIONAL_RAG_HTTP_URL',
  'GRAPH_RAG_HTTP_URL',
  'ADMIN_USERNAME',
  'ADMIN_PASSWORD',
  'MINERU_API_KEY',
] as const;

function resolveEnvFile(): string | undefined {
  const args = process.argv;
  const eqIndex = args.findIndex((arg) => arg.startsWith('--env-file='));
  if (eqIndex >= 0) return args[eqIndex].slice('--env-file='.length);
  const spaceIndex = args.findIndex((arg) => arg === '--env-file');
  if (spaceIndex >= 0 && spaceIndex + 1 < args.length) return args[spaceIndex + 1];
  if (process.env.FF_SEED_ENV_FILE) return process.env.FF_SEED_ENV_FILE;
  const scriptDir = import.meta.dir;
  for (const candidate of [
    join(scriptDir, '..', '.env'),
    join(scriptDir, '..', 'deploy', 'compose', '.env'),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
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
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

// ---------------------------------------------------------------------------
// 类型与配置
// ---------------------------------------------------------------------------
type PlannedFile = {
  name: string;
  visibility: Visibility;
  content: string;
  mime: string;
  /** false = 保留 awaiting_review，供审核流演示 */
  approve: boolean;
};

type SeedResult = {
  action: 'created' | 'skipped' | 'approved' | 'failed' | 'pending';
  detail?: string;
};

const DEMO_PASSWORD = (() => {
  const args = process.argv;
  const eqIndex = args.findIndex((arg) => arg.startsWith('--password='));
  if (eqIndex >= 0) return args[eqIndex].slice('--password='.length);
  const spaceIndex = args.findIndex((arg) => arg === '--password');
  if (spaceIndex >= 0 && spaceIndex + 1 < args.length) return args[spaceIndex + 1];
  return process.env.DEMO_PASSWORD || 'demo123456';
})();

const PROCESSING_TIMEOUT_MS = 300_000; // 单文件最多等 5 分钟（PDF + MinerU 较慢）
const POLL_INTERVAL_MS = 5_000;

const DEMO_ACCOUNTS = [
  { username: 'demo_zhang', teamId: 'sales', label: '销售团队' },
  { username: 'demo_li', teamId: 'product', label: '产品团队' },
  { username: 'demo_wang', teamId: null, label: '默认团队（注册未选团队）' },
] as const;

// 每个账号的示例文件：覆盖三档权限；approve=false 的文件留在审核队列演示审核流。
const FILES_BY_ACCOUNT: Record<string, PlannedFile[]> = {
  demo_zhang: [
    {
      name: '销售部-华东区客户清单.csv',
      visibility: 'team',
      mime: 'text/csv',
      approve: true,
      content: [
        '客户名称,所属行业,负责人,合作状态,年度预算',
        '启明星科技,卫星通信,张伟,续约谈判中,120万',
        '蓝鲸科技,海洋大数据,李娜,已签约,85万',
        '风行网络,短视频,王强,线索跟进中,60万',
        '辰星智能,智能驾驶,赵岩,初次接触,200万',
      ].join('\n'),
    },
    {
      name: '销售部-Q3复盘报告.md',
      visibility: 'team',
      mime: 'text/markdown',
      approve: true,
      content: `# 销售部 Q3 复盘报告

## 目标完成
- 华东区签约 320 万，完成率 106%；重点行业是卫星通信与海洋大数据。
- 启明星科技进入续约谈判，预计续约金额 120 万/年。

## 风险
- 蓝鲸科技合同明年 2 月到期，续约条款需在 12 月前敲定，主要阻力是价格。

## 下一步
- 集中跟进短视频行业线索，优先推进风行网络的算力采购联合议价。
`,
    },
    {
      name: '张-个人拜访笔记.txt',
      visibility: 'private',
      mime: 'text/plain',
      approve: true,
      content: `个人拜访笔记（demo_zhang）
- 11/20 拜访启明星科技：对方 CIO 关注数据安全审计能力。
- 11/27 与蓝鲸科技电话会：续约最大阻力是价格，建议捆绑知识库用量折扣。
- 个人 TODO：整理卫星通信行业案例给售前同事。
`,
    },
    {
      name: '公司-差旅报销制度.md',
      visibility: 'company',
      mime: 'text/markdown',
      approve: true,
      content: `# 差旅报销制度（全公司适用）

## 住宿标准
- 一线城市：单晚不超过 600 元；二线城市：不超过 450 元。
- 超标部分需部门负责人事前审批。

## 交通
- 高铁二等座实报实销；机票需提前 3 个工作日申请。

## 报销流程
- 出差结束后 10 个工作日内提交，附发票与行程单。
`,
    },
    {
      name: '销售部-重点客户线索.txt',
      visibility: 'team',
      mime: 'text/plain',
      approve: false,
      content: `重点客户线索（待管理员审核）
- 辰星智能：智能驾驶赛道，预算约 200 万，决策链以 CTO 为主。
- 云帆数据：数据中台替换项目，预算 150 万，预计 12 月招标。
`,
    },
  ],
  demo_li: [
    {
      name: '产品部-竞品分析周报.md',
      visibility: 'team',
      mime: 'text/markdown',
      approve: true,
      content: `# 产品部竞品分析周报

## 本周结论
- 企业知识库赛道头部产品普遍支持混合检索；我们的表格问答是差异化点。
- 竞品 A 的权限模型只到「空间」粒度，缺少文档级团队隔离。

## 建议
- 优先补齐 CSV 结构化问答的演示场景，突出审核流与三档权限。
`,
    },
    {
      name: '李-个人调研笔记.txt',
      visibility: 'private',
      mime: 'text/plain',
      approve: true,
      content: `个人调研笔记（demo_li）
- 用户访谈记录：客户最关心「答案能不能追溯到原文」。
- 灵感：把审核驳回原因做成产品内的学习样本。
`,
    },
    {
      name: '产品部-需求评审纪要.md',
      visibility: 'team',
      mime: 'text/markdown',
      approve: false,
      content: `# 产品部需求评审纪要（待审核）

## 评审结论
- FR-101 三档权限上传：通过，按上传时团队定格归属。
- FR-102 审核驳回原因展示：通过，需支持二次上传。
- FR-103 图谱链路证据：待补充 Neo4j 路径展示细节。
`,
    },
  ],
  demo_wang: [
    {
      name: '王-个人知识笔记.md',
      visibility: 'private',
      mime: 'text/markdown',
      approve: true,
      content: `# 新人知识笔记（demo_wang）
- 报销流程：出差后 10 个工作日内提交。
- 文件上传后需管理员审核通过才能被检索。
- 团队文件只对本团队成员可见。
`,
    },
    {
      name: '王-新人入职指引.md',
      visibility: 'company',
      mime: 'text/markdown',
      approve: true,
      content: `# 新人入职指引（全公司适用）

## 账号与团队
- 注册时可选团队；未选择时进入默认团队。
- 团队变更由管理员在后台操作，替换后立即生效。

## 知识上传
- 上传资料需选择可见范围：仅自己 / 团队 / 全公司。
- 管理员审核通过后，资料才能在问答中被检索到。
`,
    },
  ],
};

const PDF_PLAN: PlannedFile = {
  name: '公司-员工手册.pdf',
  visibility: 'company',
  mime: 'application/pdf',
  approve: true,
  content: `公司员工手册（全公司适用）
第一条 考勤：工作日 9:00-18:00，弹性半小时。
第二条 假期：年假 10 天起，入职满一年加 2 天。
第三条 信息安全：内部资料按可见范围分享，禁止外发客户数据。`,
};

// graph-rag 预置图谱文档（含实体/关系，异步抽取）。
const GRAPH_DOCS_BY_ACCOUNT: Record<string, Array<{ title: string; text: string }>> = {
  demo_zhang: [
    {
      title: '客户档案-启明星科技',
      text: '启明星科技是一家卫星通信公司，创始人是陈启明，核心团队包括首席科学家林望。启明星科技采购了我们的企业知识中台，由销售负责人张伟跟进，当前处于续约谈判阶段，年度预算约 120 万元。蓝鲸科技与启明星科技在导航领域有合作。',
    },
    {
      title: '客户档案-蓝鲸科技',
      text: '蓝鲸科技专注海洋大数据，董事长是苏蓝，技术负责人是钱深。蓝鲸科技是我们的已签约客户，合同将于明年 2 月到期，续约主要阻力是价格。蓝鲸科技与启明星科技在导航领域有技术合作。',
    },
  ],
  demo_li: [
    {
      title: '行业观察-企业知识中台竞品',
      text: '企业知识中台赛道的主要竞品包括知海和数舟。知海主打混合检索但权限只到空间粒度；数舟在表格问答上较弱。我们的差异化是文档级三档权限隔离与管理员审核流。产品负责人是赵敏。',
    },
  ],
};

// ---------------------------------------------------------------------------
// 工具函数
// ---------------------------------------------------------------------------
type ModuleResult = Awaited<ReturnType<typeof callModuleJson>>;

function toUserContext(user: IdentityUser): UserContext {
  return {
    userId: user.id,
    username: user.username,
    isAdmin: user.isAdmin,
    organizationId: user.organizationId,
    teamIds: user.teamIds,
  };
}

async function callModule(moduleId: 'traditional-rag' | 'graph-rag', user: UserContext, request: {
  method: string;
  path: string;
  body?: unknown;
}): Promise<ModuleResult> {
  return callModuleJson(moduleId, { method: request.method, path: request.path, user, body: request.body });
}

function moduleError(response: ModuleResult): string | undefined {
  if (response.status < 400) return undefined;
  const body = response.body as { message?: unknown } | null;
  return body && typeof body.message === 'string' ? body.message : `模块 HTTP ${response.status}`;
}

// 查询模块侧文档状态（与 waitForModuleDocument 共用同一 GET）。
async function getModuleDocumentStatus(adminCtx: UserContext, documentId: string): Promise<string> {
  const response = await callModule('traditional-rag', adminCtx, {
    method: 'GET',
    path: `/traditional/documents/${documentId}`,
  });
  return ((response.body as any)?.document?.status as string | undefined) ?? 'unknown';
}

// 等待模块文档完成解析进入 awaiting_review（或失败/超时）。
async function waitForModuleDocument(adminCtx: UserContext, documentId: string): Promise<'awaiting_review' | 'failed' | 'timeout' | 'unknown'> {
  const deadline = Date.now() + PROCESSING_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const status = await getModuleDocumentStatus(adminCtx, documentId);
    if (status === 'awaiting_review' || status === 'ready') return 'awaiting_review';
    if (status === 'failed' || status === 'rejected' || status === 'archived') return 'failed';
    await Bun.sleep(POLL_INTERVAL_MS);
  }
  return 'timeout';
}

// 最小 CJK PDF（UniGB-UCS2-H + UTF-16BE hex string），供 MinerU OCR 提取。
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

// ---------------------------------------------------------------------------
// 各阶段实现
// ---------------------------------------------------------------------------
const errors: string[] = [];
const pendingReview: string[] = [];

async function seedAdmin(): Promise<IdentityUser> {
  const username = process.env.ADMIN_USERNAME || 'admin';
  const password = process.env.ADMIN_PASSWORD;
  if (!password) {
    throw new Error('缺少 ADMIN_PASSWORD（环境变量或 --env-file 指向的文件）');
  }
  const existing = (await listUsers()).find((user) => user.username === username && user.isAdmin);
  if (existing) {
    console.log(`[admin] ${username} 已存在，跳过`);
    return existing;
  }
  const admin = await ensureAdminUser({ username, password });
  console.log(`[admin] ${username} 已创建`);
  return admin;
}

async function seedTeamSources(adminCtx: UserContext): Promise<void> {
  const teams = await listTeams();
  for (const team of teams.filter((entry) => entry.id === 'sales' || entry.id === 'product')) {
    const response = await callModule('traditional-rag', adminCtx, {
      method: 'POST',
      path: `/internal/team-sources/${team.id}`,
      body: { team_name: team.name },
    });
    const error = moduleError(response);
    if (error) {
      errors.push(`团队 source ${team.id} 创建失败：${error}`);
      continue;
    }
    const created = (response.body as any)?.source?.created_by === 'system' || (response.body as any)?.source?.id === `team-${team.id}`;
    console.log(`[team-source] team-${team.id}（${team.name}）${created ? '已就绪' : '已就绪（幂等）'}`);
  }
}

async function seedPublicSource(adminCtx: UserContext): Promise<void> {
  const listResponse = await callModule('traditional-rag', adminCtx, {
    method: 'GET',
    path: '/traditional/sources',
  });
  const listError = moduleError(listResponse);
  if (listError) {
    errors.push(`读取 traditional-rag sources 失败：${listError}`);
    return;
  }
  const sources = (listResponse.body as any)?.sources ?? [];
  const existing = sources.find((source: any) => source.kind === 'public');
  if (existing) {
    console.log(`[public-source] ${existing.name ?? existing.id} 已存在，跳过`);
    return;
  }
  const createResponse = await callModule('traditional-rag', adminCtx, {
    method: 'POST',
    path: '/traditional/sources',
    body: { name: '公司知识库', kind: 'public', description: '全公司共享的知识空间' },
  });
  const createError = moduleError(createResponse);
  if (createError) {
    errors.push(`public source 创建失败：${createError}`);
    return;
  }
  console.log('[public-source] 公司知识库 已创建');
}

async function seedUsers(): Promise<Map<string, IdentityUser>> {
  const users = new Map<string, IdentityUser>();
  const existingByUsername = new Map((await listUsers()).map((user) => [user.username, user]));

  for (const account of DEMO_ACCOUNTS) {
    const existing = existingByUsername.get(account.username);
    if (existing) {
      if (!account.teamId) {
        console.log(`[account] ${account.username} 已存在（${account.label}），跳过`);
        users.set(account.username, existing);
        continue;
      }
      const currentTeamId = existing.teamIds[0];
      if (currentTeamId !== account.teamId) {
        const fixed = await updateUserTeam(existing.id, account.teamId);
        console.log(`[account] ${account.username} 已存在，团队已修正为 ${account.label}`);
        users.set(account.username, fixed);
      } else {
        console.log(`[account] ${account.username} 已存在（${account.label}），跳过`);
        users.set(account.username, existing);
      }
      continue;
    }
    try {
      const created = await createUser({
        username: account.username,
        password: DEMO_PASSWORD,
        isAdmin: false,
        teamId: account.teamId ?? undefined,
      });
      console.log(`[account] ${account.username} 已创建（${account.label}）`);
      users.set(account.username, created);
    } catch (error) {
      if (error instanceof IdentityError && error.code === 'username_taken') {
        console.log(`[account] ${account.username} 已存在，跳过`);
      } else {
        errors.push(`账号 ${account.username} 创建失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  return users;
}

async function seedFiles(admin: IdentityUser, users: Map<string, IdentityUser>): Promise<void> {
  const adminCtx = toUserContext(admin);

  for (const account of DEMO_ACCOUNTS) {
    const user = users.get(account.username);
    if (!user) continue;
    const ctx = toUserContext(user);
    const planned = [...(FILES_BY_ACCOUNT[account.username] ?? [])];

    if (account.username === 'demo_zhang' && process.env.MINERU_API_KEY) {
      planned.push(PDF_PLAN);
    } else if (account.username === 'demo_zhang') {
      console.log('[file] 未配置 MINERU_API_KEY，跳过 PDF 示例（公司-员工手册.pdf）');
    }

    for (const plan of planned) {
      const existing = (await listFiles(ctx)).find(
        (file) => file.name === plan.name && file.uploadedByUserId === user.id,
      );
      if (existing && existing.reviewStatus !== 'awaiting_review') {
        console.log(`[file] ${account.username}/${plan.name}（${plan.visibility}）已存在（${existing.reviewStatus}），跳过`);
        continue;
      }

      let record: FileRecord | undefined = existing;
      if (!record) {
        const bytes: Uint8Array<ArrayBuffer> =
          plan.mime === 'application/pdf'
            ? buildSimplePdfBytes(plan.content)
            : new TextEncoder().encode(plan.content);
        const file = new File([bytes], plan.name, { type: plan.mime });
        record = await uploadFile(ctx, file, plan.visibility);
        console.log(`[file] ${account.username}/${plan.name}（${plan.visibility}）已上传，等待解析...`);
      }

      // 12-10 管线重构后上传为延迟处理（defer_processing=true）：解析必须经管理员管线
      // 触发 POST /traditional/documents/{id}/process，否则文档永远停在 uploaded、轮询必然超时。
      const moduleStatus = await getModuleDocumentStatus(adminCtx, record.moduleDocumentId!);
      if (moduleStatus === 'uploaded') {
        await processFile(adminCtx, record.id, { engine: 'traditional' });
        console.log(`[file] ${account.username}/${plan.name} 已触发解析入库`);
      } else if (moduleStatus === 'failed' || moduleStatus === 'rejected' || moduleStatus === 'archived') {
        errors.push(`文件 ${plan.name} 模块解析失败：${moduleStatus}（${record.moduleDocumentId}）`);
        continue;
      }

      const status = await waitForModuleDocument(adminCtx, record.moduleDocumentId!);
      if (status !== 'awaiting_review') {
        errors.push(`文件 ${plan.name} 模块解析未完成：${status}（${record.moduleDocumentId}）`);
        continue;
      }

      if (!plan.approve) {
        pendingReview.push(`${account.username}/${plan.name}`);
        console.log(`[file] ${account.username}/${plan.name} 待审核（保留演示审核流）`);
        continue;
      }

      // 走管线页同款入库链路（completeFileIngestion）：登记 module reference + 审核归位一体，
      // 保证 seed 文件在全局问答检索中可见（reviewFile 直批不登记 ref，会检索不到）。
      const approved = await completeFileIngestion(adminCtx, record.id);
      if (approved.reviewStatus !== 'ready') {
        errors.push(`文件 ${plan.name} 入库未生效：${approved.reviewStatus}`);
        continue;
      }
      console.log(`[file] ${account.username}/${plan.name} 已入库归位（${plan.visibility}）`);
    }
  }
}

async function seedGraphDocuments(users: Map<string, IdentityUser>): Promise<void> {
  for (const [username, docs] of Object.entries(GRAPH_DOCS_BY_ACCOUNT)) {
    const user = users.get(username);
    if (!user) continue;
    const ctx = toUserContext(user);

    const initResponse = await callModule('graph-rag', ctx, {
      method: 'POST',
      path: '/internal/users/default-source',
      body: {},
    });
    const initError = moduleError(initResponse);
    if (initError) {
      errors.push(`图谱 source 初始化失败（${username}）：${initError}`);
      continue;
    }
    const sourceId = (initResponse.body as any)?.source?.id as string | undefined;
    if (!sourceId) {
      errors.push(`图谱 source 初始化失败（${username}）：未返回 source id`);
      continue;
    }

    const listResponse = await callModule('graph-rag', ctx, {
      method: 'GET',
      path: `/graph/documents?source_id=${encodeURIComponent(sourceId)}`,
    });
    const existingNames = new Set(
      ((listResponse.body as any)?.documents ?? []).map((doc: any) => doc.original_filename as string),
    );

    for (const doc of docs) {
      if (existingNames.has(doc.title)) {
        console.log(`[graph] ${username}/${doc.title} 已存在，跳过`);
        continue;
      }
      const createResponse = await callModule('graph-rag', ctx, {
        method: 'POST',
        path: '/graph/documents/text',
        body: { source_id: sourceId, title: doc.title, text: doc.text },
      });
      const createError = moduleError(createResponse);
      if (createError) {
        errors.push(`图谱文档 ${doc.title} 创建失败：${createError}`);
        continue;
      }
      const documentId = (createResponse.body as any)?.document?.id ?? 'unknown';
      console.log(`[graph] ${username}/${doc.title} 已创建（${documentId}，异步抽取中）`);
    }
  }
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------
async function main() {
  const envFile = resolveEnvFile();
  if (envFile) {
    loadEnvFile(envFile);
    console.log(`[env] 使用环境文件：${envFile}`);
  } else {
    console.log('[env] 未找到 .env / deploy/compose/.env，仅使用进程环境变量');
  }

  for (const key of ['IDENTITY_DATABASE_URL', 'PLATFORM_DATABASE_URL', 'RAG_INTERNAL_TOKEN'] as const) {
    if (!process.env[key]) {
      throw new Error(`缺少 ${key}（环境变量或 --env-file 指向的文件）`);
    }
  }

  const admin = await seedAdmin();
  const adminCtx = toUserContext(admin);

  await seedTeamSources(adminCtx);
  await seedPublicSource(adminCtx);
  const users = await seedUsers();
  await seedFiles(admin, users);
  await seedGraphDocuments(users);

  console.log(JSON.stringify({
    ok: errors.length === 0,
    admin: admin.username,
    accounts: DEMO_ACCOUNTS.map((account) => ({
      username: account.username,
      team: account.teamId ?? 'default-team（注册未选团队）',
    })),
    pendingReview,
    graphDocuments: Object.values(GRAPH_DOCS_BY_ACCOUNT).flat().map((doc) => doc.title),
    errors,
  }, null, 2));

  if (errors.length > 0) {
    console.error(`seed 完成，但有 ${errors.length} 个问题（见上方 errors）`);
    process.exitCode = 1;
  } else {
    console.log('seed 完成：演示数据就绪；审核队列含待审文件，可用 admin 登录 /admin/review 演示审核流。');
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeIdentityPool().catch(() => undefined);
    await closePlatformPool().catch(() => undefined);
  });

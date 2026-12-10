// 临时探针：验证文件预览三层链路（验证后删除，勿提交）。
// 自造数据：上传新文件（写入新存储）→ 各身份预览 → 驳回 → 预览 → 越权负例。
import { readFileSync } from 'node:fs';

const BASE = 'http://127.0.0.1:3000/api/platform';
const RUN_ID = Date.now();

function loadEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (!line.includes('=') || line.trim().startsWith('#')) continue;
    const i = line.indexOf('=');
    const key = line.slice(0, i).trim();
    const value = line.slice(i + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

const env = loadEnvFile('deploy/compose/.env');

async function login(username: string, password: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const body = (await response.json()) as { token?: string; message?: string };
    if (response.ok && body.token) return body.token;
    if (attempt >= 5) throw new Error(`登录失败 ${username}: ${body.message}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

async function apiGet<T>(path: string, token: string): Promise<{ status: number; body: T }> {
  const response = await fetch(`${BASE}${path}`, { headers: { authorization: `Bearer ${token}` } });
  const text = await response.text();
  let body: T;
  try {
    body = JSON.parse(text) as T;
  } catch {
    body = text as unknown as T;
  }
  return { status: response.status, body };
}

let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failed++;
}

type FileRow = {
  id: string;
  name: string;
  mime_type: string | null;
  visibility: 'private' | 'team' | 'company';
  review_status: 'awaiting_review' | 'ready' | 'rejected';
  uploaded_by_user_id: string;
  uploaded_by_username: string;
};

const adminToken = await login('admin', env.ADMIN_PASSWORD);
const zhangToken = await login('demo_zhang', 'demo123456');
const liToken = await login('demo_li', 'demo123456');

// 1. demo_zhang 上传私有 txt（写入全新存储，避开容器重建丢存储的旧文件）
const marker = `预览探针-${RUN_ID}-千里之行始于足下`;
const content = new Blob([`# ${marker}\n\n预览内容验证段落：不积跬步无以至千里。`], { type: 'text/plain' });
const form = new FormData();
form.set('file', new File([content], `预览探针-${RUN_ID}.txt`, { type: 'text/plain' }));
form.set('visibility', 'private');
const uploadResponse = await fetch(`${BASE}/files`, {
  method: 'POST',
  headers: { authorization: `Bearer ${zhangToken}` },
  body: form,
});
const uploadBody = (await uploadResponse.json()) as { file?: FileRow; message?: string };
const uploaded = uploadBody.file;
check('上传私有 txt（awaiting_review）', uploadResponse.status === 201 && !!uploaded, `status=${uploadResponse.status}`);
if (!uploaded) {
  console.log(uploadBody.message ?? '上传失败');
  process.exit(1);
}

// 2. owner 预览 awaiting_review 文件（原始字节）
const ownerPreview = await apiGet<string>(`/files/${encodeURIComponent(uploaded.id)}/preview`, zhangToken);
check(
  'owner 预览待审文件原始内容',
  ownerPreview.status === 200 && typeof ownerPreview.body === 'string' && ownerPreview.body.includes('不积跬步无以至千里'),
  `status=${ownerPreview.status}`,
);

// 3. admin 预览任意文件
const adminPreview = await apiGet<string>(`/files/${encodeURIComponent(uploaded.id)}/preview`, adminToken);
check('admin 预览待审文件', adminPreview.status === 200, `status=${adminPreview.status}`);

// 4. 越权负例：demo_li 预览 demo_zhang 私有文件 → 403
const denied = await apiGet<{ message?: string }>(`/files/${encodeURIComponent(uploaded.id)}/preview`, liToken);
check('跨用户 private 预览 → 403', denied.status === 403, `status=${denied.status} message=${denied.body?.message ?? ''}`);

// 5. admin 驳回 → owner 预览已驳回文件（含驳回原因场景）
// 模块仅允许 awaiting_review 状态流转，文件仍在处理时返回 502 → 重试直到成功。
let rejected = false;
let lastRejectBody: { message?: string } = {};
for (let attempt = 0; attempt < 30 && !rejected; attempt++) {
  const rejectResponse = await fetch(`${BASE}/files/${encodeURIComponent(uploaded.id)}/review`, {
    method: 'POST',
    headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'reject', note: '探针驳回：验证已驳回文件可预览' }),
  });
  lastRejectBody = (await rejectResponse.json()) as { message?: string };
  const list = await apiGet<{ files: FileRow[] }>('/files', adminToken);
  const row = list.body.files.find((f) => f.id === uploaded.id);
  if (rejectResponse.ok && row?.review_status === 'rejected') {
    rejected = true;
    break;
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
check('驳回文件', rejected, rejected ? '' : `仍未驳回: ${lastRejectBody.message ?? ''}`);
const rejectedOwnerPreview = await apiGet<string>(`/files/${encodeURIComponent(uploaded.id)}/preview`, zhangToken);
check(
  'owner 预览已驳回文件（仍可读）',
  rejectedOwnerPreview.status === 200 && typeof rejectedOwnerPreview.body === 'string' && rejectedOwnerPreview.body.includes(marker.split('-')[2]),
  `status=${rejectedOwnerPreview.status}`,
);

// 6. parsed 模式（docx/xlsx 用 DB 中 chunks，不受容器存储影响）
const docxList = await apiGet<{ files: FileRow[] }>('/files', adminToken);
const docx = docxList.body.files.find((f) => /\.docx$/i.test(f.name));
if (docx) {
  const parsed = await apiGet<{ preview?: { chunks?: { text: string }[] } }>(
    `/files/${encodeURIComponent(docx.id)}/preview?parsed=1`,
    adminToken,
  );
  const chunks = parsed.body?.preview?.chunks ?? [];
  check(`parsed 预览 ${docx.name}`, parsed.status === 200 && chunks.length > 0 && chunks.some((c) => c.text.length > 0), `chunks=${chunks.length}`);
} else {
  check('parsed 预览 docx', false, '列表无 docx 文件');
}

// 7. 未登录 → 401
const anonymous = await fetch(`${BASE}/files/x/preview`);
check('未登录预览 → 401', anonymous.status === 401, `status=${anonymous.status}`);

console.log(failed === 0 ? '\n预览探针全部通过' : `\n${failed} 项失败`);
process.exit(failed === 0 ? 0 : 1);

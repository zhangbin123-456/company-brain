import { Hono } from 'hono';
import {
  PlatformError,
  completeFileIngestion,
  listFiles,
  previewFile,
  previewFileParsed,
  processFile,
  reviewFile,
  uploadFile,
} from '@ff/platform';
import type { Visibility } from '@ff/platform';
import { protectedRoute } from '../lib/route';
import { handleError } from '../lib/errors';
import { toPublicFile } from '../lib/serializers';

// 文件库路由：三档权限上传 + 审核。
export const filesRouter = new Hono();

filesRouter.post(
  '/files',
  protectedRoute('上传文件失败', async (c, ctx) => {
    const form = await c.req.formData();
    const file = form.get('file');
    const visibility = form.get('visibility');
    if (!(file instanceof File)) {
      throw new PlatformError('缺少 file 字段或类型不合法', 'invalid_input');
    }
    if (typeof visibility !== 'string') {
      throw new PlatformError('缺少 visibility 字段', 'invalid_input');
    }
    const record = await uploadFile(ctx, file, visibility as Visibility);
    return c.json({ file: toPublicFile(record) }, 201);
  }),
);

filesRouter.get(
  '/files',
  protectedRoute('读取文件列表失败', async (c, ctx) => {
    const files = await listFiles(ctx);
    return c.json({ files: files.map(toPublicFile) });
  }),
);

// GET /files/:id/preview — 预览文件内容。
// 默认返回原始文件二进制（md/txt/csv/pdf 直接可展示）；?parsed=1 返回 docx/xlsx 解析内容 JSON。
filesRouter.get(
  '/files/:id/preview',
  protectedRoute('预览文件失败', async (c, ctx) => {
    const fileId = c.req.param('id');
    if (!fileId) {
      throw new PlatformError('文件 id 路径参数缺失', 'invalid_input');
    }
    if (c.req.query('parsed') === '1') {
      return c.json({ preview: await previewFileParsed(ctx, fileId) });
    }
    return await previewFile(ctx, fileId);
  }),
);

filesRouter.post(
  '/files/:id/review',
  protectedRoute('审核文件失败', async (c, ctx) => {
    if (!ctx.isAdmin) {
      return c.json({ error: 'forbidden', message: '仅管理员可审核文件' }, 403);
    }
    const fileId = c.req.param('id');
    if (!fileId) {
      throw new PlatformError('文件 id 路径参数缺失', 'invalid_input');
    }
    const body = await c.req.json().catch(() => {
      throw new PlatformError('请求体必须是有效 JSON', 'invalid_input');
    });
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new PlatformError('请求体必须是 JSON 对象', 'invalid_input');
    }
    const { action, note } = body as Record<string, unknown>;
    if (action !== 'approve' && action !== 'reject') {
      throw new PlatformError('action 必须是 approve 或 reject', 'invalid_input');
    }
    if (note !== undefined && note !== null && typeof note !== 'string') {
      throw new PlatformError('note 必须是字符串', 'invalid_input');
    }
    const record = await reviewFile(ctx, fileId, action, note ?? undefined);
    return c.json({ file: toPublicFile(record) });
  }),
);

// POST /files/:id/process — 管线页入库触发（选引擎/配参数后开始处理）。
filesRouter.post(
  '/files/:id/process',
  protectedRoute('提交入库处理失败', async (c, ctx) => {
    if (!ctx.isAdmin) {
      return c.json({ error: 'forbidden', message: '仅管理员可执行入库' }, 403);
    }
    const fileId = c.req.param('id');
    if (!fileId) {
      throw new PlatformError('文件 id 路径参数缺失', 'invalid_input');
    }
    const body = await c.req.json().catch(() => {
      throw new PlatformError('请求体必须是有效 JSON', 'invalid_input');
    });
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new PlatformError('请求体必须是 JSON 对象', 'invalid_input');
    }
    const { engine, chunkSize, chunkOverlap, topK, minScore, refusalPolicy } = body as Record<string, unknown>;
    if (engine !== 'traditional' && engine !== 'graph') {
      throw new PlatformError('engine 必须是 traditional 或 graph', 'invalid_input');
    }
    if (chunkSize !== undefined && chunkSize !== null && (typeof chunkSize !== 'number' || chunkSize < 300 || chunkSize > 1600)) {
      throw new PlatformError('chunkSize 必须是 300-1600 的数字', 'invalid_input');
    }
    if (chunkOverlap !== undefined && chunkOverlap !== null && (typeof chunkOverlap !== 'number' || chunkOverlap < 0 || chunkOverlap > 300)) {
      throw new PlatformError('chunkOverlap 必须是 0-300 的数字', 'invalid_input');
    }
    if (topK !== undefined && topK !== null && (typeof topK !== 'number' || topK < 1 || topK > 30)) {
      throw new PlatformError('topK 必须是 1-30 的数字', 'invalid_input');
    }
    if (minScore !== undefined && minScore !== null && (typeof minScore !== 'number' || minScore < 0 || minScore > 1)) {
      throw new PlatformError('minScore 必须是 0-1 的数字', 'invalid_input');
    }
    if (refusalPolicy !== undefined && refusalPolicy !== null && typeof refusalPolicy !== 'string') {
      throw new PlatformError('refusalPolicy 必须是字符串', 'invalid_input');
    }
    const result = await processFile(ctx, fileId, {
      engine,
      chunkSize: typeof chunkSize === 'number' ? chunkSize : undefined,
      chunkOverlap: typeof chunkOverlap === 'number' ? chunkOverlap : undefined,
      topK: typeof topK === 'number' ? topK : undefined,
      minScore: typeof minScore === 'number' ? minScore : undefined,
      refusalPolicy: typeof refusalPolicy === 'string' ? refusalPolicy : undefined,
    });
    return c.json({ result });
  }),
);

// POST /files/:id/complete — 处理进度完成后归位入库（traditional 走审核归位；graph 直接 ready）。
filesRouter.post(
  '/files/:id/complete',
  protectedRoute('完成入库失败', async (c, ctx) => {
    if (!ctx.isAdmin) {
      return c.json({ error: 'forbidden', message: '仅管理员可完成入库' }, 403);
    }
    const fileId = c.req.param('id');
    if (!fileId) {
      throw new PlatformError('文件 id 路径参数缺失', 'invalid_input');
    }
    const record = await completeFileIngestion(ctx, fileId);
    return c.json({ file: toPublicFile(record) });
  }),
);

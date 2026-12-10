import { Hono } from 'hono';
import { PlatformError, listFiles, previewFile, previewFileParsed, reviewFile, uploadFile } from '@ff/platform';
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

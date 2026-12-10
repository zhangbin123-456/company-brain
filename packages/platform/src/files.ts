import { randomUUID } from 'node:crypto';
import type { ModuleId, UserContext } from '@ff/contracts';
import { callModuleJson, callModuleRaw } from '@ff/gateway';
import { getPlatformPool } from './db';
import type { Visibility } from './types';

// 文件库领域：三档权限上传 + 审核转发。
// 真值在平台库 portfolio_files 表；模块内 document 状态由 review_document 自治同步。

export type FileReviewStatus = 'awaiting_review' | 'ready' | 'rejected';

export type FileRecord = {
  id: string;
  name: string;
  sizeBytes: number;
  mimeType: string | null;
  visibility: Visibility;
  teamId: string | null;
  reviewStatus: FileReviewStatus;
  rejectReason: string | null;
  uploadedByUserId: string;
  uploadedByUsername: string;
  moduleDocumentId: string | null;
  moduleSourceId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type PlatformErrorCode =
  | 'invalid_input'
  | 'no_team'
  | 'not_found'
  | 'forbidden'
  | 'public_source_missing'
  | 'module_error';

export class PlatformError extends Error {
  constructor(
    message: string,
    public readonly code: PlatformErrorCode,
  ) {
    super(message);
    this.name = 'PlatformError';
  }
}

type ModuleCaller = <T = unknown>(
  moduleId: ModuleId,
  request: Parameters<typeof callModuleJson>[1],
) => Promise<{ status: number; body: T; headers: Record<string, string> }>;

type ModuleRawCaller = (
  moduleId: ModuleId,
  request: Parameters<typeof callModuleRaw>[1],
) => Promise<Response>;

let moduleCaller: ModuleCaller = callModuleJson;
let moduleRawCaller: ModuleRawCaller = callModuleRaw;

// 测试辅助：注入 fake 模块 HTTP caller（bun test 不依赖真实模块服务）。
export function setFileModuleCallerForTesting(caller: ModuleCaller | undefined): void {
  if (caller) moduleCaller = caller;
}

export function setFileModuleRawCallerForTesting(caller: ModuleRawCaller | undefined): void {
  if (caller) moduleRawCaller = caller;
}

function mapFileRow(row: any): FileRecord {
  return {
    id: row.id,
    name: row.name,
    sizeBytes: Number(row.size_bytes),
    mimeType: row.mime_type ?? null,
    visibility: row.visibility,
    teamId: row.team_id ?? null,
    reviewStatus: row.review_status,
    rejectReason: row.reject_reason ?? null,
    uploadedByUserId: row.uploaded_by_user_id,
    uploadedByUsername: row.uploaded_by_username,
    moduleDocumentId: row.module_document_id ?? null,
    moduleSourceId: row.module_source_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const FILE_SELECT_COLUMNS = `
  id, name, size_bytes, mime_type, visibility, team_id, review_status, reject_reason,
  uploaded_by_user_id, uploaded_by_username, module_document_id, module_source_id,
  created_at, updated_at
`;

function assertValidVisibility(visibility: unknown): asserts visibility is Visibility {
  if (visibility !== 'private' && visibility !== 'team' && visibility !== 'company') {
    throw new PlatformError('visibility 必须是 private/team/company 之一', 'invalid_input');
  }
}

function assertModuleOk(response: { status: number; body: unknown }): void {
  if (response.status >= 400) {
    const body = response.body as { message?: unknown } | null;
    const message = body && typeof body.message === 'string' ? body.message : '模块服务返回错误';
    throw new PlatformError(message, 'module_error');
  }
}

async function ensureDefaultPrivateSource(user: UserContext): Promise<string> {
  const response = await moduleCaller('traditional-rag', {
    method: 'POST',
    path: '/internal/users/default-source',
    user,
    body: {},
  });
  assertModuleOk(response);
  const source = (response.body as any)?.source;
  if (!source || typeof source.id !== 'string') {
    throw new PlatformError('模块未返回默认私有 source', 'module_error');
  }
  return source.id;
}

/**
 * 上传文件并登记待审。
 *
 * team 档自动取用户当前团队（单团队语义，teamIds[0]）；未加入团队时报 no_team。
 * 文件先转发到用户的 private source（awaiting_review，检索不可见），审核通过时归位。
 */
export async function uploadFile(
  user: UserContext,
  file: File | Blob,
  visibility: Visibility,
): Promise<FileRecord> {
  assertValidVisibility(visibility);
  const fileName = file instanceof File ? file.name : 'upload.bin';
  if (!fileName) {
    throw new PlatformError('文件名不能为空', 'invalid_input');
  }
  let teamId: string | null = null;
  if (visibility === 'team') {
    teamId = user.teamIds?.[0] ?? null;
    if (!teamId) {
      throw new PlatformError('加入团队后才能上传团队可见文件', 'no_team');
    }
  }

  const sourceId = await ensureDefaultPrivateSource(user);
  const form = new FormData();
  form.append('source_id', sourceId);
  form.append('file', file, fileName);
  const uploadResponse = await moduleCaller('traditional-rag', {
    method: 'POST',
    path: '/traditional/documents',
    user,
    rawBody: form,
  });
  assertModuleOk(uploadResponse);
  const documentId = (uploadResponse.body as any)?.document?.id;
  if (!documentId || typeof documentId !== 'string') {
    throw new PlatformError('模块未返回 document id', 'module_error');
  }

  const id = randomUUID();
  const pool = getPlatformPool();
  const result = await pool.query(
    `
      INSERT INTO portfolio_files (
        id, name, size_bytes, mime_type, visibility, team_id, review_status, reject_reason,
        uploaded_by_user_id, uploaded_by_username, module_document_id, module_source_id
      )
      VALUES ($1, $2, $3, $4, $5, $6, 'awaiting_review', NULL, $7, $8, $9, $10)
      RETURNING ${FILE_SELECT_COLUMNS}
    `,
    [
      id,
      fileName,
      file.size,
      file.type || null,
      visibility,
      teamId,
      user.userId,
      user.username,
      documentId,
      sourceId,
    ],
  );
  return mapFileRow(result.rows[0]);
}

/**
 * 文件列表（按用户权限过滤）。
 *
 * admin 全见；owner 可见自己的全部状态；company/team 文件仅 ready 后对
 * 范围内用户可见（待审文件不泄露给非 owner，检索层另有模块过滤兜底）。
 */
export async function listFiles(user: UserContext): Promise<FileRecord[]> {
  const pool = getPlatformPool();
  const result = await pool.query(
    `
      SELECT ${FILE_SELECT_COLUMNS}
      FROM portfolio_files
      WHERE $1 = TRUE
         OR uploaded_by_user_id = $2
         OR (visibility = 'company' AND review_status = 'ready')
         OR (visibility = 'team' AND review_status = 'ready' AND team_id = ANY($3::TEXT[]))
      ORDER BY created_at DESC
    `,
    [user.isAdmin, user.userId, user.teamIds ?? []],
  );
  return result.rows.map(mapFileRow);
}

async function readFileRow(fileId: string): Promise<FileRecord> {
  const pool = getPlatformPool();
  const result = await pool.query(
    `
      SELECT ${FILE_SELECT_COLUMNS}
      FROM portfolio_files
      WHERE id = $1
    `,
    [fileId],
  );
  const row = result.rows[0];
  if (!row) {
    throw new PlatformError('文件不存在', 'not_found');
  }
  return mapFileRow(row);
}

async function resolvePublicSource(admin: UserContext): Promise<string> {
  const response = await moduleCaller('traditional-rag', {
    method: 'GET',
    path: '/traditional/sources',
    user: admin,
  });
  assertModuleOk(response);
  const sources = (response.body as any)?.sources;
  const publicSource = Array.isArray(sources)
    ? sources.find((source: any) => source?.kind === 'public')
    : undefined;
  if (!publicSource || typeof publicSource.id !== 'string') {
    throw new PlatformError('公司公共知识空间尚未创建，请先创建 public source', 'public_source_missing');
  }
  return publicSource.id;
}

async function ensureTeamSource(admin: UserContext, teamId: string): Promise<string> {
  const response = await moduleCaller('traditional-rag', {
    method: 'POST',
    path: `/internal/team-sources/${teamId}`,
    user: admin,
    body: { team_name: teamId },
  });
  assertModuleOk(response);
  return `team-${teamId}`;
}

/**
 * 管理员审核文件。
 *
 * approve：按文件记录（上传时定格）的 visibility/team_id 计算归位目标——
 * private → 上传时的 private source；team → 上传时 team_id 对应的 team source；
 * company → public source。归位不随上传者/审核者当前团队漂移（Review Focus #3）。
 * reject：记录原因，文件不可检索。
 */
export async function reviewFile(
  admin: UserContext,
  fileId: string,
  action: 'approve' | 'reject',
  note?: string,
): Promise<FileRecord> {
  if (!admin.isAdmin) {
    throw new PlatformError('仅管理员可审核文件', 'forbidden');
  }
  if (action !== 'approve' && action !== 'reject') {
    throw new PlatformError('action 必须是 approve 或 reject', 'invalid_input');
  }
  if (action === 'reject' && !(note && note.trim())) {
    throw new PlatformError('驳回时必须填写原因', 'invalid_input');
  }
  const file = await readFileRow(fileId);
  if (!file.moduleDocumentId) {
    throw new PlatformError('文件尚未完成解析入库', 'invalid_input');
  }

  let targetSourceId: string | null = null;
  if (action === 'approve') {
    if (file.visibility === 'private') {
      targetSourceId = file.moduleSourceId;
    } else if (file.visibility === 'team') {
      if (!file.teamId) {
        throw new PlatformError('团队文件缺少 team_id，无法归位', 'invalid_input');
      }
      await ensureTeamSource(admin, file.teamId);
      targetSourceId = `team-${file.teamId}`;
    } else {
      targetSourceId = await resolvePublicSource(admin);
    }
  }

  const reviewResponse = await moduleCaller('traditional-rag', {
    method: 'POST',
    path: `/traditional/review/documents/${file.moduleDocumentId}`,
    user: admin,
    body: { action, note: note ?? null, target_source_id: targetSourceId },
  });
  assertModuleOk(reviewResponse);

  const nextStatus = action === 'approve' ? 'ready' : 'rejected';
  const pool = getPlatformPool();
  const result = await pool.query(
    `
      UPDATE portfolio_files
      SET review_status = $1, reject_reason = $2, updated_at = now()
      WHERE id = $3
      RETURNING ${FILE_SELECT_COLUMNS}
    `,
    [nextStatus, action === 'reject' ? note?.trim() ?? null : null, fileId],
  );
  return mapFileRow(result.rows[0]);
}

/**
 * 预览权限与列表权限一致：
 * admin 全见；owner 可见自己全部状态（含 rejected/awaiting_review，驳回文件可回看）；
 * team/company 文件仅 ready 后对范围内用户可见。
 */
function assertCanPreviewFile(user: UserContext, file: FileRecord): void {
  if (user.isAdmin) return;
  if (file.uploadedByUserId === user.userId) return;
  if (file.reviewStatus === 'ready' && file.visibility === 'company') return;
  if (
    file.reviewStatus === 'ready'
    && file.visibility === 'team'
    && file.teamId
    && (user.teamIds ?? []).includes(file.teamId)
  ) {
    return;
  }
  throw new PlatformError('无权预览该文件', 'forbidden');
}

export type FilePreviewParsed = {
  filename: string;
  chunks: { index: number; text: string }[];
};

/**
 * 预览文件原始内容（二进制透传）。
 * 模块侧按调用者身份做 source 权限校验（get_readable_document），与平台权限双层对齐。
 */
export async function previewFile(user: UserContext, fileId: string): Promise<Response> {
  const file = await readFileRow(fileId);
  assertCanPreviewFile(user, file);
  if (!file.moduleDocumentId) {
    throw new PlatformError('文件尚未完成解析入库', 'invalid_input');
  }
  const response = await moduleRawCaller('traditional-rag', {
    method: 'GET',
    path: `/traditional/documents/${file.moduleDocumentId}/file`,
    user,
  });
  if (response.status >= 400) {
    let message = '模块服务返回错误';
    try {
      // FastAPI HTTPException 错误体为 {"detail": {"error": ..., "message": ...}}
      const body = (await response.json()) as { message?: unknown; detail?: { message?: unknown } } | null;
      if (body && typeof body.message === 'string') {
        message = body.message;
      } else if (body?.detail && typeof body.detail.message === 'string') {
        message = body.detail.message;
      }
    } catch {
      // 非 JSON 错误体，保持默认信息
    }
    throw new PlatformError(message, 'module_error');
  }
  return response;
}

/**
 * 预览 docx/xlsx 等非文本类型的解析内容（chunks 文本；csv/xlsx 为表格行渲染条目）。
 * 与 previewFile 同权限；调用模块 chunks 路由，原始二进制不适用于浏览器直接展示。
 */
export async function previewFileParsed(user: UserContext, fileId: string): Promise<FilePreviewParsed> {
  const file = await readFileRow(fileId);
  assertCanPreviewFile(user, file);
  if (!file.moduleDocumentId) {
    throw new PlatformError('文件尚未完成解析入库', 'invalid_input');
  }
  const response = await moduleCaller('traditional-rag', {
    method: 'GET',
    path: `/traditional/documents/${file.moduleDocumentId}/chunks`,
    user,
  });
  assertModuleOk(response);
  const chunks = (response.body as any)?.chunks;
  if (!Array.isArray(chunks)) {
    throw new PlatformError('模块未返回解析内容', 'module_error');
  }
  return {
    filename: file.name,
    chunks: chunks.map((chunk: any, index: number) => ({
      index: typeof chunk?.chunk_index === 'number' ? chunk.chunk_index : index,
      text: typeof chunk?.chunk_text === 'string' ? chunk.chunk_text : String(chunk?.chunk_text ?? ''),
    })),
  };
}

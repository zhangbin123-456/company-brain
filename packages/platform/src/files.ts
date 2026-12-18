import { randomUUID } from 'node:crypto';
import type { ModuleId, UserContext } from '@ff/contracts';
import { callModuleJson, callModuleRaw } from '@ff/gateway';
import { getPlatformPool } from './db';
import { registerFileModuleReference, type StoredAccessControl } from './platform-store';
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
  pipelineEngine: 'traditional' | 'graph' | null;
  pipelineParams: FilePipelineParams | null;
  graphDocumentId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type FilePipelineParams = {
  chunk_size: number | null;
  chunk_overlap: number | null;
};

export type PlatformErrorCode =
  | 'invalid_input'
  | 'invalid_state'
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
    pipelineEngine: row.pipeline_engine ?? null,
    pipelineParams: row.pipeline_params ?? null,
    graphDocumentId: row.graph_document_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const FILE_SELECT_COLUMNS = `
  id, name, size_bytes, mime_type, visibility, team_id, review_status, reject_reason,
  uploaded_by_user_id, uploaded_by_username, module_document_id, module_source_id,
  pipeline_engine, pipeline_params, graph_document_id,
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
  // 延迟处理：入库时机由管线页 process 接口控制（求职版入库动线），上传只落盘登记。
  form.append('defer_processing', 'true');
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
 * reject：记录原因，文件不可检索。延迟处理下驳回可能发生在处理前/处理中，
 * 此时模块 document 尚未到 awaiting_review（review_document 拒绝流转），
 * 仅当已到待审核时同步模块，否则只更新平台记录（检索过滤兜底）。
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

  if (action === 'approve') {
    await approveTraditionalDocument(admin, file);
  } else {
    const documentResponse = await moduleCaller('traditional-rag', {
      method: 'GET',
      path: `/traditional/documents/${file.moduleDocumentId}`,
      user: admin,
    });
    if (documentResponse.status < 400 && (documentResponse.body as any)?.document?.status === 'awaiting_review') {
      const reviewResponse = await moduleCaller('traditional-rag', {
        method: 'POST',
        path: `/traditional/review/documents/${file.moduleDocumentId}`,
        user: admin,
        body: { action: 'reject', note: note?.trim() ?? null, target_source_id: null },
      });
      assertModuleOk(reviewResponse);
    }
  }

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

/** 计算 approve 归位目标 source（上传时 visibility/team_id 定格，不随审核者漂移）。 */
async function resolveTargetSourceId(admin: UserContext, file: FileRecord): Promise<string> {
  if (file.visibility === 'private') {
    if (!file.moduleSourceId) {
      throw new PlatformError('私有文件缺少模块 source，无法归位', 'invalid_input');
    }
    return file.moduleSourceId;
  }
  if (file.visibility === 'team') {
    if (!file.teamId) {
      throw new PlatformError('团队文件缺少 team_id，无法归位', 'invalid_input');
    }
    await ensureTeamSource(admin, file.teamId);
    return `team-${file.teamId}`;
  }
  return resolvePublicSource(admin);
}

/** 模块侧归位：traditional review approve（target source 由文件 visibility 定格计算）。返回归位后的 target source id。 */
async function approveTraditionalDocument(admin: UserContext, file: FileRecord, targetSourceId?: string): Promise<string> {
  const target = targetSourceId ?? await resolveTargetSourceId(admin, file);
  const reviewResponse = await moduleCaller('traditional-rag', {
    method: 'POST',
    path: `/traditional/review/documents/${file.moduleDocumentId}`,
    user: admin,
    body: { action: 'approve', note: null, target_source_id: target },
  });
  assertModuleOk(reviewResponse);
  return target;
}

/**
 * 管线页入库文件的权限控制：scope 与文件 visibility 一致，
 * owner = 上传者（private 仅本人可检索；company 全司；team 限团队）。
 */
function fileAccessControl(admin: UserContext, file: FileRecord): StoredAccessControl {
  return {
    scope: file.visibility,
    ownerUserId: file.uploadedByUserId,
    ownerName: file.uploadedByUsername,
    organizationId: admin.organizationId?.trim() || 'org_companybrain',
    teamIds: file.teamId ? [file.teamId] : [],
  };
}

/** 管线文件所属模块 source 的展示名（引用展示实际用 metadata.originalFileName，这里只做兜底）。 */
function pipelineSourceName(file: FileRecord): string {
  if (file.visibility === 'company') return 'company';
  if (file.visibility === 'team' && file.teamId) return `team-${file.teamId}`;
  return `user/${file.uploadedByUsername}`;
}

/** 管线文件归位后的模块 source 档位：visibility 三档 → sourceKind。 */
function pipelineSourceKind(file: FileRecord): 'private' | 'public' | 'team' {
  if (file.visibility === 'company') return 'public';
  if (file.visibility === 'team') return 'team';
  return 'private';
}

function graphOwnerContext(file: FileRecord): UserContext {
  return {
    userId: file.uploadedByUserId,
    username: file.uploadedByUsername,
    isAdmin: false,
    teamIds: [],
  };
}

async function ensureGraphDefaultSource(owner: UserContext): Promise<string> {
  const response = await moduleCaller('graph-rag', {
    method: 'POST',
    path: '/internal/users/default-source',
    user: owner,
    body: {},
  });
  assertModuleOk(response);
  const source = (response.body as any)?.source;
  if (!source || typeof source.id !== 'string') {
    throw new PlatformError('GraphRAG 模块未返回默认 source', 'module_error');
  }
  return source.id;
}

async function resolveGraphPublicSource(admin: UserContext): Promise<string> {
  const response = await moduleCaller('graph-rag', {
    method: 'GET',
    path: '/graph/sources',
    user: admin,
  });
  assertModuleOk(response);
  const sources = (response.body as any)?.sources;
  const publicSource = Array.isArray(sources)
    ? sources.find((source: any) => source?.kind === 'public')
    : undefined;
  if (!publicSource || typeof publicSource.id !== 'string') {
    throw new PlatformError('公司公共图谱空间尚未创建，请先创建 public source', 'public_source_missing');
  }
  return publicSource.id;
}

/**
 * 图谱团队空间：以 admin 身份调 /graph/sources 创建 team source（模块侧按 team_id 幂等，
 * 已存在返回既有 source），返回图谱 source id 供上传归位。
 */
async function resolveGraphTeamSource(admin: UserContext, file: FileRecord): Promise<string> {
  if (!file.teamId) {
    throw new PlatformError('团队文件缺少 team_id，无法归位图谱', 'invalid_input');
  }
  const response = await moduleCaller('graph-rag', {
    method: 'POST',
    path: '/graph/sources',
    user: admin,
    body: { name: `team-${file.teamId}`, kind: 'team', team_id: file.teamId },
  });
  assertModuleOk(response);
  const source = (response.body as any)?.source;
  if (!source || typeof source.id !== 'string') {
    throw new PlatformError('GraphRAG 模块未返回 team source', 'module_error');
  }
  return source.id;
}

async function updatePipeline(
  fileId: string,
  engine: 'traditional' | 'graph',
  params: FilePipelineParams,
  graphDocumentId: string | null,
): Promise<void> {
  const pool = getPlatformPool();
  await pool.query(
    `
      UPDATE portfolio_files
      SET pipeline_engine = $1, pipeline_params = $2::jsonb, graph_document_id = $3, updated_at = now()
      WHERE id = $4
    `,
    [engine, JSON.stringify(params), graphDocumentId, fileId],
  );
}

export type FileProcessInput = {
  engine: 'traditional' | 'graph';
  chunkSize?: number;
  chunkOverlap?: number;
};

export type FileProcessResult = {
  engine: 'traditional' | 'graph';
  /** traditional：模块 job id；graph：graph document id */
  refId: string;
  documentId: string;
};

/**
 * 管线页入库触发（仅待审核文件）。
 *
 * traditional：转发模块 process 接口（参数写入 chunk_config 后模块后台处理），
 * 处理完成后由 completeFileIngestion 归位。
 * graph：从 traditional 模块取原始字节转送 graph 上传（自动调度 LightRAG ingest）；
 * private → 上传者默认私有图谱空间，team → 文件定格团队对应的图谱 team source
 * （不存在时以 admin 身份幂等创建），company → 公共图谱空间；md/txt/csv/xlsx
 * 之外的文件类型被拒绝（GraphRAG v1 能力边界；csv/xlsx 走结构化直灌）。
 */
export async function processFile(
  admin: UserContext,
  fileId: string,
  input: FileProcessInput,
): Promise<FileProcessResult> {
  if (!admin.isAdmin) {
    throw new PlatformError('仅管理员可执行入库', 'forbidden');
  }
  const file = await readFileRow(fileId);
  if (file.reviewStatus !== 'awaiting_review') {
    throw new PlatformError('仅待审核文件可入库', 'invalid_input');
  }
  if (!file.moduleDocumentId) {
    throw new PlatformError('文件尚未完成解析入库', 'invalid_input');
  }
  if (input.engine !== 'traditional' && input.engine !== 'graph') {
    throw new PlatformError('engine 必须是 traditional 或 graph', 'invalid_input');
  }
  const params: FilePipelineParams = {
    chunk_size: typeof input.chunkSize === 'number' ? input.chunkSize : null,
    chunk_overlap: typeof input.chunkOverlap === 'number' ? input.chunkOverlap : null,
  };

  if (input.engine === 'traditional') {
    const response = await moduleCaller('traditional-rag', {
      method: 'POST',
      path: `/traditional/documents/${file.moduleDocumentId}/process`,
      user: admin,
      body: params,
    });
    assertModuleOk(response);
    const jobId = (response.body as any)?.job?.id;
    if (!jobId || typeof jobId !== 'string') {
      throw new PlatformError('模块未返回 job id', 'module_error');
    }
    await updatePipeline(fileId, 'traditional', params, null);
    return { engine: 'traditional', refId: jobId, documentId: file.moduleDocumentId };
  }

  const lowerName = file.name.toLowerCase();
  if (!(lowerName.endsWith('.md') || lowerName.endsWith('.markdown') || lowerName.endsWith('.txt')
    || lowerName.endsWith('.csv') || lowerName.endsWith('.xlsx'))) {
    throw new PlatformError('GraphRAG 仅支持 Markdown/TXT/CSV/XLSX 文件', 'invalid_input');
  }
  const sourceId = file.visibility === 'company'
    ? await resolveGraphPublicSource(admin)
    : file.visibility === 'team'
      ? await resolveGraphTeamSource(admin, file)
      : await ensureGraphDefaultSource(graphOwnerContext(file));

  const rawResponse = await moduleRawCaller('traditional-rag', {
    method: 'GET',
    path: `/traditional/documents/${file.moduleDocumentId}/file`,
    user: admin,
  });
  if (rawResponse.status >= 400) {
    let message = '读取原始文件失败';
    try {
      const body = (await rawResponse.json()) as { message?: unknown; detail?: { message?: unknown } } | null;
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
  const bytes = await rawResponse.arrayBuffer();
  const form = new FormData();
  form.append('source_id', sourceId);
  form.append('file', new Blob([bytes], { type: file.mimeType ?? 'text/plain' }), file.name);
  const uploadResponse = await moduleCaller('graph-rag', {
    method: 'POST',
    path: '/graph/documents/upload',
    user: admin,
    rawBody: form,
  });
  assertModuleOk(uploadResponse);
  const graphDocumentId = (uploadResponse.body as any)?.document?.id;
  if (!graphDocumentId || typeof graphDocumentId !== 'string') {
    throw new PlatformError('GraphRAG 模块未返回 document id', 'module_error');
  }
  await updatePipeline(fileId, 'graph', params, graphDocumentId);
  return { engine: 'graph', refId: graphDocumentId, documentId: file.moduleDocumentId };
}

/**
 * 入库完成归位（processFile 触发处理后由前端在进度完成时调用）。
 *
 * traditional：校验模块 document 已 awaiting_review → review approve 归位。
 * graph：校验 graph document 已 ready → 平台直接标 ready（graph 无审核 gate，
 * 检索可见性由 source 权限体系保证）。
 */
export async function completeFileIngestion(admin: UserContext, fileId: string): Promise<FileRecord> {
  if (!admin.isAdmin) {
    throw new PlatformError('仅管理员可完成入库', 'forbidden');
  }
  const file = await readFileRow(fileId);
  if (file.reviewStatus !== 'awaiting_review') {
    throw new PlatformError('文件不在待入库状态', 'invalid_input');
  }
  if (!file.moduleDocumentId) {
    throw new PlatformError('文件尚未完成解析入库', 'invalid_input');
  }

  if (file.pipelineEngine === 'traditional') {
    const documentResponse = await moduleCaller('traditional-rag', {
      method: 'GET',
      path: `/traditional/documents/${file.moduleDocumentId}`,
      user: admin,
    });
    if (documentResponse.status >= 400 || (documentResponse.body as any)?.document?.status !== 'awaiting_review') {
      throw new PlatformError('文件处理尚未完成，请等待处理结束后再入库', 'invalid_state');
    }
    const targetSourceId = await resolveTargetSourceId(admin, file);
    // 先登记 module reference 再 approve：登记失败时文件仍处待入库，可安全重试（登记幂等）；
    // 若 approve 后再登记失败，模块文档已归位会造成重试审核接口冲突。
    await registerFileModuleReference({
      fileId: file.id,
      engine: 'Naive RAG',
      moduleId: 'traditional-rag',
      sourceId: targetSourceId,
      sourceName: pipelineSourceName(file),
      sourceKind: pipelineSourceKind(file),
      objectId: file.moduleDocumentId as string,
      accessControl: fileAccessControl(admin, file),
      metadata: { originalFileName: file.name, sizeBytes: file.sizeBytes, visibility: file.visibility },
    });
    await approveTraditionalDocument(admin, file, targetSourceId);
  } else if (file.pipelineEngine === 'graph') {
    if (!file.graphDocumentId) {
      throw new PlatformError('缺少 GraphRAG document 记录', 'invalid_state');
    }
    const documentResponse = await moduleCaller('graph-rag', {
      method: 'GET',
      path: `/graph/documents/${file.graphDocumentId}`,
      user: admin,
    });
    if (documentResponse.status >= 400 || (documentResponse.body as any)?.document?.status !== 'ready') {
      throw new PlatformError('图谱抽取尚未完成，请等待处理结束后再入库', 'invalid_state');
    }
    const graphDocument = (documentResponse.body as any)?.document;
    await registerFileModuleReference({
      fileId: file.id,
      engine: 'GraphRAG',
      moduleId: 'graph-rag',
      sourceId: String(graphDocument.source_id),
      sourceName: pipelineSourceName(file),
      sourceKind: pipelineSourceKind(file),
      objectId: file.graphDocumentId,
      accessControl: fileAccessControl(admin, file),
      metadata: { originalFileName: file.name, sizeBytes: file.sizeBytes, visibility: file.visibility },
    });
  } else {
    throw new PlatformError('文件尚未提交入库处理', 'invalid_state');
  }

  const pool = getPlatformPool();
  const result = await pool.query(
    `
      UPDATE portfolio_files
      SET review_status = 'ready', reject_reason = NULL, updated_at = now()
      WHERE id = $1
      RETURNING ${FILE_SELECT_COLUMNS}
    `,
    [fileId],
  );
  return mapFileRow(result.rows[0]);
}

/**
 * 管理员删除文件（含模块侧数据清理）：
 * graph：purge 图谱文档（adelete_by_doc_id 清实体/关系 + 归档），再删平台行；
 * traditional：purge 模块文档（硬删文档 + cascade 清 chunks/表格），再删平台行。
 * 模块文档已不存在（404）视为已清理，不阻断。删除后可重新上传入库（重灌）。
 * 注意：moduleReferences 登记按 (engine, objectId) 幂等复用，删除后保留（重新入库时刷新），
 * 空 source 对全局问答检索零命中、无副作用。
 */
export async function deleteFile(admin: UserContext, fileId: string): Promise<{ deleted: true }> {
  if (!admin.isAdmin) {
    throw new PlatformError('仅管理员可删除文件', 'forbidden');
  }
  const file = await readFileRow(fileId);

  if (file.pipelineEngine === 'graph' && file.graphDocumentId) {
    const response = await moduleCaller('graph-rag', {
      method: 'DELETE',
      path: `/graph/documents/${file.graphDocumentId}?purge=true`,
      user: admin,
    });
    if (response.status >= 400 && response.status !== 404) {
      assertModuleOk(response);
    }
  } else if (file.moduleDocumentId) {
    const response = await moduleCaller('traditional-rag', {
      method: 'DELETE',
      path: `/traditional/documents/${file.moduleDocumentId}?purge=true`,
      user: admin,
    });
    if (response.status >= 400 && response.status !== 404) {
      assertModuleOk(response);
    }
  }

  const pool = getPlatformPool();
  await pool.query(`DELETE FROM portfolio_files WHERE id = $1`, [fileId]);
  return { deleted: true };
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

/**
 * 存量修复（运维用）：为 portfolio_files 中全部 ready 文件重建 moduleReferences 登记。
 *
 * 背景：registerFileModuleReference 原按 (engine, sourceId) 幂等——同一 source 多份文档
 * 只保留一条 ref，导致全域问答检索按 documentId 归因时，同 source 下非挂载文档的 chunk
 * 命中全部被丢弃（考勤制度 v2.1 等 34 份文档系统性检索不到）。幂等键已改为
 * (engine, objectId)（document 级），本函数为已入库的存量文件逐份补登记，无需重新
 * 解析/embedding——模块侧文档已 ready，仅重建平台侧引用。
 *
 * 幂等可重跑：每份文件按 (engine, objectId) 覆盖更新，重复执行不产生副作用。
 * 非 ready（awaiting_review/rejected）文件跳过（其 ref 本就应缺失）；
 * 模块查询失败（如 graph 文档已不存在）仅记录失败，不阻断其他文件。
 */
export async function rebuildFileModuleReferences(admin: UserContext): Promise<{
  total: number;
  registered: number;
  skipped: number;
  failed: Array<{ fileId: string; name: string; reason: string }>;
}> {
  if (!admin.isAdmin) {
    throw new PlatformError('仅管理员可执行存量修复', 'forbidden');
  }
  const files = await listFiles(admin);
  const failed: Array<{ fileId: string; name: string; reason: string }> = [];
  let registered = 0;
  let skipped = 0;
  for (const file of files) {
    if (file.reviewStatus !== 'ready') {
      skipped += 1;
      continue;
    }
    try {
      if (file.pipelineEngine === 'traditional') {
        if (!file.moduleDocumentId) {
          skipped += 1;
          continue;
        }
        const targetSourceId = await resolveTargetSourceId(admin, file);
        await registerFileModuleReference({
          fileId: file.id,
          engine: 'Naive RAG',
          moduleId: 'traditional-rag',
          sourceId: targetSourceId,
          sourceName: pipelineSourceName(file),
          sourceKind: pipelineSourceKind(file),
          objectId: file.moduleDocumentId,
          accessControl: fileAccessControl(admin, file),
          metadata: { originalFileName: file.name, sizeBytes: file.sizeBytes, visibility: file.visibility },
        });
        registered += 1;
      } else if (file.pipelineEngine === 'graph') {
        if (!file.graphDocumentId) {
          skipped += 1;
          continue;
        }
        const documentResponse = await moduleCaller('graph-rag', {
          method: 'GET',
          path: `/graph/documents/${file.graphDocumentId}`,
          user: admin,
        });
        if (documentResponse.status >= 400) {
          failed.push({ fileId: file.id, name: file.name, reason: `graph 文档查询失败 HTTP ${documentResponse.status}` });
          continue;
        }
        const graphDocument = (documentResponse.body as any)?.document;
        const sourceId = graphDocument?.source_id;
        if (!sourceId || typeof sourceId !== 'string') {
          failed.push({ fileId: file.id, name: file.name, reason: 'graph 文档缺少 source_id' });
          continue;
        }
        await registerFileModuleReference({
          fileId: file.id,
          engine: 'GraphRAG',
          moduleId: 'graph-rag',
          sourceId,
          sourceName: pipelineSourceName(file),
          sourceKind: pipelineSourceKind(file),
          objectId: file.graphDocumentId,
          accessControl: fileAccessControl(admin, file),
          metadata: { originalFileName: file.name, sizeBytes: file.sizeBytes, visibility: file.visibility },
        });
        registered += 1;
      } else {
        skipped += 1;
      }
    } catch (error) {
      failed.push({
        fileId: file.id,
        name: file.name,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { total: files.length, registered, skipped, failed };
}

export type FilePreviewParsed = {
  filename: string;
  chunks: { index: number; text: string }[];
  /** csv/xlsx 的结构化表格数据（前端表格样式渲染用）；其他类型为 undefined。 */
  tables?: {
    table_id: string;
    sheet_name: string | null;
    table_index: number;
    columns: string[];
    row_count: number;
    rows: { row_index: number; values: Record<string, unknown> }[];
  }[];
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
 *
 * 未解析旁路：csv/xlsx 在 process 前 chunks/tables 均为空（前端会显示"暂无解析内容"）。
 * 此时 fallback 调模块 /preview-table 端点——已解析返回库数据，未解析则纯内存解析
 * 原始文件（不写库、不建 job、不改状态），预览可见但解析审核链不动。
 * fallback 失败（非表格/文件未落盘等）保持原样返回空，不改变既有行为。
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
  let rawTables = (response.body as any)?.tables;
  const isTableFile = /\.(csv|xlsx)$/i.test(file.name);
  if (isTableFile && (!Array.isArray(rawTables) || rawTables.length === 0) && chunks.length === 0) {
    try {
      const previewResponse = await moduleCaller('traditional-rag', {
        method: 'GET',
        path: `/traditional/documents/${file.moduleDocumentId}/preview-table`,
        user,
      });
      if (previewResponse.status < 400) {
        rawTables = (previewResponse.body as any)?.tables;
      }
    } catch {
      // 即时预览失败（非表格/文件未落盘等）保持原样返回空，不阻断预览弹层。
    }
  }
  return {
    filename: file.name,
    chunks: chunks.map((chunk: any, index: number) => ({
      index: typeof chunk?.chunk_index === 'number' ? chunk.chunk_index : index,
      text: typeof chunk?.chunk_text === 'string' ? chunk.chunk_text : String(chunk?.chunk_text ?? ''),
    })),
    tables: Array.isArray(rawTables)
      ? rawTables.map((table: any) => ({
          table_id: String(table?.table_id ?? ''),
          sheet_name: table?.sheet_name == null ? null : String(table.sheet_name),
          table_index: typeof table?.table_index === 'number' ? table.table_index : 0,
          columns: Array.isArray(table?.columns) ? table.columns.map(String) : [],
          row_count: typeof table?.row_count === 'number' ? table.row_count : 0,
          rows: Array.isArray(table?.rows)
            ? table.rows.map((row: any) => ({
                row_index: typeof row?.row_index === 'number' ? row.row_index : 0,
                values: (row?.values && typeof row.values === 'object') ? row.values : {},
              }))
            : [],
        }))
      : undefined,
  };
}

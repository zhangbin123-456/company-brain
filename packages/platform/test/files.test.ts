import { afterEach, describe, expect, test } from 'bun:test';
import {
  PlatformError,
  listFiles,
  processFile,
  reviewFile,
  setFileModuleCallerForTesting,
  setFileModuleRawCallerForTesting,
  uploadFile,
} from '../src/files';
import { setPlatformPoolForTesting } from '../src/db';

type RecordedCall = { moduleId: string; request: any };
type FakeSource = { id: string; kind: string; name?: string };

function createFakeModuleCaller(overrides: { sources?: FakeSource[] } = {}) {
  const calls: RecordedCall[] = [];
  const caller = async (moduleId: string, request: any) => {
    calls.push({ moduleId, request });
    if (request.path === '/internal/users/default-source') {
      return {
        status: 200,
        body: { status: 'ok', source: { id: 'user/demo_zhang', kind: 'private' } },
        headers: {},
      };
    }
    if (request.path === '/traditional/documents') {
      return {
        status: 201,
        body: { document: { id: 'doc-1' }, job: { id: 'job-1' } },
        headers: {},
      };
    }
    if (request.path.startsWith('/traditional/review/documents/')) {
      const body = request.body ?? {};
      return {
        status: 200,
        body: {
          id: 'doc-1',
          document_id: 'doc-1',
          source_id: body.target_source_id ?? 'user/demo_zhang',
          status: body.action === 'approve' ? 'ready' : 'rejected',
          review_note: body.note ?? null,
        },
        headers: {},
      };
    }
    if (request.path === '/traditional/sources') {
      return {
        status: 200,
        body: { sources: overrides.sources ?? [{ id: 'public-main', kind: 'public' }] },
        headers: {},
      };
    }
    if (request.path.startsWith('/internal/team-sources/')) {
      const teamId = request.path.split('/').pop();
      return { status: 200, body: { source: { id: `team-${teamId}`, kind: 'team' } }, headers: {} };
    }
    if (request.method === 'POST' && request.path === '/graph/sources') {
      const body = request.body ?? {};
      return {
        status: 201,
        body: { source: { id: `gsrc-team-${body.team_id}`, kind: 'team', team_id: body.team_id } },
        headers: {},
      };
    }
    if (request.path === '/graph/documents/upload') {
      return {
        status: 201,
        body: { document: { id: 'gdoc-1' } },
        headers: {},
      };
    }
    if (/^\/traditional\/documents\/[^/]+$/.test(request.path) && request.method === 'GET') {
      return {
        status: 200,
        body: { document: { id: request.path.split('/').pop(), status: 'awaiting_review' } },
        headers: {},
      };
    }
    throw new Error(`fake module caller 未预期调用: ${request.path}`);
  };
  return { caller, calls };
}

type StoredFileRow = Record<string, unknown>;

function createFakePlatformPool(seedFiles: StoredFileRow[] = []) {
  const files = new Map<string, StoredFileRow>();
  for (const row of seedFiles) {
    files.set(row.id as string, { ...row });
  }
  const executed: Array<{ sql: string; params: unknown[] }> = [];

  const query = async (sql: string, params: unknown[] = []): Promise<{ rows: any[]; rowCount: number }> => {
    executed.push({ sql, params });
    if (/INSERT INTO portfolio_files/i.test(sql)) {
      const [id, name, sizeBytes, mimeType, visibility, teamId, , , uploadedByUserId, uploadedByUsername, moduleDocumentId, moduleSourceId] = params;
      const row: StoredFileRow = {
        id, name, size_bytes: sizeBytes, mime_type: mimeType, visibility, team_id: teamId,
        review_status: 'awaiting_review', reject_reason: null,
        uploaded_by_user_id: uploadedByUserId, uploaded_by_username: uploadedByUsername,
        module_document_id: moduleDocumentId, module_source_id: moduleSourceId,
        created_at: new Date('2026-01-01T00:00:00Z'), updated_at: new Date('2026-01-01T00:00:00Z'),
      };
      files.set(id as string, row);
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (/UPDATE portfolio_files/i.test(sql)) {
      if (/SET pipeline_engine/i.test(sql)) {
        const [engine, paramsJson, graphDocumentId, id] = params;
        const row = files.get(id as string);
        if (row) {
          row.pipeline_engine = engine;
          row.pipeline_params = paramsJson;
          row.graph_document_id = graphDocumentId;
        }
        return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
      }
      const [reviewStatus, rejectReason, id] = params;
      const row = files.get(id as string);
      if (row) {
        row.review_status = reviewStatus;
        row.reject_reason = rejectReason;
      }
      return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (/SELECT/i.test(sql) && /FROM portfolio_files/i.test(sql)) {
      if (/WHERE id = \$1/i.test(sql)) {
        const row = files.get(params[0] as string);
        return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
      }
      // listFiles：WHERE $1 = TRUE OR uploaded_by_user_id = $2 OR (visibility='company' AND review_status='ready') OR (visibility='team' AND review_status='ready' AND team_id = ANY($3::TEXT[]))
      const [isAdmin, ownerId, teamIds] = params as [boolean, string, string[]];
      const rows = [...files.values()].filter((r) => {
        if (isAdmin) return true;
        if (r.uploaded_by_user_id === ownerId) return true;
        if (r.visibility === 'company' && r.review_status === 'ready') return true;
        if (r.visibility === 'team' && r.review_status === 'ready' && (teamIds ?? []).includes(r.team_id as string)) return true;
        return false;
      });
      return { rows: rows.map((r) => ({ ...r })), rowCount: rows.length };
    }
    throw new Error(`fake platform pool 未预期 SQL: ${sql}`);
  };

  const pool = {
    query,
    connect: async () => ({ query, release: () => {} }),
    end: async () => {},
  };
  return { pool, executed, files };
}

const adminUser = { userId: 'admin-1', username: 'admin', isAdmin: true, teamIds: [] };
const salesUser = { userId: 'u1', username: 'demo_zhang', isAdmin: false, teamIds: ['sales'] };

function makeFile(content = 'hello'): File {
  return new File([content], 'note.md', { type: 'text/markdown' });
}

function buildSeededRow(overrides: Partial<StoredFileRow> = {}): StoredFileRow {
  return {
    id: 'f1',
    name: 'note.md',
    size_bytes: 5,
    mime_type: 'text/markdown',
    visibility: 'team',
    team_id: 'sales',
    review_status: 'awaiting_review',
    reject_reason: null,
    uploaded_by_user_id: 'u1',
    uploaded_by_username: 'demo_zhang',
    module_document_id: 'doc-1',
    module_source_id: 'user/demo_zhang',
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

describe('platform files API', () => {
  afterEach(() => {
    setFileModuleCallerForTesting(undefined as never);
    setFileModuleRawCallerForTesting(undefined as never);
    setPlatformPoolForTesting(undefined);
  });

  test('(a) team 档上传：文件记录 team_id = 上传者当前团队，review_status=awaiting_review', async () => {
    const fakeModule = createFakeModuleCaller();
    const fakeDb = createFakePlatformPool();
    setFileModuleCallerForTesting(fakeModule.caller as never);
    setPlatformPoolForTesting(fakeDb.pool as never);

    const record = await uploadFile(salesUser, makeFile(), 'team');

    expect(record.visibility).toBe('team');
    expect(record.teamId).toBe('sales');
    expect(record.reviewStatus).toBe('awaiting_review');
    const uploadCall = fakeModule.calls.find((c) => c.request.path === '/traditional/documents');
    expect(uploadCall).toBeDefined();
    const form = uploadCall!.request.rawBody as FormData;
    expect(form.get('source_id')).toBe('user/demo_zhang');
    expect(form.get('file')).toBeInstanceOf(File);
  });

  test('(b) 无团队用户上传 team 档：抛 PlatformError(no_team)，不调模块', async () => {
    const fakeModule = createFakeModuleCaller();
    const fakeDb = createFakePlatformPool();
    setFileModuleCallerForTesting(fakeModule.caller as never);
    setPlatformPoolForTesting(fakeDb.pool as never);

    const teamlessUser = { userId: 'u2', username: 'demo_wang', isAdmin: false, teamIds: [] };
    let caught: unknown;
    try {
      await uploadFile(teamlessUser, makeFile(), 'team');
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(PlatformError);
    expect((caught as PlatformError).code).toBe('no_team');
    expect(fakeModule.calls).toHaveLength(0);
  });

  test('(c) approve team 文件：target_source_id 按文件记录的 team_id 计算（上传者已换团队也不漂移）', async () => {
    const fakeModule = createFakeModuleCaller();
    const fakeDb = createFakePlatformPool([buildSeededRow({ team_id: 'sales' })]);
    setFileModuleCallerForTesting(fakeModule.caller as never);
    setPlatformPoolForTesting(fakeDb.pool as never);

    // 上传者已换到 product 团队，但审核归位仍按上传时定格的 team_id=sales
    const record = await reviewFile(adminUser, 'f1', 'approve');

    expect(record.reviewStatus).toBe('ready');
    expect(record.teamId).toBe('sales');
    const reviewCall = fakeModule.calls.find((c) => c.request.path.startsWith('/traditional/review/documents/'));
    expect(reviewCall).toBeDefined();
    expect(reviewCall!.request.body).toEqual({ action: 'approve', note: null, target_source_id: 'team-sales' });
    // 归位前先确保团队 source 存在
    expect(fakeModule.calls.some((c) => c.request.path === '/internal/team-sources/sales')).toBe(true);
  });

  test('(d) reject：review_status=rejected 且 reject_reason 存 note', async () => {
    const fakeModule = createFakeModuleCaller();
    const fakeDb = createFakePlatformPool([buildSeededRow({})]);
    setFileModuleCallerForTesting(fakeModule.caller as never);
    setPlatformPoolForTesting(fakeDb.pool as never);

    const record = await reviewFile(adminUser, 'f1', 'reject', '内容与公司规范不符');

    expect(record.reviewStatus).toBe('rejected');
    expect(record.rejectReason).toBe('内容与公司规范不符');
    const reviewCall = fakeModule.calls.find((c) => c.request.path.startsWith('/traditional/review/documents/'));
    expect(reviewCall!.request.body).toEqual({ action: 'reject', note: '内容与公司规范不符', target_source_id: null });
  });

  test('listFiles：非 owner 只能看到 ready 的 team/company 文件；admin 全见', async () => {
    const fakeModule = createFakeModuleCaller();
    const fakeDb = createFakePlatformPool([
      buildSeededRow({ id: 'f-await', review_status: 'awaiting_review', visibility: 'team', team_id: 'sales' }),
      buildSeededRow({ id: 'f-ready', review_status: 'ready', visibility: 'team', team_id: 'sales' }),
      buildSeededRow({ id: 'f-company', review_status: 'ready', visibility: 'company', team_id: null, uploaded_by_user_id: 'other' }),
    ]);
    setFileModuleCallerForTesting(fakeModule.caller as never);
    setPlatformPoolForTesting(fakeDb.pool as never);

    // 同队成员：看到 ready team 文件与 company 文件，看不到待审文件（owner 是自己除外）
    const salesMember = { userId: 'u3', username: 'demo_li', isAdmin: false, teamIds: ['sales'] };
    const visible = await listFiles(salesMember);
    expect(visible.map((f) => f.id).sort()).toEqual(['f-company', 'f-ready']);

    // admin 全见
    const all = await listFiles(adminUser);
    expect(all.map((f) => f.id).sort()).toEqual(['f-await', 'f-company', 'f-ready']);
  });

  test('非 admin 调 reviewFile：抛 PlatformError(forbidden)', async () => {
    const fakeModule = createFakeModuleCaller();
    const fakeDb = createFakePlatformPool([buildSeededRow({})]);
    setFileModuleCallerForTesting(fakeModule.caller as never);
    setPlatformPoolForTesting(fakeDb.pool as never);

    let caught: unknown;
    try {
      await reviewFile(salesUser, 'f1', 'approve');
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(PlatformError);
    expect((caught as PlatformError).code).toBe('forbidden');
    expect(fakeModule.calls).toHaveLength(0);
  });

  test('(e) team 档文件 graph 入库：admin 幂等创建图谱 team source 并归位上传', async () => {
    const fakeModule = createFakeModuleCaller();
    const fakeDb = createFakePlatformPool([buildSeededRow({})]);
    setFileModuleCallerForTesting(fakeModule.caller as never);
    setFileModuleRawCallerForTesting(async () => new Response('hello', { status: 200 }));
    setPlatformPoolForTesting(fakeDb.pool as never);

    const result = await processFile(adminUser, 'f1', { engine: 'graph' });

    expect(result.engine).toBe('graph');
    expect(result.documentId).toBe('doc-1');
    expect(result.refId).toBe('gdoc-1');

    const createSourceCall = fakeModule.calls.find(
      (c) => c.moduleId === 'graph-rag' && c.request.path === '/graph/sources',
    );
    expect(createSourceCall).toBeDefined();
    expect(createSourceCall!.request.body).toEqual({ name: 'team-sales', kind: 'team', team_id: 'sales' });

    const uploadCall = fakeModule.calls.find(
      (c) => c.moduleId === 'graph-rag' && c.request.path === '/graph/documents/upload',
    );
    expect(uploadCall).toBeDefined();
    const form = uploadCall!.request.rawBody as FormData;
    expect(form.get('source_id')).toBe('gsrc-team-sales');
    expect(form.get('file')).toBeInstanceOf(Blob);
  });

  test('(f) team 档文件缺 team_id 时 graph 入库：抛 PlatformError(invalid_input)', async () => {
    const fakeModule = createFakeModuleCaller();
    const fakeDb = createFakePlatformPool([buildSeededRow({ team_id: null })]);
    setFileModuleCallerForTesting(fakeModule.caller as never);
    setPlatformPoolForTesting(fakeDb.pool as never);

    let caught: unknown;
    try {
      await processFile(adminUser, 'f1', { engine: 'graph' });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(PlatformError);
    expect((caught as PlatformError).code).toBe('invalid_input');
  });
});

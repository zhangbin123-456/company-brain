import type { ModuleId, UserContext } from '@ff/contracts';
import {
  callModuleJson,
  type GatewayJsonResponse,
  type ModuleHttpRequest,
} from '@ff/gateway';
import type { GlobalChatCitation } from '@ff/platform/platform-store';
import { getTraditionalSearchDefaults } from '@ff/platform';
import { ToolMessage } from '@langchain/core/messages';
import { tool, type StructuredToolInterface } from '@langchain/core/tools';
import { z } from 'zod';

/**
 * M3 module-HTTP Tool compatibility inventory and native factory.
 *
 * MCP remains the external adapter. Gateway's non-global runtime reads this
 * matrix to create native LangChain Tools that call protected module HTTP only.
 */
export type ModuleHttpToolAdapterStatus = 'ready' | 'adapter_required' | 'intentionally_blocked';

export type ModuleHttpToolExposure =
  | 'user'
  | 'admin'
  | 'never_exposed'
  | 'external_only';

export type ModuleHttpToolInputField = {
  readonly name: string;
  readonly schema: string;
  readonly required: boolean;
  readonly defaultValue?: string | number | boolean | null;
  readonly notes?: string;
};

export type ModuleHttpToolRequest = {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly pathParameters?: Readonly<Record<string, string>>;
  readonly queryParameters?: Readonly<Record<string, string>>;
  readonly bodyParameters?: Readonly<Record<string, string>>;
  /** Conditional request within a multi-request Tool plan. */
  readonly when?: string;
};

export type ModuleHttpToolHttpPlan = {
  /** Empty only when an adapter or a new endpoint is still required. */
  readonly requests: readonly ModuleHttpToolRequest[];
  readonly responseMapping: string;
};

export type ModuleHttpToolDefinition = {
  readonly moduleId: ModuleId;
  readonly mcpServerName: 'traditional' | 'graph';
  readonly sourceMcpToolName: string;
  readonly toolName: string;
  readonly inputSchema: readonly ModuleHttpToolInputField[];
  readonly http: ModuleHttpToolHttpPlan;
  readonly adapterStatus: ModuleHttpToolAdapterStatus;
  /** Required for adapter_required/intentionally_blocked entries. */
  readonly adapterReason?: string;
  /** A tool can be in the normal user/admin surface and the review allowlist. */
  readonly runtimeExposure: readonly ModuleHttpToolExposure[];
  readonly sourceAnchors: readonly string[];
};

const field = (
  name: string,
  schema: string,
  required: boolean,
  options: Omit<ModuleHttpToolInputField, 'name' | 'schema' | 'required'> = {},
): ModuleHttpToolInputField => ({ name, schema, required, ...options });

const request = (
  method: ModuleHttpToolRequest['method'],
  path: string,
  options: Omit<ModuleHttpToolRequest, 'method' | 'path'> = {},
): ModuleHttpToolRequest => ({ method, path, ...options });

const traditionalMcp = 'modules/traditional-rag/src/traditional_rag/mcp/server.py';
const traditionalHttp = 'modules/traditional-rag/src/traditional_rag/http/routes';
const graphMcp = 'modules/graph-rag/src/graph_rag/mcp/server.py';
const graphHttp = 'modules/graph-rag/src/graph_rag/http/routes';

/**
 * The M3 compatibility SSOT for external MCP tools and their protected module
 * HTTP counterparts. `adapter_required` means Phase 1 must not expose the Tool
 * until it implements the stated adapter or adds an equivalent module endpoint.
 */
export const MODULE_HTTP_TOOL_MATRIX: readonly ModuleHttpToolDefinition[] = [
  {
    moduleId: 'traditional-rag',
    mcpServerName: 'traditional',
    sourceMcpToolName: 'traditional_search',
    toolName: 'traditional_search',
    inputSchema: [
      field('query', 'string(min=1,max=500)', true),
      field('limit', 'integer(min=1,max=30)', false, { defaultValue: 10 }),
      field('source_id', 'string', false),
      field('document_id', 'string', false),
      field('file_types', 'array(string)', false),
    ],
    http: {
      requests: [request('POST', '/traditional/search', { bodyParameters: {
        query: 'query', limit: 'limit', source_id: 'source_id', document_id: 'document_id', file_types: 'file_types',
      } })],
      responseMapping: 'HTTP search response is the same core search result returned by MCP.',
    },
    adapterStatus: 'ready',
    runtimeExposure: ['user'],
    sourceAnchors: [`${traditionalMcp}:53`, `${traditionalHttp}/search.py:/traditional/search`],
  },
  {
    moduleId: 'traditional-rag',
    mcpServerName: 'traditional',
    sourceMcpToolName: 'search_structured_rows',
    toolName: 'search_structured_rows',
    inputSchema: [
      field('query', 'string(min=1,max=500)', true),
      field('limit', 'integer(min=1,max=50)', false, { defaultValue: 10 }),
      field('source_id', 'string', false),
      field('document_id', 'string', false),
    ],
    http: {
      requests: [request('POST', '/traditional/structured/search', { bodyParameters: {
        query: 'query', limit: 'limit', source_id: 'source_id', document_id: 'document_id',
      } })],
      responseMapping: 'HTTP route shares the MCP core implementation, but the MCP Tool remains an external-only teaching/client adapter.',
    },
    adapterStatus: 'ready',
    runtimeExposure: ['external_only'],
    sourceAnchors: [`${traditionalMcp}:77`, `${traditionalHttp}/documents.py:/traditional/structured/search`],
  },
  {
    moduleId: 'traditional-rag',
    mcpServerName: 'traditional',
    sourceMcpToolName: 'traditional_query_table',
    toolName: 'traditional_query_table',
    inputSchema: [
      field('query', 'string(max=500)', false), field('operation', 'string', false), field('aggregate', 'string', false),
      field('table_id', 'string', false), field('source_id', 'string', false), field('document_id', 'string', false),
      field('sheet_name', 'string', false), field('column', 'string', false), field('group_by', 'string', false),
      field('sort_column', 'string', false), field('sort_direction', 'string', false), field('filters', 'array(object)', false),
      field('columns', 'array(string)', false), field('limit', 'integer(min=1,max=200)', false),
    ],
    http: {
      requests: [request('POST', '/traditional/tables/query', { bodyParameters: {
        query: 'query', operation: 'operation', aggregate: 'aggregate', table_id: 'table_id', source_id: 'source_id', document_id: 'document_id',
        sheet_name: 'sheet_name', column: 'column', group_by: 'group_by', sort_column: 'sort_column', sort_direction: 'sort_direction',
        filters: 'filters', columns: 'columns', limit: 'limit',
      } })],
      responseMapping: 'HTTP response is the same query_tables result returned by MCP.',
    },
    adapterStatus: 'ready',
    runtimeExposure: ['user'],
    sourceAnchors: [`${traditionalMcp}:104`, `${traditionalHttp}/documents.py:/traditional/tables/query`],
  },
  {
    moduleId: 'traditional-rag',
    mcpServerName: 'traditional',
    sourceMcpToolName: 'traditional_get_document',
    toolName: 'traditional_get_document',
    inputSchema: [
      field('document_id', 'string', true),
      field('include_chunks', 'boolean', false, { defaultValue: true }),
      field('include_tables', 'boolean', false, { defaultValue: true }),
    ],
    http: {
      requests: [
        request('GET', '/traditional/documents/:documentId', { pathParameters: { documentId: 'document_id' } }),
        request('GET', '/traditional/documents/:documentId/chunks', { pathParameters: { documentId: 'document_id' }, when: 'include_chunks !== false' }),
        request('GET', '/traditional/documents/:documentId/tables', { pathParameters: { documentId: 'document_id' }, when: 'include_tables !== false' }),
      ],
      responseMapping: 'Phase 1 factory aggregates document plus conditional chunks/tables as { document, chunks?, tables? }, matching MCP defaults and response shape.',
    },
    adapterStatus: 'ready',
    runtimeExposure: ['user'],
    sourceAnchors: [`${traditionalMcp}:143`, `${traditionalHttp}/documents.py:/traditional/documents/{document_id}`, `${traditionalHttp}/documents.py:/chunks`, `${traditionalHttp}/documents.py:/tables`],
  },
  {
    moduleId: 'traditional-rag',
    mcpServerName: 'traditional',
    sourceMcpToolName: 'traditional_list_sources',
    toolName: 'traditional_list_sources',
    inputSchema: [],
    http: {
      requests: [request('GET', '/traditional/sources')],
      responseMapping: 'HTTP response { sources } is MCP-equivalent and initializes the private source under the same user context.',
    },
    adapterStatus: 'ready',
    runtimeExposure: ['user'],
    sourceAnchors: [`${traditionalMcp}:162`, `${traditionalHttp}/sources.py:/traditional/sources`],
  },
  {
    moduleId: 'traditional-rag',
    mcpServerName: 'traditional',
    sourceMcpToolName: 'traditional_get_job',
    toolName: 'traditional_get_job',
    inputSchema: [field('job_id', 'string', true)],
    http: {
      requests: [request('GET', '/traditional/jobs/:jobId', { pathParameters: { jobId: 'job_id' } })],
      responseMapping: 'HTTP response { job } is MCP-equivalent.',
    },
    adapterStatus: 'ready',
    runtimeExposure: ['user'],
    sourceAnchors: [`${traditionalMcp}:177`, `${traditionalHttp}/documents.py:/traditional/jobs/{job_id}`],
  },

  {
    moduleId: 'graph-rag',
    mcpServerName: 'graph',
    sourceMcpToolName: 'graph_search',
    toolName: 'graph_search',
    inputSchema: [
      field('query', 'string(min=1,max=2000)', true),
      field('limit', 'integer(min=1,max=30)', false, { defaultValue: 10 }),
      field('source_id', 'string', false),
      field('mode', 'enum(auto|local|global|hybrid|naive|mix)', false, { defaultValue: 'mix' }),
    ],
    http: {
      requests: [request('POST', '/graph/search', { bodyParameters: { query: 'query', limit: 'limit', source_id: 'source_id', mode: 'mode' } })],
      responseMapping: 'HTTP route calls the same graph search core; ignore HTTP-only optional tuning fields for this MCP-compatible Tool.',
    },
    adapterStatus: 'ready',
    runtimeExposure: ['user'],
    sourceAnchors: [`${graphMcp}:28`, `${graphHttp}/search.py:/graph/search`],
  },
  {
    moduleId: 'graph-rag',
    mcpServerName: 'graph',
    sourceMcpToolName: 'graph_list_sources',
    toolName: 'graph_list_sources',
    inputSchema: [],
    http: {
      requests: [request('GET', '/graph/sources')],
      responseMapping: 'HTTP response { sources } contains the MCP source fields and may include harmless extra public metadata.',
    },
    adapterStatus: 'ready',
    runtimeExposure: ['user'],
    sourceAnchors: [`${graphMcp}:33`, `${graphHttp}/sources.py:/graph/sources`],
  },
  {
    moduleId: 'graph-rag',
    mcpServerName: 'graph',
    sourceMcpToolName: 'graph_get_document',
    toolName: 'graph_get_document',
    inputSchema: [field('document_id', 'string', true)],
    http: {
      requests: [request('GET', '/graph/documents/:documentId', { pathParameters: { documentId: 'document_id' } })],
      responseMapping: 'HTTP response { document } includes every MCP context field; Phase 1 strips HTTP-only extra public fields if exact shape is required.',
    },
    adapterStatus: 'ready',
    runtimeExposure: ['user'],
    sourceAnchors: [`${graphMcp}:49`, `${graphHttp}/documents.py:/graph/documents/{document_id}`],
  },
];


/** Narrow seam for tests; production defaults to the Gateway-owned HTTP caller. */
export type ModuleHttpCall = (
  moduleId: ModuleId,
  request: ModuleHttpRequest,
) => Promise<GatewayJsonResponse>;

/**
 * Native module HTTP Tools do not own a child-process or socket lifecycle, but
 * expose the same session shape that the stream owns and closes in `finally`.
 */
export type ModuleHttpToolsSession = {
  readonly tools: StructuredToolInterface[];
  readonly close: () => Promise<void>;
  /** 模块检索工具的引用收集（T10 双链路证据：chunk 引用 / 图谱路径注入 message_completed.citations）。 */
  readonly citationsSink: ModuleCitationsSink;
};

export type CreateModuleHttpToolsInput = {
  /** Authenticated Gateway session context. It is deliberately not a Tool argument. */
  user: UserContext;
  activeModule: ModuleId;
  /** Test seam. Production always uses @ff/gateway callModuleJson(). */
  callModuleJson?: ModuleHttpCall;
  /** 测试/stream 注入点：外部持有 sink 以便 run 结束后读取 citations/retrievalAttempts。 */
  citationsSink?: ModuleCitationsSink;
};


const dreamPhaseSchema = z.enum([
  'extract_links',
  'refresh_embeddings',
  'health_check',
  'review_queue_summary',
]);

const tableFilterSchema = z.record(z.string(), z.unknown());

const TOOL_SCHEMAS = {
  traditional_search: z.object({
    query: z.string().min(1).max(500),
    limit: z.number().int().min(1).max(30).optional().default(10),
    source_id: z.string().optional(),
    document_id: z.string().optional(),
    file_types: z.array(z.string()).optional(),
  }).strict(),
  traditional_query_table: z.object({
    query: z.string().max(500).optional(),
    operation: z.string().optional(),
    aggregate: z.string().optional(),
    table_id: z.string().optional(),
    source_id: z.string().optional(),
    document_id: z.string().optional(),
    sheet_name: z.string().optional(),
    column: z.string().optional(),
    group_by: z.string().optional(),
    sort_column: z.string().optional(),
    sort_direction: z.string().optional(),
    filters: z.array(tableFilterSchema).optional(),
    columns: z.array(z.string()).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }).strict(),
  traditional_get_document: z.object({
    document_id: z.string().min(1),
    include_chunks: z.boolean().optional().default(true),
    include_tables: z.boolean().optional().default(true),
  }).strict(),
  traditional_list_sources: z.object({}).strict(),
  traditional_get_job: z.object({ job_id: z.string().min(1) }).strict(),
  graph_search: z.object({
    query: z.string().min(1).max(2_000),
    limit: z.number().int().min(1).max(30).optional().default(10),
    source_id: z.string().optional(),
    mode: z.enum(['auto', 'local', 'global', 'hybrid', 'naive', 'mix']).optional().default('mix'),
  }).strict(),
  graph_list_sources: z.object({}).strict(),
  graph_get_document: z.object({ document_id: z.string().min(1) }).strict(),
} as const;

type ToolArguments = Record<string, unknown>;
type ModuleToolOutput = { content: string; status: 'success' | 'error' };

/** T10 双链路证据：模块检索工具的引用收集 sink（与 global profile 的 citationsSink 平行）。 */
export type ModuleCitationsSink = {
  citations: GlobalChatCitation[];
  /** 每次检索工具调用记一条（成功与否都记），供 contextTrace.route 判定 retrieve。 */
  retrievalAttempts: string[];
};

const MODULE_CITATION_CAP = 8;

function truncateExcerpt(value: string, maxLength = 300): string {
  const text = String(value ?? '').trim();
  return text.length <= maxLength ? text : `${text.slice(0, maxLength)}…`;
}

/** traditional_search 结果 → chunk 证据引用（文档证据形态）。 */
function citationsFromTraditionalSearch(body: unknown): GlobalChatCitation[] {
  const results = isRecord(body) && Array.isArray(body.results) ? body.results : [];
  return results.slice(0, MODULE_CITATION_CAP).map((result) => {
    const chunk = isRecord(result?.chunk) ? result.chunk : {};
    const document = isRecord(result?.document) ? result.document : {};
    const source = isRecord(result?.source) ? result.source : {};
    return {
      knowledgeObjectId: typeof chunk.id === 'string' ? chunk.id : '',
      sourceOriginalName: typeof document.filename === 'string' ? document.filename : '',
      scenarioId: '',
      scenarioName: typeof source.name === 'string' ? source.name : '',
      engine: 'Naive RAG' as const,
      knowledgeType: '文档证据' as const,
      excerpt: truncateExcerpt(typeof chunk.text === 'string' ? chunk.text : String(chunk.snippet ?? '')),
    };
  });
}

/** graph_search 结果 → 实体/关系路径证据 + 文本片段证据（引用组装，doc_id 锚定）。
 *  S5 单杠杆（graph 证据锚定）：chunks 转成「文档证据」引用（file_path 随 chunk 返回），
 *  含「文档编号」的 preamble chunk 前置，保证文档编号进入引用文本可被溯源提取；
 *  实体/关系的 sourceOriginalName 从 references[].file_path 聚合（替代「知识图谱」占位）。
 *  跨 source 轮转填充：CAP 被首个 source 独占会丢掉正确答案所在 source 的引用。 */
function citationsFromGraphSearch(body: unknown): GlobalChatCitation[] {
  const results = isRecord(body) && Array.isArray(body.results) ? body.results : [];
  type Bucket = {
    rels: Record<string, unknown>[];
    ents: Record<string, unknown>[];
    chks: Record<string, unknown>[];
    sourceName: string;
  };
  const buckets: Bucket[] = [];
  for (const result of results) {
    if (!isRecord(result)) continue;
    const refPaths = (Array.isArray(result.references) ? result.references : [])
      .filter(isRecord)
      .map((r) => (typeof r.file_path === 'string' ? r.file_path : ''))
      .filter(Boolean);
    const sourceName = refPaths.length > 0 ? refPaths.join('、').slice(0, 120) : '知识图谱';
    const relationships = (Array.isArray(result.relationships) ? result.relationships : [])
      .filter(isRecord);
    const entities = (Array.isArray(result.entities) ? result.entities : [])
      .filter(isRecord);
    const chunks = (Array.isArray(result.chunks) ? result.chunks : [])
      .filter(isRecord)
      .sort((a, b) => {
        const aHas = typeof a.content === 'string' && a.content.includes('文档编号');
        const bHas = typeof b.content === 'string' && b.content.includes('文档编号');
        return aHas === bHas ? 0 : aHas ? -1 : 1;
      });
    buckets.push({ rels: relationships, ents: entities, chks: chunks, sourceName });
  }

  const citations: GlobalChatCitation[] = [];
  const rel = (b: Bucket) => {
    const r = b.rels.shift();
    if (!r) return;
    const src = String(r.src_id ?? r.source ?? '');
    const tgt = String(r.tgt_id ?? r.target ?? '');
    const description = String(r.description ?? '');
    citations.push({
      knowledgeObjectId: String(r.id ?? src ?? ''),
      sourceOriginalName: b.sourceName,
      scenarioId: '',
      scenarioName: '知识图谱',
      engine: 'GraphRAG' as const,
      knowledgeType: '关系图谱' as const,
      excerpt: truncateExcerpt(`${src} → ${tgt}${description ? `：${description}` : ''}`),
    });
  };
  const ent = (b: Bucket) => {
    const e = b.ents.shift();
    if (!e) return;
    const name = String(e.entity_name ?? e.name ?? '');
    citations.push({
      knowledgeObjectId: String(e.id ?? name ?? ''),
      sourceOriginalName: b.sourceName,
      scenarioId: '',
      scenarioName: '知识图谱',
      engine: 'GraphRAG' as const,
      knowledgeType: '关系图谱' as const,
      excerpt: truncateExcerpt(`${name}：${String(e.description ?? '')}`.replace(/：$/, '')),
    });
  };
  const chk = (b: Bucket) => {
    const c = b.chks.shift();
    if (!c) return;
    citations.push({
      knowledgeObjectId: String(c.chunk_id ?? c.reference_id ?? ''),
      sourceOriginalName: typeof c.file_path === 'string' ? c.file_path : b.sourceName,
      scenarioId: '',
      scenarioName: '知识图谱',
      engine: 'GraphRAG' as const,
      knowledgeType: '文档证据' as const,
      excerpt: truncateExcerpt(typeof c.content === 'string' ? c.content : ''),
    });
  };
  // 轮转填充：第一轮先保证每个 source 至少 1 条文本片段（doc_id 锚定主力），
  // 然后 关系 → 文本片段 → 实体 跨 source 均衡，直到 CAP。
  let made = true;
  for (const b of buckets) {
    if (b.chks.length) { chk(b); made = true; }
    if (citations.length >= MODULE_CITATION_CAP) break;
  }
  let round = 0;
  while (citations.length < MODULE_CITATION_CAP && made) {
    made = false;
    const pick = (round % 3 === 0) ? 'rel' : (round % 3 === 1) ? 'chk' : 'ent';
    for (const b of buckets) {
      if (pick === 'rel' && b.rels.length) { rel(b); made = true; }
      else if (pick === 'chk' && b.chks.length) { chk(b); made = true; }
      else if (pick === 'ent' && b.ents.length) { ent(b); made = true; }
      if (citations.length >= MODULE_CITATION_CAP) break;
    }
    round += 1;
  }
  return citations.slice(0, MODULE_CITATION_CAP);
}

/** 检索工具调用收尾：记录检索尝试；成功后从模块响应提取引用写入 sink。 */
function collectModuleCitations(
  definition: ModuleHttpToolDefinition,
  output: ModuleToolOutput,
  sink: ModuleCitationsSink,
): void {
  if (definition.toolName !== 'traditional_search' && definition.toolName !== 'graph_search') return;
  sink.retrievalAttempts.push(definition.toolName);
  if (output.status !== 'success') return;
  let body: unknown = null;
  try {
    body = JSON.parse(output.content);
  } catch {
    return;
  }
  const citations = definition.toolName === 'traditional_search'
    ? citationsFromTraditionalSearch(body)
    : citationsFromGraphSearch(body);
  for (const citation of citations) sink.citations.push(citation);
}

function getToolSchema(name: string) {
  const schema = TOOL_SCHEMAS[name as keyof typeof TOOL_SCHEMAS];
  if (!schema) throw new Error(`M3 module HTTP Tool 缺少 Zod schema: ${name}`);
  return schema;
}

function definedFields(input: ToolArguments, fields: readonly string[]): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const fieldName of fields) {
    if (input[fieldName] !== undefined) body[fieldName] = input[fieldName];
  }
  return body;
}

function queryString(input: ToolArguments, fields: readonly string[]): string | undefined {
  const params = new URLSearchParams();
  for (const fieldName of fields) {
    const value = input[fieldName];
    if (value !== undefined && value !== null) params.set(fieldName, String(value));
  }
  const result = params.toString();
  return result || undefined;
}

function requiredString(input: ToolArguments, fieldName: string): string {
  const value = input[fieldName];
  if (typeof value !== 'string' || !value) throw new Error(`validated Tool missing ${fieldName}`);
  return value;
}

function encodedPath(path: string, value: string): string {
  return `${path}/${encodeURIComponent(value)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSuccess(response: GatewayJsonResponse): boolean {
  return response.status >= 200 && response.status < 300;
}

function moduleErrorOutput(response: GatewayJsonResponse): ModuleToolOutput {
  const body = isRecord(response.body) ? response.body : {};
  const detail = isRecord(body.detail) ? body.detail : body;
  const fallbackCode = response.status === 401
    ? 'unauthorized'
    : response.status === 403
      ? 'forbidden'
      : response.status === 404
        ? 'not_found'
        : 'module_http_error';
  const error = typeof detail.error === 'string' ? detail.error : fallbackCode;
  const message = typeof detail.message === 'string' ? detail.message : `模块 HTTP 请求失败（${response.status}）`;
  return { content: JSON.stringify({ error, message, status: response.status }), status: 'error' };
}

function successOutput(response: GatewayJsonResponse): ModuleToolOutput {
  return { content: JSON.stringify(response.body ?? null), status: 'success' };
}

function callFailureOutput(error: unknown): ModuleToolOutput {
  if (error && typeof error === 'object' && 'code' in error && 'message' in error) {
    const code = typeof error.code === 'string' ? error.code : 'module_unavailable';
    const message = typeof error.message === 'string' ? error.message : '模块 HTTP 调用失败';
    return { content: JSON.stringify({ error: code, message }), status: 'error' };
  }
  return { content: JSON.stringify({ error: 'module_unavailable', message: '模块 HTTP 调用失败' }), status: 'error' };
}

async function callModule(
  call: ModuleHttpCall,
  moduleId: ModuleId,
  user: UserContext,
  request: Omit<ModuleHttpRequest, 'user'>,
): Promise<GatewayJsonResponse> {
  return call(moduleId, { ...request, user });
}

async function runSimpleRequest(
  call: ModuleHttpCall,
  moduleId: ModuleId,
  user: UserContext,
  request: Omit<ModuleHttpRequest, 'user'>,
): Promise<ModuleToolOutput> {
  try {
    const response = await callModule(call, moduleId, user, request);
    return isSuccess(response) ? successOutput(response) : moduleErrorOutput(response);
  } catch (error) {
    return callFailureOutput(error);
  }
}

function graphDocumentContext(body: unknown): unknown {
  if (!isRecord(body) || !isRecord(body.document)) return body;
  const document = body.document;
  return {
    document: {
      id: document.id,
      source_id: document.source_id,
      original_filename: document.original_filename,
      file_type: document.file_type,
      status: document.status,
      metadata: document.metadata,
      content_text: document.content_text,
      created_at: document.created_at,
      updated_at: document.updated_at,
    },
  };
}

async function runTraditionalDocumentTool(
  input: ToolArguments,
  user: UserContext,
  call: ModuleHttpCall,
): Promise<ModuleToolOutput> {
  try {
    const documentId = requiredString(input, 'document_id');
    const documentPath = encodedPath('/traditional/documents', documentId);
    const documentResponse = await callModule(call, 'traditional-rag', user, { method: 'GET', path: documentPath });
    if (!isSuccess(documentResponse)) return moduleErrorOutput(documentResponse);

    const result: Record<string, unknown> = isRecord(documentResponse.body) ? { ...documentResponse.body } : { document: documentResponse.body };
    if (input.include_chunks !== false) {
      const chunksResponse = await callModule(call, 'traditional-rag', user, { method: 'GET', path: `${documentPath}/chunks` });
      if (!isSuccess(chunksResponse)) return moduleErrorOutput(chunksResponse);
      if (isRecord(chunksResponse.body) && 'chunks' in chunksResponse.body) result.chunks = chunksResponse.body.chunks;
    }
    if (input.include_tables !== false) {
      const tablesResponse = await callModule(call, 'traditional-rag', user, { method: 'GET', path: `${documentPath}/tables` });
      if (!isSuccess(tablesResponse)) return moduleErrorOutput(tablesResponse);
      if (isRecord(tablesResponse.body) && 'tables' in tablesResponse.body) result.tables = tablesResponse.body.tables;
    }
    return { content: JSON.stringify(result), status: 'success' };
  } catch (error) {
    return callFailureOutput(error);
  }
}

async function runGraphDocumentTool(
  input: ToolArguments,
  user: UserContext,
  call: ModuleHttpCall,
): Promise<ModuleToolOutput> {
  try {
    const response = await callModule(call, 'graph-rag', user, {
      method: 'GET',
      path: encodedPath('/graph/documents', requiredString(input, 'document_id')),
    });
    return isSuccess(response)
      ? { content: JSON.stringify(graphDocumentContext(response.body)), status: 'success' }
      : moduleErrorOutput(response);
  } catch (error) {
    return callFailureOutput(error);
  }
}

async function invokeModuleHttpTool(
  definition: ModuleHttpToolDefinition,
  input: ToolArguments,
  user: UserContext,
  call: ModuleHttpCall,
): Promise<ModuleToolOutput> {
  switch (definition.toolName) {
    case 'traditional_search': {
      // 全局检索默认参数（系统接入页设置）：工具未显式传 limit 时用全局默认；
      // 相似度阈值总是注入（0/未设置=不过滤，模块行为不变）。
      const defaults = await getTraditionalSearchDefaults();
      const body = definedFields(input, ['query', 'limit', 'source_id', 'document_id', 'file_types']) as Record<string, unknown>;
      if (body.limit === undefined && defaults.limit !== null) body.limit = defaults.limit;
      if (defaults.minScore !== null && defaults.minScore > 0) body.min_score = defaults.minScore;
      return runSimpleRequest(call, 'traditional-rag', user, { method: 'POST', path: '/traditional/search', body });
    }
    case 'traditional_query_table':
      return runSimpleRequest(call, 'traditional-rag', user, { method: 'POST', path: '/traditional/tables/query', body: definedFields(input, ['query', 'operation', 'aggregate', 'table_id', 'source_id', 'document_id', 'sheet_name', 'column', 'group_by', 'sort_column', 'sort_direction', 'filters', 'columns', 'limit']) });
    case 'traditional_get_document':
      return runTraditionalDocumentTool(input, user, call);
    case 'traditional_list_sources':
      return runSimpleRequest(call, 'traditional-rag', user, { method: 'GET', path: '/traditional/sources' });
    case 'traditional_get_job':
      return runSimpleRequest(call, 'traditional-rag', user, { method: 'GET', path: encodedPath('/traditional/jobs', requiredString(input, 'job_id')) });
    case 'graph_search':
      return runSimpleRequest(call, 'graph-rag', user, { method: 'POST', path: '/graph/search', body: definedFields(input, ['query', 'limit', 'source_id', 'mode']) });
    case 'graph_list_sources':
      return runSimpleRequest(call, 'graph-rag', user, { method: 'GET', path: '/graph/sources' });
    case 'graph_get_document':
      return runGraphDocumentTool(input, user, call);
    default:
      throw new Error(`M3 module HTTP Tool has no invocation plan: ${definition.toolName}`);
  }
}

function createNativeTool(
  definition: ModuleHttpToolDefinition,
  user: UserContext,
  call: ModuleHttpCall,
  citationsSink: ModuleCitationsSink,
): StructuredToolInterface {
  const schema = getToolSchema(definition.toolName);
  return tool(
    async (input: ToolArguments, ...runtimeArgs: unknown[]) => {
      const output = await invokeModuleHttpTool(definition, input, user, call);
      collectModuleCitations(definition, output, citationsSink);
      const runtime = runtimeArgs[0];
      const toolCall = isRecord(runtime) && isRecord(runtime.toolCall) ? runtime.toolCall : null;
      const toolCallId = toolCall && typeof toolCall.id === 'string' ? toolCall.id : null;
      if (output.status === 'error' && toolCallId) {
        return new ToolMessage({
          content: output.content,
          name: definition.toolName,
          status: 'error',
          tool_call_id: toolCallId,
        });
      }
      return output.content;
    },
    {
      name: definition.toolName,
      description: `通过受保护的 ${definition.mcpServerName} 模块 HTTP API 调用 ${definition.toolName}。`,
      schema,
    },
  ) as StructuredToolInterface;
}

function visibleModuleDefinitions(user: UserContext, activeModule: ModuleId): ModuleHttpToolDefinition[] {
  return MODULE_HTTP_TOOL_MATRIX.filter((definition) => (
    definition.moduleId === activeModule
    && definition.adapterStatus === 'ready'
    && (
      definition.runtimeExposure.includes('user')
      || (user.isAdmin && definition.runtimeExposure.includes('admin'))
    )
  )) as ModuleHttpToolDefinition[];
}

/**
 * Creates the regular non-global native Tool surface. User context is captured
 * from the authenticated Gateway session, never from model Tool input.
 */
export function createModuleHttpTools(input: CreateModuleHttpToolsInput): ModuleHttpToolsSession {
  const call = input.callModuleJson ?? callModuleJson;
  const citationsSink: ModuleCitationsSink = input.citationsSink ?? { citations: [], retrievalAttempts: [] };
  return {
    tools: visibleModuleDefinitions(input.user, input.activeModule)
      .map((definition) => createNativeTool(definition, input.user, call, citationsSink)),
    close: async () => {},
    citationsSink,
  };
}

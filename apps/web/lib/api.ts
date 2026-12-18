export type ApiErrorBody = {
  error: string;
  message: string;
};

export type User = {
  id: string;
  username: string;
  display_name?: string;
  is_admin: boolean;
  organization_id: string;
  team_ids: string[];
};

export type RegistrationTeam = {
  id: string;
  name: string;
};

export type Team = RegistrationTeam & {
  organization_id: string;
  active: boolean;
  registration_enabled: boolean;
  is_default: boolean;
  sort_order: number;
};

export type FileRecord = {
  id: string;
  name: string;
  size_bytes: number;
  mime_type: string | null;
  visibility: "private" | "team" | "company";
  team_id: string | null;
  review_status: "awaiting_review" | "ready" | "rejected";
  reject_reason: string | null;
  uploaded_by_user_id: string;
  uploaded_by_username: string;
  module_document_id: string | null;
  pipeline_engine: "traditional" | "graph" | null;
  created_at: string;
  updated_at: string;
};

export type RegistrationTeamsResponse = {
  teams: RegistrationTeam[];
};

export type LoginResponse = {
  token: string;
  token_type: "Bearer";
  user: User;
};

export type RegisterResponse = {
  user: User;
};

export type HealthResponse = {
  status: string;
  service: string;
};

export type PlatformModule = {
  id: string;
  name: string;
};

export type ModuleHealth = {
  module_id?: string;
  service?: string;
  status: string;
  message?: string;
};


export type TraditionalSource = {
  id: string;
  name: string;
  description: string;
  kind: "private" | "public";
  owner_user_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type TraditionalDocument = {
  id: string;
  source_id: string;
  original_filename: string;
  file_type: "pdf" | "docx" | "csv" | "xlsx" | "markdown" | "txt";
  status: "uploaded" | "processing" | "ready" | "failed" | "archived" | string;
  content_hash: string | null;
  storage_path: string | null;
  metadata: Record<string, unknown>;
  uploaded_by: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type TraditionalJob = {
  id: string;
  document_id: string | null;
  source_id: string | null;
  status: "uploaded" | "parsing" | "chunking" | "embedding" | "ready" | "failed" | string;
  stage: string;
  error: Record<string, unknown> | null;
  created_by: string;
  created_at: string;
  updated_at: string;
};

export type TraditionalChunk = {
  id: string;
  document_id: string;
  source_id: string;
  chunk_index: number;
  chunk_text: string;
  metadata: Record<string, unknown>;
  embedding_model: string;
  embedding_dimensions: number;
  created_at: string;
};

export type TraditionalTable = {
  id: string;
  document_id: string;
  source_id: string;
  table_index: number;
  sheet_name: string;
  columns: Array<{ name: string; type: string; index: number; non_null_count: number }>;
  row_count: number;
  metadata: Record<string, unknown>;
  created_at: string;
};

export type TraditionalTableQueryInput = {
  query?: string;
  operation?: "filter" | "sort" | "count" | "sum" | "average" | "min" | "max" | "group";
  aggregate?: "count" | "sum" | "average" | "min" | "max";
  table_id?: string;
  source_id?: string;
  document_id?: string;
  sheet_name?: string;
  column?: string;
  group_by?: string;
  sort_column?: string;
  sort_direction?: "asc" | "desc";
  filters?: Array<{ column: string; op: string; value: unknown }>;
  columns?: string[];
  limit?: number;
};

export type TraditionalTableQueryResponse = {
  table: TraditionalTable;
  result: {
    kind: "rows" | "scalar" | "groups";
    rows?: Array<{ row_index: number; values: Record<string, unknown> }>;
    value?: unknown;
    groups?: Array<{ group: string; value: unknown; row_count: number }>;
    total_matched?: number;
    returned?: number;
    total_groups?: number;
    matched_numeric_rows?: number;
    plan: Record<string, unknown>;
    references: { row_indices: number[]; columns: string[] };
  };
  generated_at: string;
};

export type TraditionalSearchInput = {
  query: string;
  limit?: number;
  source_id?: string;
  document_id?: string;
  file_types?: TraditionalDocument["file_type"][];
};

export type TraditionalSearchResult = {
  chunk: {
    id: string;
    document_id: string;
    source_id: string;
    chunk_index: number;
    text: string;
    snippet: string;
    metadata: Record<string, unknown>;
    embedding_model: string;
    embedding_dimensions: number;
    created_at: string;
  };
  score: number;
  match_types: string[];
  rank_details: Record<string, { rank: number; raw_score?: number }>;
  document: {
    id: string;
    filename: string;
    file_type: TraditionalDocument["file_type"];
    status: string;
    metadata: Record<string, unknown>;
    created_at: string;
  };
  source: {
    id: string;
    name: string;
    kind: "private" | "public";
    owner_user_id: string | null;
  };
  references: {
    segments: unknown[];
    segment_start: number | null;
    segment_end: number | null;
    tables: unknown[];
    images: string[];
    pages: unknown;
  };
};

export type TraditionalSearchResponse = {
  query: string;
  limit: number;
  results: TraditionalSearchResult[];
  diagnostics: Array<Record<string, unknown>>;
  filters: Record<string, unknown>;
  fusion: Record<string, unknown>;
};

export type GraphSource = {
  id: string;
  name: string;
  description: string;
  kind: "private" | "public";
  workspace: string;
  owner_user_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type GraphDocument = {
  id: string;
  source_id: string;
  original_filename: string;
  file_type: "markdown" | "txt" | "text" | string;
  status: "processing" | "ready" | "failed" | "archived" | string;
  content_hash: string | null;
  metadata: Record<string, unknown>;
  uploaded_by: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  content_text?: string;
};

export type GraphSearchMode = "auto" | "local" | "global" | "hybrid" | "naive" | "mix";

export type GraphStats = {
  entities: number;
  entity_rows: number;
  relations: number;
  sources: number;
  sample_entities: string[];
  duplicate_candidates: string[];
};

export type GraphSearchInput = {
  query: string;
  limit?: number;
  source_id?: string;
  mode?: GraphSearchMode;
  chunk_top_k?: number;
  max_total_tokens?: number;
  enable_rerank?: boolean;
};

export type GraphSearchResult = {
  source_id: string;
  source_name: string;
  source_kind: "private" | "public" | "team";
  workspace: string;
  mode: GraphSearchMode | string;
  context: string;
};

export type GraphSearchResponse = {
  query: string;
  limit: number;
  mode: GraphSearchMode | string;
  results: GraphSearchResult[];
  degraded_sources?: string[];
};

export type GraphAskResponse = {
  query: string;
  answer: string;
  citations: unknown[];
  degraded_sources?: string[];
  note: string;
};


export type NanoChunk = {
  id: string;
  page_id: string;
  source_id: string;
  slug: string;
  chunk_index: number;
  chunk_text: string;
  content_hash: string;
  embedding_model: string;
  embedding_dimensions: number;
  created_at: string;
  updated_at: string;
};

export type NanoSearchResult = {
  chunk_id: string;
  page_id: string;
  source_id: string;
  source_kind: "private" | "public";
  source_name: string;
  slug: string;
  title: string;
  chunk_index: number;
  snippet: string;
  score: number;
  match_types: string[];
};

export type NanoLink = {
  id: string;
  source_id: string;
  from_page_id: string;
  from_slug: string;
  to_source_id: string | null;
  to_slug: string;
  link_type: string;
  context: string | null;
  confidence: number;
  created_by: string;
  created_at: string;
};

export type FactSubmissionStatus = "pending_review" | "needs_changes" | "approved" | "rejected";

export type FactSubmission = {
  id: string;
  target_source_id: string;
  submitted_by: string;
  raw_claim: string;
  raw_evidence_text: string | null;
  raw_evidence_url: string | null;
  raw_context: string | null;
  warnings: unknown[];
  status: FactSubmissionStatus;
  normalized_candidates: unknown[];
  created_at: string;
  updated_at: string;
};

export type NanoFact = {
  id: string;
  source_id: string;
  submission_id: string;
  entity_slug: string | null;
  fact: string;
  kind: string;
  confidence: number;
  notability: string;
  context: string | null;
  valid_from: string | null;
  valid_until: string | null;
  claim_metric: string | null;
  claim_value: number | null;
  claim_unit: string | null;
  claim_period: string | null;
  evidence_url: string | null;
  evidence_quote: string | null;
  approved_by: string;
  approved_at: string;
  submitted_by?: string;
  submission_status?: string;
  created_at: string;
  updated_at: string;
};

export type FactCandidate = {
  entity_slug: string | null;
  fact: string;
  kind: string;
  confidence: number;
  notability: string;
  claim_metric?: string;
  claim_value?: number;
  claim_unit?: string;
  claim_period?: string;
  evidence_quote?: string;
  normalization_confidence: number;
  warnings: unknown[];
};

export type ApprovedFactInput = {
  entity_slug?: string | null;
  fact: string;
  kind: string;
  confidence: number;
  notability: string;
  context?: string | null;
  valid_from?: string | null;
  valid_until?: string | null;
  claim_metric?: string | null;
  claim_value?: number | null;
  claim_unit?: string | null;
  claim_period?: string | null;
  evidence_url?: string | null;
  evidence_quote?: string | null;
};

export type FactReviewAction = "approve" | "reject" | "request_changes";

export type AuditLog = {
  id: string;
  actor_user_id: string;
  action: string;
  target_type: string;
  target_id: string;
  previous_status: string | null;
  next_status: string | null;
  review_comment: string | null;
  payload: Record<string, unknown>;
  created_at: string;
};

export type FactReviewResult = {
  submission: FactSubmission;
  fact: NanoFact | null;
  audit_log: AuditLog;
};

export type DreamTargetType = "user_source" | "public_source" | "review_queue";

export type DreamTarget = {
  type: DreamTargetType;
  sourceId?: string;
  userId?: string;
  targetSourceId?: string;
};

export type DreamPhase = "extract_links" | "refresh_embeddings" | "health_check" | "review_queue_summary";

export type DreamRunStatus = "pending" | "running" | "clean" | "ok" | "partial" | "skipped" | "failed";

export type DreamPhaseStatus = "pending" | "running" | "clean" | "ok" | "skipped" | "failed";

export type DreamPhaseResult = {
  phase: string;
  status: DreamPhaseStatus | string;
  durationMs: number;
  summary: string;
  details?: Record<string, unknown>;
  error?: Record<string, unknown>;
};

export type DreamReport = {
  schema_version: string;
  run_id: string;
  target: DreamTarget;
  status: DreamRunStatus;
  dry_run: boolean;
  requested_phases: string[];
  started_at: string;
  finished_at: string;
  duration_ms: number;
  phases: DreamPhaseResult[];
  totals: Record<string, unknown>;
};

export type DreamRunSummary = {
  id: string;
  target: DreamTarget;
  triggered_by: string;
  triggered_by_user_id: string | null;
  dry_run: boolean;
  status: DreamRunStatus;
  requested_phases: string[];
  totals: Record<string, unknown>;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
};

export type DreamLock = {
  id: string;
  target_type: DreamTargetType;
  target_source_id: string | null;
  target_user_id: string | null;
  holder_id: string;
  holder_host: string | null;
  acquired_at: string;
  ttl_expires_at: string;
};

export type DreamStatus = {
  checked_at: string;
  active_locks: DreamLock[];
  recent_runs: DreamRunSummary[];
  recent_failures: DreamRunSummary[];
};

export type AgentModuleId = "traditional-rag" | "graph-rag";

export type AgentConversation = {
  id: string;
  user_id: string;
  username?: string;
  active_module: AgentModuleId | string;
  title: string;
  status: string;
  thread_id: string;
  latest_checkpoint_id: string | null;
  checkpoint_bootstrapped_at: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

export type AgentCheckpointMessage = {
  id: string | null;
  type: string;
  role: "user" | "assistant" | "tool" | "system" | string;
  content: unknown;
  text: string;
  name: string | null;
  tool_call_id: string | null;
  tool_calls: unknown[];
  invalid_tool_calls: unknown[];
  usage_metadata: unknown;
  response_metadata: Record<string, unknown>;
  status: string | null;
  raw: Record<string, unknown>;
};

export type AgentRunStatus = "pending" | "running" | "completed" | "failed" | "cancelled";

export type AgentRun = {
  id: string;
  conversation_id: string;
  user_id?: string;
  thread_id: string;
  status: AgentRunStatus;
  provider: string | null;
  model: string | null;
  active_module: string;
  input_message_id: string | null;
  output_message_id: string | null;
  langsmith_run_id: string | null;
  langsmith_trace_id: string | null;
  run_name: string | null;
  tags: unknown[];
  stream_protocol: string | null;
  stream_version: string | null;
  last_event_seq: number;
  latest_checkpoint_id: string | null;
  token_usage: Record<string, unknown>;
  error: Record<string, unknown> | null;
  metadata: Record<string, unknown>;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
};

export type AgentToolCall = {
  id: string;
  run_id: string;
  conversation_id: string;
  tool_name: string;
  arguments: unknown;
  result_summary: string | null;
  result: unknown;
  status: "pending" | "running" | "completed" | "failed" | "skipped" | string;
  error: unknown;
  sequence: number;
  langchain_tool_call_id: string | null;
  node_name: string | null;
  namespace: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
};

export type AgentConversationDetails = {
  conversation: AgentConversation;
  messages: AgentCheckpointMessage[];
  message_source: string;
  checkpoint_id: string | null;
  runs: AgentRun[];
};

export type AgentRunDetails = {
  run: AgentRun;
  tool_calls: AgentToolCall[];
  events: unknown[];
};

export type AgentStreamEventName = "run_started" | "tool_call_started" | "tool_call_finished" | "message_delta" | "message_completed" | "run_completed" | "error";

export type AgentStreamEvent = {
  event: AgentStreamEventName | string;
  data: any;
  id?: string;
};

export type SystemSnapshot = {
  platform: Loadable<HealthResponse>;
  agentGateway: Loadable<HealthResponse>;
  modules: Loadable<PlatformModule[]>;
  moduleHealth: Loadable<ModuleHealth[]>;
};

export type Loadable<T> =
  | { status: "ready"; data: T }
  | { status: "error"; message: string };

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

const defaultPlatformBaseUrl = "/api/platform";
const defaultAgentBaseUrl = "/api/agent";

export const platformBaseUrl = normalizeBaseUrl(process.env.NEXT_PUBLIC_API_BASE_URL ?? defaultPlatformBaseUrl);
export const agentGatewayBaseUrl = normalizeBaseUrl(
  process.env.NEXT_PUBLIC_AGENT_GATEWAY_BASE_URL ?? defaultAgentBaseUrl,
);

const getRequestCacheTtlMs = 5_000;
const getRequestCache = new Map<string, { expiresAt: number; promise: Promise<unknown> }>();

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

function getRequestCacheKey(baseUrl: string, path: string, token?: string | null): string {
  return `${baseUrl} ${path} ${token ?? ""}`;
}

async function requestJson<T>(
  baseUrl: string,
  path: string,
  input: {
    method?: string;
    token?: string | null;
    body?: unknown;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const method = input.method ?? "GET";
  const isGet = method.toUpperCase() === "GET";

  if (isGet) {
    const key = getRequestCacheKey(baseUrl, path, input.token);
    const cached = getRequestCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.promise as Promise<T>;

    const promise = requestJsonUncached<T>(baseUrl, path, { ...input, method, signal: undefined });
    getRequestCache.set(key, { expiresAt: Date.now() + getRequestCacheTtlMs, promise });
    promise.catch(() => {
      if (getRequestCache.get(key)?.promise === promise) getRequestCache.delete(key);
    });
    return promise;
  }

  const result = await requestJsonUncached<T>(baseUrl, path, { ...input, method });
  getRequestCache.clear();
  return result;
}

async function requestJsonUncached<T>(
  baseUrl: string,
  path: string,
  input: {
    method?: string;
    token?: string | null;
    body?: unknown;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: input.method ?? "GET",
    signal: input.signal,
    headers: {
      Accept: "application/json",
      ...(input.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(input.token ? { Authorization: `Bearer ${input.token}` } : {}),
    },
    body: input.body === undefined ? undefined : JSON.stringify(input.body),
  });

  const contentType = response.headers.get("content-type") ?? "";
  const data = contentType.includes("application/json") ? await response.json().catch(() => null) : null;

  if (!response.ok) {
    const errorBody = data as (Partial<ApiErrorBody> & { detail?: string | Partial<ApiErrorBody> }) | null;
    const detail = errorBody?.detail;
    const detailObject = typeof detail === "object" && detail !== null ? detail : null;
    throw new ApiClientError(
      response.status,
      errorBody?.error ?? detailObject?.error ?? `http_${response.status}`,
      errorBody?.message ?? detailObject?.message ?? (typeof detail === "string" ? detail : `请求失败：HTTP ${response.status}`),
    );
  }

  return data as T;
}

async function requestFormData<T>(
  baseUrl: string,
  path: string,
  input: {
    token?: string | null;
    body: FormData;
    signal?: AbortSignal;
  },
): Promise<T> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    signal: input.signal,
    headers: {
      Accept: "application/json",
      ...(input.token ? { Authorization: `Bearer ${input.token}` } : {}),
    },
    body: input.body,
  });

  const contentType = response.headers.get("content-type") ?? "";
  const data = contentType.includes("application/json") ? await response.json().catch(() => null) : null;

  if (!response.ok) {
    const errorBody = data as (Partial<ApiErrorBody> & { detail?: string | Partial<ApiErrorBody> }) | null;
    const detail = errorBody?.detail;
    const detailObject = typeof detail === "object" && detail !== null ? detail : null;
    throw new ApiClientError(
      response.status,
      errorBody?.error ?? detailObject?.error ?? `http_${response.status}`,
      errorBody?.message ?? detailObject?.message ?? (typeof detail === "string" ? detail : `请求失败：HTTP ${response.status}`),
    );
  }

  return data as T;
}

async function toLoadable<T>(fn: () => Promise<T>): Promise<Loadable<T>> {
  try {
    return { status: "ready", data: await fn() };
  } catch (error) {
    return { status: "error", message: describeApiError(error) };
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && (error.name === "AbortError" || error.message.toLowerCase().startsWith("signal")))
  );
}

export function describeApiError(error: unknown): string {
  if (isAbortError(error)) return "请求已取消";
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof TypeError) return "无法连接服务，请确认本地进程已启动";
  if (error instanceof Error) return error.message;
  return String(error);
}

export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiClientError && error.status === 401;
}

export const platformApi = {
  health(signal?: AbortSignal) {
    return requestJson<HealthResponse>(platformBaseUrl, "/health", { signal });
  },
  modules(signal?: AbortSignal) {
    return requestJson<{ modules: PlatformModule[] }>(platformBaseUrl, "/modules", { signal });
  },
  modulesHealth(signal?: AbortSignal) {
    return requestJson<{ modules: ModuleHealth[] }>(platformBaseUrl, "/modules/health", { signal });
  },
  registrationTeams(signal?: AbortSignal) {
    return requestJson<RegistrationTeamsResponse>(
      platformBaseUrl,
      "/auth/registration-teams",
      { signal },
    );
  },
  register(
    input: {
      username: string;
      password: string;
      displayName?: string;
      teamId?: string;
    },
    signal?: AbortSignal,
  ) {
    return requestJson<RegisterResponse>(platformBaseUrl, "/auth/register", {
      method: "POST",
      body: {
        username: input.username,
        password: input.password,
        display_name: input.displayName,
        ...(input.teamId ? { team_id: input.teamId } : {}),
      },
      signal,
    });
  },
  login(input: { username: string; password: string }, signal?: AbortSignal) {
    return requestJson<LoginResponse>(platformBaseUrl, "/auth/login", {
      method: "POST",
      body: input,
      signal,
    });
  },
  me(token?: string | null, signal?: AbortSignal) {
    return requestJson<{ user: User }>(platformBaseUrl, "/auth/me", { token, signal });
  },
  logout(token?: string | null, signal?: AbortSignal) {
    return requestJson<{ ok: boolean }>(platformBaseUrl, "/auth/logout", { method: "POST", token, signal });
  },
};

// 文件库：三档权限上传 + 审核。
export const filesApi = {
  list(token: string, signal?: AbortSignal) {
    return requestJson<{ files: FileRecord[] }>(platformBaseUrl, "/files", { token, signal });
  },
  upload(token: string, input: { file: File; visibility: "private" | "team" | "company" }, signal?: AbortSignal) {
    const form = new FormData();
    form.set("file", input.file);
    form.set("visibility", input.visibility);
    return requestFormData<{ file: FileRecord }>(platformBaseUrl, "/files", { token, body: form, signal });
  },
  review(token: string, fileId: string, input: { action: "approve" | "reject"; note?: string }, signal?: AbortSignal) {
    return requestJson<{ file: FileRecord }>(platformBaseUrl, `/files/${encodeURIComponent(fileId)}/review`, {
      method: "POST",
      token,
      body: input,
      signal,
    });
  },
  // 管线页入库触发：选引擎/配参数后开始处理（后台执行，进度另行轮询）。
  process(
    token: string,
    fileId: string,
    input: { engine: "traditional" | "graph"; chunkSize?: number; chunkOverlap?: number },
    signal?: AbortSignal,
  ) {
    return requestJson<{ result: { engine: string; refId: string; documentId: string } }>(
      platformBaseUrl,
      `/files/${encodeURIComponent(fileId)}/process`,
      { method: "POST", token, body: input, signal },
    );
  },
  // 处理进度完成后归位入库。
  complete(token: string, fileId: string, signal?: AbortSignal) {
    return requestJson<{ file: FileRecord }>(platformBaseUrl, `/files/${encodeURIComponent(fileId)}/complete`, {
      method: "POST",
      token,
      signal,
    });
  },
  // 管理员删除文件（purge 模块数据，删除后可重新上传入库）。
  remove(token: string, fileId: string, signal?: AbortSignal) {
    return requestJson<{ deleted: true }>(platformBaseUrl, `/files/${encodeURIComponent(fileId)}`, {
      method: "DELETE",
      token,
      signal,
    });
  },
  // 预览原始文件：文本类型返回 text，PDF 等二进制返回 blob（text/blob 互斥）。
  preview: async (token: string, fileId: string, signal?: AbortSignal) => {
    const response = await fetch(`${platformBaseUrl}/files/${encodeURIComponent(fileId)}/preview`, {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok) {
      const data = contentType.includes("application/json") ? await response.json().catch(() => null) : null;
      const errorBody = data as (Partial<ApiErrorBody> & { detail?: string | Partial<ApiErrorBody> }) | null;
      const detail = errorBody?.detail;
      const detailObject = typeof detail === "object" && detail !== null ? detail : null;
      throw new ApiClientError(
        response.status,
        errorBody?.error ?? detailObject?.error ?? `http_${response.status}`,
        errorBody?.message ?? detailObject?.message ?? (typeof detail === "string" ? detail : `请求失败：HTTP ${response.status}`),
      );
    }
    if (contentType.includes("text/") || contentType.includes("application/json")) {
      return { contentType, text: await response.text(), blob: null as Blob | null };
    }
    return { contentType, text: null as string | null, blob: await response.blob() };
  },
  // 预览 docx/xlsx 解析内容（chunks 文本；csv/xlsx 为表格行渲染条目）。
  previewParsed(token: string, fileId: string, signal?: AbortSignal) {
    return requestJson<{
      preview: {
        filename: string;
        chunks: { index: number; text: string }[];
        tables?: {
          table_id: string;
          sheet_name: string | null;
          table_index: number;
          columns: string[];
          row_count: number;
          rows: { row_index: number; values: Record<string, unknown> }[];
        }[];
      };
    }>(
      platformBaseUrl,
      `/files/${encodeURIComponent(fileId)}/preview?parsed=1`,
      { token, signal },
    );
  },
};

// 团队与用户管理（变更团队仅管理员）。
export const adminApi = {
  listTeams(signal?: AbortSignal) {
    return requestJson<{ teams: Team[] }>(platformBaseUrl, "/teams", { signal });
  },
  listUsers(token: string, signal?: AbortSignal) {
    return requestJson<{ users: User[] }>(platformBaseUrl, "/admin/users", { token, signal });
  },
  updateUserTeam(token: string, userId: string, teamId: string, signal?: AbortSignal) {
    return requestJson<{ user: User }>(platformBaseUrl, `/admin/users/${encodeURIComponent(userId)}/team`, {
      method: "PUT",
      token,
      body: { teamId },
      signal,
    });
  },
  // 全局检索默认参数（Traditional RAG：返回条数 limit / 相似度阈值 min_score，null=模块默认）
  getSearchDefaults(token: string, signal?: AbortSignal) {
    return requestJson<{ defaults: { limit: number | null; min_score: number | null } }>(
      platformBaseUrl,
      "/admin/search-defaults",
      { token, signal },
    );
  },
  updateSearchDefaults(token: string, input: { limit?: number | null; minScore?: number | null }, signal?: AbortSignal) {
    return requestJson<{ defaults: { limit: number | null; min_score: number | null } }>(
      platformBaseUrl,
      "/admin/search-defaults",
      { method: "PUT", token, body: input, signal },
    );
  },
};


export const traditionalApi = {
  listSources(token: string, signal?: AbortSignal) {
    return requestJson<{ sources: TraditionalSource[] }>(platformBaseUrl, "/traditional/sources", { token, signal });
  },
  getSource(token: string, sourceId: string, signal?: AbortSignal) {
    return requestJson<{ source: TraditionalSource }>(
      platformBaseUrl,
      `/traditional/sources/${encodeURIComponent(sourceId)}`,
      { token, signal },
    );
  },
  createSource(
    token: string,
    input: { name: string; kind: "private" | "public"; description?: string },
    signal?: AbortSignal,
  ) {
    return requestJson<{ source: TraditionalSource }>(platformBaseUrl, "/traditional/sources", {
      method: "POST",
      token,
      body: input,
      signal,
    });
  },
  updateSource(
    token: string,
    sourceId: string,
    input: { name?: string; description?: string },
    signal?: AbortSignal,
  ) {
    return requestJson<{ source: TraditionalSource }>(
      platformBaseUrl,
      `/traditional/sources/${encodeURIComponent(sourceId)}`,
      { method: "PATCH", token, body: input, signal },
    );
  },
  uploadDocument(token: string, input: { source_id: string; file: File }, signal?: AbortSignal) {
    const form = new FormData();
    form.set("source_id", input.source_id);
    form.set("file", input.file);
    return requestFormData<{ document: TraditionalDocument; job: TraditionalJob }>(platformBaseUrl, "/traditional/documents", {
      token,
      body: form,
      signal,
    });
  },
  listDocuments(token: string, input: { source_id?: string } = {}, signal?: AbortSignal) {
    const params = new URLSearchParams();
    if (input.source_id) params.set("source_id", input.source_id);
    const query = params.toString();
    return requestJson<{ documents: TraditionalDocument[] }>(
      platformBaseUrl,
      `/traditional/documents${query ? `?${query}` : ""}`,
      { token, signal },
    );
  },
  getDocument(token: string, documentId: string, signal?: AbortSignal) {
    return requestJson<{ document: TraditionalDocument }>(
      platformBaseUrl,
      `/traditional/documents/${encodeURIComponent(documentId)}`,
      { token, signal },
    );
  },
  archiveDocument(token: string, documentId: string, signal?: AbortSignal) {
    return requestJson<{ document: TraditionalDocument; archived: true }>(
      platformBaseUrl,
      `/traditional/documents/${encodeURIComponent(documentId)}`,
      { method: "DELETE", token, signal },
    );
  },
  listJobs(token: string, input: { source_id?: string; document_id?: string } = {}, signal?: AbortSignal) {
    const params = new URLSearchParams();
    if (input.source_id) params.set("source_id", input.source_id);
    if (input.document_id) params.set("document_id", input.document_id);
    const query = params.toString();
    return requestJson<{ jobs: TraditionalJob[] }>(platformBaseUrl, `/traditional/jobs${query ? `?${query}` : ""}`, {
      token,
      signal,
    });
  },
  getJob(token: string, jobId: string, signal?: AbortSignal) {
    return requestJson<{ job: TraditionalJob }>(platformBaseUrl, `/traditional/jobs/${encodeURIComponent(jobId)}`, {
      token,
      signal,
    });
  },
  listDocumentChunks(token: string, documentId: string, signal?: AbortSignal) {
    return requestJson<{ chunks: TraditionalChunk[] }>(
      platformBaseUrl,
      `/traditional/documents/${encodeURIComponent(documentId)}/chunks`,
      { token, signal },
    );
  },
  searchChunks(token: string, input: { q: string; limit?: number }, signal?: AbortSignal) {
    const params = new URLSearchParams({ q: input.q });
    if (input.limit) params.set("limit", String(input.limit));
    return requestJson<{ chunks: TraditionalChunk[] }>(platformBaseUrl, `/traditional/chunks/search?${params.toString()}`, {
      token,
      signal,
    });
  },
  listTables(token: string, input: { source_id?: string; document_id?: string } = {}, signal?: AbortSignal) {
    const params = new URLSearchParams();
    if (input.source_id) params.set("source_id", input.source_id);
    if (input.document_id) params.set("document_id", input.document_id);
    const query = params.toString();
    return requestJson<{ tables: TraditionalTable[] }>(platformBaseUrl, `/traditional/tables${query ? `?${query}` : ""}`, {
      token,
      signal,
    });
  },
  listDocumentTables(token: string, documentId: string, signal?: AbortSignal) {
    return requestJson<{ tables: TraditionalTable[] }>(
      platformBaseUrl,
      `/traditional/documents/${encodeURIComponent(documentId)}/tables`,
      { token, signal },
    );
  },
  queryTables(token: string, input: TraditionalTableQueryInput, signal?: AbortSignal) {
    return requestJson<TraditionalTableQueryResponse>(platformBaseUrl, "/traditional/tables/query", {
      method: "POST",
      token,
      body: input,
      signal,
    });
  },
  search(token: string, input: TraditionalSearchInput, signal?: AbortSignal) {
    return requestJson<TraditionalSearchResponse>(platformBaseUrl, "/traditional/search", {
      method: "POST",
      token,
      body: input,
      signal,
    });
  },
};

export const graphApi = {
  listSources(token: string, signal?: AbortSignal) {
    return requestJson<{ sources: GraphSource[] }>(platformBaseUrl, "/graph/sources", { token, signal });
  },
  getSource(token: string, sourceId: string, signal?: AbortSignal) {
    return requestJson<{ source: GraphSource }>(
      platformBaseUrl,
      `/graph/sources/${encodeURIComponent(sourceId)}`,
      { token, signal },
    );
  },
  createSource(
    token: string,
    input: { name: string; kind: "private" | "public"; description?: string },
    signal?: AbortSignal,
  ) {
    return requestJson<{ source: GraphSource }>(platformBaseUrl, "/graph/sources", {
      method: "POST",
      token,
      body: input,
      signal,
    });
  },
  updateSource(
    token: string,
    sourceId: string,
    input: { name?: string; description?: string },
    signal?: AbortSignal,
  ) {
    return requestJson<{ source: GraphSource }>(
      platformBaseUrl,
      `/graph/sources/${encodeURIComponent(sourceId)}`,
      { method: "PATCH", token, body: input, signal },
    );
  },
  createTextDocument(
    token: string,
    input: { source_id: string; title?: string; text: string; metadata?: Record<string, unknown> },
    signal?: AbortSignal,
  ) {
    return requestJson<{ document: GraphDocument }>(platformBaseUrl, "/graph/documents/text", {
      method: "POST",
      token,
      body: input,
      signal,
    });
  },
  uploadDocument(token: string, input: { source_id: string; file: File }, signal?: AbortSignal) {
    const form = new FormData();
    form.set("source_id", input.source_id);
    form.set("file", input.file);
    return requestFormData<{ document: GraphDocument }>(platformBaseUrl, "/graph/documents/upload", {
      token,
      body: form,
      signal,
    });
  },
  listDocuments(token: string, input: { source_id?: string } = {}, signal?: AbortSignal) {
    const params = new URLSearchParams();
    if (input.source_id) params.set("source_id", input.source_id);
    const query = params.toString();
    return requestJson<{ documents: GraphDocument[] }>(
      platformBaseUrl,
      `/graph/documents${query ? `?${query}` : ""}`,
      { token, signal },
    );
  },
  getDocument(token: string, documentId: string, signal?: AbortSignal) {
    return requestJson<{ document: GraphDocument }>(
      platformBaseUrl,
      `/graph/documents/${encodeURIComponent(documentId)}`,
      { token, signal },
    );
  },
  deleteDocument(token: string, documentId: string, signal?: AbortSignal) {
    return requestJson<{ document: GraphDocument; archived: true }>(
      platformBaseUrl,
      `/graph/documents/${encodeURIComponent(documentId)}`,
      { method: "DELETE", token, signal },
    );
  },
  search(token: string, input: GraphSearchInput, signal?: AbortSignal) {
    return requestJson<GraphSearchResponse>(platformBaseUrl, "/graph/search", {
      method: "POST",
      token,
      body: input,
      signal,
    });
  },
  ask(token: string, input: GraphSearchInput, signal?: AbortSignal) {
    return requestJson<GraphAskResponse>(platformBaseUrl, "/graph/ask", {
      method: "POST",
      token,
      body: input,
      signal,
    });
  },
  getStats(token: string, signal?: AbortSignal) {
    return requestJson<GraphStats>(platformBaseUrl, "/graph/graph-stats", { token, signal });
  },
};

export async function readSseStream(
  response: Response,
  onEvent: (event: AgentStreamEvent) => void,
): Promise<void> {
  if (!response.body) throw new ApiClientError(response.status, "stream_unavailable", "SSE 响应没有可读取的 body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  function flushBlock(block: string) {
    const lines = block.split(/\r?\n/);
    let event = "message";
    let id: string | undefined;
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) event = line.slice("event:".length).trim();
      else if (line.startsWith("id:")) id = line.slice("id:".length).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice("data:".length).trim());
    }
    if (dataLines.length === 0) return;
    const rawData = dataLines.join("\n");
    let data: unknown = rawData;
    try {
      data = JSON.parse(rawData);
    } catch {
      // keep raw text
    }
    onEvent({ event, id, data });
  }

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\n\n/);
    buffer = parts.pop() ?? "";
    for (const part of parts) flushBlock(part);
  }
  buffer += decoder.decode();
  if (buffer.trim()) flushBlock(buffer);
}

export const agentApi = {
  health(signal?: AbortSignal) {
    return requestJson<HealthResponse>(agentGatewayBaseUrl, "/health", { signal });
  },
  createConversation(token: string, input: { active_module?: AgentModuleId; title?: string; metadata?: Record<string, unknown> }, signal?: AbortSignal) {
    return requestJson<{ conversation: AgentConversation }>(agentGatewayBaseUrl, "/agent/conversations", {
      method: "POST",
      token,
      body: { active_module: input.active_module ?? "traditional-rag", title: input.title, metadata: input.metadata },
      signal,
    });
  },
  listConversations(token: string, input: { limit?: number } = {}, signal?: AbortSignal) {
    const params = new URLSearchParams();
    if (input.limit) params.set("limit", String(input.limit));
    const query = params.toString();
    return requestJson<{ conversations: AgentConversation[] }>(
      agentGatewayBaseUrl,
      `/agent/conversations${query ? `?${query}` : ""}`,
      { token, signal },
    );
  },
  getConversation(token: string, conversationId: string, input: { message_limit?: number; run_limit?: number } = {}, signal?: AbortSignal) {
    const params = new URLSearchParams();
    if (input.message_limit) params.set("message_limit", String(input.message_limit));
    if (input.run_limit) params.set("run_limit", String(input.run_limit));
    const query = params.toString();
    return requestJson<AgentConversationDetails>(
      agentGatewayBaseUrl,
      `/agent/conversations/${encodeURIComponent(conversationId)}${query ? `?${query}` : ""}`,
      { token, signal },
    );
  },
  getRun(token: string, conversationId: string, runId: string, signal?: AbortSignal) {
    return requestJson<AgentRunDetails>(
      agentGatewayBaseUrl,
      `/agent/conversations/${encodeURIComponent(conversationId)}/runs/${encodeURIComponent(runId)}`,
      { token, signal },
    );
  },
  async streamConversation(
    token: string,
    conversationId: string,
    input: { message: string; mode?: "default" | "admin_review" },
    onEvent: (event: AgentStreamEvent) => void,
    signal?: AbortSignal,
  ) {
    const response = await fetch(`${agentGatewayBaseUrl}/agent/conversations/${encodeURIComponent(conversationId)}/stream`, {
      method: "POST",
      signal,
      headers: {
        Accept: "text/event-stream",
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(input.mode === "admin_review" ? input : { message: input.message }),
    });

    if (!response.ok) {
      const data = await response.json().catch(() => null);
      const errorBody = data as Partial<ApiErrorBody> | null;
      throw new ApiClientError(
        response.status,
        errorBody?.error ?? `http_${response.status}`,
        errorBody?.message ?? `请求失败：HTTP ${response.status}`,
      );
    }

    await readSseStream(response, onEvent);
  },
};

export async function loadSystemSnapshot(token: string, signal?: AbortSignal): Promise<SystemSnapshot> {
  const [platform, agentGateway, modules, moduleHealth] = await Promise.all([
    toLoadable(() => platformApi.health(signal)),
    toLoadable(() => agentApi.health(signal)),
    toLoadable(async () => (await platformApi.modules(signal)).modules),
    toLoadable(async () => (await platformApi.modulesHealth(signal)).modules),
  ]);

  return { platform, agentGateway, modules, moduleHealth };
}

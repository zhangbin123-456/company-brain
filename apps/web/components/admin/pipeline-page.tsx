"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  describeApiError,
  filesApi,
  graphApi,
  traditionalApi,
  type FileRecord,
  type TraditionalJob,
} from "../../lib/api";
import { useAuth } from "../../lib/auth-context";
import { FilePreviewModal } from "../app/file-preview-modal";
import { AdminPageHead, AdminShell, PanelHead } from "./admin-pages";

// 处理管线页（求职版入库动线）：
// 待处理文件 × 引擎策略（Traditional RAG / GraphRAG 单选）× 可配置参数 × 入库进度。
// 上传时文件已延迟处理（仅落盘登记），入库在这里触发；处理完成后平台归位可检索。

type EngineChoice = "traditional" | "graph";

const TRADITIONAL_STEPS = [
  { stage: "submitted", label: "提交处理", description: "参数已写入文档，模块开始解析文件。" },
  { stage: "chunking", label: "切片", description: "按配置的 chunk_size/chunk_overlap 切分文本（表格文件为结构抽取）。" },
  { stage: "embedding", label: "向量化", description: "生成向量并写入检索索引。" },
  { stage: "awaiting", label: "等待归位", description: "处理完成，平台自动归位入库。" },
  { stage: "done", label: "入库完成", description: "文件归位到目标知识空间，可被检索。" },
];

const GRAPH_STEPS = [
  { stage: "submitted", label: "提交图谱抽取", description: "文本已送入 GraphRAG 入库队列。" },
  { stage: "ingesting", label: "实体/关系抽取", description: "GraphRAG 正在抽取实体与关系并写入图谱。" },
  { stage: "done", label: "入库完成", description: "图谱写入完成，文件可被图谱链路检索。" },
];

type IngestRun =
  | { status: "idle" }
  | { status: "submitting" }
  | {
      status: "running";
      engine: EngineChoice;
      fileId: string;
      refId: string;
      stepIndex: number;
      message: string;
    }
  | { status: "completing"; engine: EngineChoice; fileId: string }
  | { status: "completed"; engine: EngineChoice }
  | { status: "failed"; engine: EngineChoice; message: string };

function visibilityLabel(file: FileRecord): string {
  if (file.visibility === "private") return "仅自己";
  if (file.visibility === "team") return "团队可见";
  return "全公司可见";
}

function graphAvailability(file: FileRecord): { available: boolean; reason: string } {
  if (file.visibility === "team") {
    return { available: false, reason: "GraphRAG 暂不支持团队空间文件" };
  }
  const lower = file.name.toLowerCase();
  if (!(lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".txt"))) {
    return { available: false, reason: "GraphRAG 仅支持 Markdown/TXT 文件" };
  }
  return { available: true, reason: "" };
}

function recommendedEngineText(file: FileRecord): string {
  return graphAvailability(file).available ? "Traditional RAG / GraphRAG" : "Traditional RAG";
}

function traditionalStepIndex(job: TraditionalJob): number {
  if (job.status === "ready") return 3;
  if (job.status === "embedding") return 2;
  if (job.status === "chunking" || job.status === "parsing") return 1;
  return 0;
}

function jobErrorText(job: TraditionalJob): string {
  const error = job.error;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return "模块处理失败，请查看处理任务详情。";
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN", { hour12: false });
}

export function AdminPipelinePage() {
  const auth = useAuth();
  const searchParams = useSearchParams();
  const [files, setFiles] = useState<FileRecord[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get("file"));
  const [engine, setEngine] = useState<EngineChoice>("traditional");
  const [chunkSize, setChunkSize] = useState("1200");
  const [chunkOverlap, setChunkOverlap] = useState("160");
  const [topK, setTopK] = useState("10");
  const [minScore, setMinScore] = useState("0");
  const [refusalPolicy, setRefusalPolicy] = useState("none");
  const [run, setRun] = useState<IngestRun>({ status: "idle" });
  const [previewFile, setPreviewFile] = useState<FileRecord | null>(null);

  const pending = files.filter((file) => file.review_status === "awaiting_review");
  const activeFile = pending.find((file) => file.id === selectedId) ?? pending[0] ?? null;

  const loadFiles = useCallback(async () => {
    if (!auth.token) return;
    setState("loading");
    try {
      const body = await filesApi.list(auth.token);
      setFiles(body.files);
      setState("ready");
    } catch (error) {
      setMessage(describeApiError(error));
      setState("error");
    }
  }, [auth.token]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  // 选中文件变化时重置进度；新文件不支持 GraphRAG 时引擎回落到 Traditional。
  useEffect(() => {
    if (!activeFile) return;
    if (!graphAvailability(activeFile).available) setEngine("traditional");
    setRun({ status: "idle" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFile?.id]);

  const graphOk = activeFile ? graphAvailability(activeFile) : { available: false, reason: "" };
  const busy = run.status === "submitting" || run.status === "running" || run.status === "completing";

  async function handleIngest() {
    if (!auth.token || !activeFile || busy) return;
    setRun({ status: "submitting" });
    try {
      const body = await filesApi.process(auth.token, activeFile.id, {
        engine,
        chunkSize: engine === "traditional" && chunkSize.trim() ? Number(chunkSize) : undefined,
        chunkOverlap: engine === "traditional" && chunkOverlap.trim() ? Number(chunkOverlap) : undefined,
        topK: engine === "traditional" && topK.trim() ? Number(topK) : undefined,
        minScore: engine === "traditional" && minScore.trim() ? Number(minScore) : undefined,
        refusalPolicy: engine === "traditional" ? refusalPolicy : undefined,
      });
      setRun({
        status: "running",
        engine,
        fileId: activeFile.id,
        refId: body.result.refId,
        stepIndex: 0,
        message: "已提交处理，等待模块调度。",
      });
    } catch (error) {
      setRun({ status: "failed", engine, message: describeApiError(error) });
    }
  }

  async function completeIngest(fileId: string, ingestEngine: EngineChoice) {
    if (!auth.token) return;
    try {
      await filesApi.complete(auth.token, fileId);
      setRun({ status: "completed", engine: ingestEngine });
      await loadFiles();
    } catch (error) {
      setRun({ status: "failed", engine: ingestEngine, message: describeApiError(error) });
    }
  }

  // 进度轮询：traditional 查 job；graph 查 graph document。处理完成自动归位。
  useEffect(() => {
    if (run.status !== "running" || !auth.token) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        if (run.engine === "traditional") {
          const body = await traditionalApi.getJob(auth.token!, run.refId);
          const job = body.job;
          if (cancelled) return;
          if (job.status === "failed") {
            setRun({ status: "failed", engine: "traditional", message: jobErrorText(job) });
            return;
          }
          const stepIndex = traditionalStepIndex(job);
          if (job.status === "ready" && stepIndex >= 3) {
            clearInterval(timer);
            setRun({ status: "completing", engine: "traditional", fileId: run.fileId });
            void completeIngest(run.fileId, "traditional");
            return;
          }
          setRun((current) =>
            current.status === "running" && current.engine === "traditional"
              ? { ...current, stepIndex, message: `处理阶段：${job.stage}（${job.status}）` }
              : current,
          );
        } else {
          const body = await graphApi.getDocument(auth.token!, run.refId);
          const documentStatus = (body.document as { status?: string } | null)?.status;
          if (cancelled) return;
          if (documentStatus === "failed") {
            setRun({ status: "failed", engine: "graph", message: "图谱抽取失败，可重新入库或回审核页驳回。" });
            return;
          }
          if (documentStatus === "ready") {
            clearInterval(timer);
            setRun({ status: "completing", engine: "graph", fileId: run.fileId });
            void completeIngest(run.fileId, "graph");
            return;
          }
          setRun((current) =>
            current.status === "running" && current.engine === "graph"
              ? { ...current, stepIndex: 1, message: "图谱抽取中（processing）。" }
              : current,
          );
        }
      } catch (error) {
        if (!cancelled) {
          setRun({ status: "failed", engine: run.engine, message: describeApiError(error) });
        }
      }
    }, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run.status === "running" ? (run as Extract<IngestRun, { status: "running" }>).refId : null, auth.token]);

  const steps = engine === "graph" ? GRAPH_STEPS : TRADITIONAL_STEPS;
  const trackStepIndex = run.status === "running"
    ? run.stepIndex
    : run.status === "completing"
      ? steps.length - 2
      : run.status === "idle"
        ? -1
        : steps.length - 1;

  return (
    <AdminShell active="/admin/pipelines" title="处理管线">
      <AdminPageHead
        eyebrow="处理管线"
        title="资料接收、策略配置、入库复核"
        description="待审核文件在这里选择入库引擎、配置参数并触发处理；处理完成后平台自动归位，文件进入对应知识空间可被检索。"
        compact
      />
      {message ? <p className="admin-error">{message}</p> : null}

      <section className="admin-pipeline-layout">
        <section className="admin-intake-selector">
          <PanelHead eyebrow="待处理" title={`${pending.length} 个文件待入库`} />
          {state === "loading" ? <p className="admin-panel-empty">正在读取文件...</p> : null}
          {state === "ready" && pending.length === 0 ? (
            <p className="admin-panel-empty">没有待入库文件。用户上传后在这里处理。</p>
          ) : null}
          <div className="admin-intake-table" role="table" aria-label="待入库文件">
            <div className="admin-intake-table-head" role="row">
              <span>状态</span>
              <span>文件</span>
              <span>上传者</span>
              <span>范围</span>
              <span>建议引擎</span>
              <span>提交时间</span>
              <span>操作</span>
            </div>
            {pending.map((file) => (
              <button
                key={file.id}
                type="button"
                role="row"
                className={`admin-intake-row ${file.id === activeFile?.id ? "active" : ""}`}
                onClick={() => setSelectedId(file.id)}
              >
                <span role="cell" className="admin-intake-status">待入库</span>
                <b role="cell">{file.name}</b>
                <span role="cell">{file.uploaded_by_username}</span>
                <span role="cell">{visibilityLabel(file)}</span>
                <span role="cell" className="admin-intake-engine">{recommendedEngineText(file)}</span>
                <span role="cell">{formatDate(file.created_at)}</span>
                <strong role="cell">处理</strong>
              </button>
            ))}
          </div>
        </section>

        <section className="admin-active-request workbench">
          {activeFile ? (
            <>
              <PanelHead eyebrow="入库文件" title={activeFile.name} />
              <div className="admin-scenario-brief">
                <div className="admin-scenario-main">
                  <span>文件信息</span>
                  <h3>{activeFile.name}</h3>
                  <p>上传后已落盘登记（延迟处理），在此选择引擎并配置参数后开始入库。</p>
                </div>
                <dl>
                  <div><dt>上传者</dt><dd>{activeFile.uploaded_by_username}</dd></div>
                  <div><dt>入库范围</dt><dd>{visibilityLabel(activeFile)}</dd></div>
                  <div><dt>提交时间</dt><dd>{formatDate(activeFile.created_at)}</dd></div>
                  <div><dt>建议引擎</dt><dd>{recommendedEngineText(activeFile)}</dd></div>
                </dl>
                <button
                  type="button"
                  className="admin-primary-action"
                  onClick={() => setPreviewFile(activeFile)}
                  disabled={busy}
                >
                  预览文件
                </button>
              </div>

              <div className="admin-engine-workbench">
                <header className="admin-engine-workbench-head">
                  <div>
                    <span>引擎策略</span>
                    <h3>选择入库引擎并配置检索参数</h3>
                  </div>
                </header>
                <p>管理员在这里决定文件进入哪条 RAG 链路；入库完成后文件在对应链路可被检索。</p>

                <div className="admin-engine-selector">
                  <button
                    type="button"
                    className={engine === "traditional" ? "active" : ""}
                    onClick={() => setEngine("traditional")}
                    disabled={busy}
                  >
                    <b>Traditional RAG</b>
                    <span>文档解析 / 切片 / 向量化混合检索</span>
                    <small>全部文件类型可用</small>
                  </button>
                  <button
                    type="button"
                    className={engine === "graph" ? "active" : ""}
                    onClick={() => setEngine("graph")}
                    disabled={busy || !graphOk.available}
                  >
                    <b>GraphRAG</b>
                    <span>实体关系抽取 / 图谱多跳检索</span>
                    <small>{graphOk.available ? "Markdown/TXT 文本知识" : graphOk.reason}</small>
                  </button>
                </div>

                <section className="admin-parameter-panel admin-parameter-panel-expanded">
                  <header>
                    <span>可配置参数</span>
                    <h4>{engine === "graph" ? "GraphRAG" : "Traditional RAG"} 参数</h4>
                    <p>
                      {engine === "graph"
                        ? "GraphRAG 自动完成实体/关系抽取与图谱写入，无需额外参数。"
                        : "切片参数在入库处理时写入模块；检索参数记录于入库配置。"}
                    </p>
                  </header>
                  {engine === "traditional" ? (
                    <div className="admin-parameter-grid">
                      <label className="admin-parameter-field">
                        <span>
                          <b>切片长度 chunk-size</b>
                          <small>文本切片的最大字符数（300-1600）</small>
                        </span>
                        <div className="admin-number-input">
                          <input
                            type="number"
                            min={300}
                            max={1600}
                            value={chunkSize}
                            onChange={(event) => setChunkSize(event.target.value)}
                            disabled={busy}
                          />
                          <em>字符</em>
                        </div>
                      </label>
                      <label className="admin-parameter-field">
                        <span>
                          <b>重叠长度 overlap</b>
                          <small>相邻切片的重叠字符数（0-300）</small>
                        </span>
                        <div className="admin-number-input">
                          <input
                            type="number"
                            min={0}
                            max={300}
                            value={chunkOverlap}
                            onChange={(event) => setChunkOverlap(event.target.value)}
                            disabled={busy}
                          />
                          <em>字符</em>
                        </div>
                      </label>
                      <label className="admin-parameter-field">
                        <span>
                          <b>检索返回条数 top-k</b>
                          <small>单次检索返回的结果条数（1-30）</small>
                        </span>
                        <div className="admin-number-input">
                          <input
                            type="number"
                            min={1}
                            max={30}
                            value={topK}
                            onChange={(event) => setTopK(event.target.value)}
                            disabled={busy}
                          />
                          <em>条</em>
                        </div>
                      </label>
                      <label className="admin-parameter-field">
                        <span>
                          <b>相似度阈值</b>
                          <small>低于阈值的检索结果被过滤（0-1，0 表示不过滤）</small>
                        </span>
                        <div className="admin-number-input">
                          <input
                            type="number"
                            min={0}
                            max={1}
                            step={0.01}
                            value={minScore}
                            onChange={(event) => setMinScore(event.target.value)}
                            disabled={busy}
                          />
                          <em>0-1</em>
                        </div>
                      </label>
                      <label className="admin-parameter-field">
                        <span>
                          <b>拒答策略</b>
                          <small>检索无相关结果时的回答策略（具体策略定义待确认，先预留）</small>
                        </span>
                        <select value={refusalPolicy} onChange={(event) => setRefusalPolicy(event.target.value)} disabled={busy}>
                          <option value="none">不拒答（默认）</option>
                          <option value="pending" disabled>策略待定义（预留）</option>
                        </select>
                      </label>
                    </div>
                  ) : null}
                </section>

                <div className="admin-ingest-actions">
                  {run.status === "submitting" ? <p>正在提交入库...</p> : null}
                  <button
                    type="button"
                    className="admin-primary-action"
                    onClick={() => void handleIngest()}
                    disabled={busy || (engine === "graph" && !graphOk.available)}
                  >
                    {busy ? "处理中..." : "确认入库"}
                  </button>
                  {run.status === "failed" ? (
                    <button type="button" className="admin-secondary-action" onClick={() => setRun({ status: "idle" })}>
                      重新配置
                    </button>
                  ) : null}
                </div>
              </div>

              <section className={`admin-ingestion-progress ${run.status === "idle" ? "" : run.status}`}>
                <header>
                  <div>
                    <span>入库进度</span>
                    <h3>
                      {engine === "graph" ? "GraphRAG" : "Traditional RAG"}{" "}
                      {run.status === "completed"
                        ? "入库完成"
                        : run.status === "failed"
                          ? "入库未成功"
                          : run.status === "completing"
                            ? "处理完成，正在归位"
                            : run.status === "idle"
                              ? "等待入库"
                              : "正在处理资料"}
                    </h3>
                    <p>
                      {run.status === "running"
                        ? (run as Extract<IngestRun, { status: "running" }>).message
                        : run.status === "submitting"
                          ? "正在提交处理请求。"
                          : run.status === "completing"
                            ? "模块处理完成，平台正在归位入库。"
                            : run.status === "completed"
                              ? "文件已归位，可被检索。"
                              : run.status === "failed"
                                ? (run as Extract<IngestRun, { status: "failed" }>).message
                                : "选择引擎并配置参数后点击「确认入库」开始处理。"}
                    </p>
                  </div>
                </header>
                <div className="admin-process-track">
                  {steps.map((step, index) => {
                    const stepState =
                      run.status === "failed"
                        ? index <= trackStepIndex
                          ? "done"
                          : "pending"
                        : run.status === "completed"
                          ? "done"
                          : index < trackStepIndex
                            ? "done"
                            : index === trackStepIndex
                              ? "running"
                              : "pending";
                    return (
                      <article key={step.stage} className={stepState}>
                        <i>{index + 1}</i>
                        <div>
                          <b>{step.label}</b>
                          <span>{step.description}</span>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            </>
          ) : (
            <PanelHead eyebrow="入库工作台" title="选择一个待入库文件" />
          )}
        </section>
      </section>

      {previewFile && auth.token ? (
        <FilePreviewModal file={previewFile} token={auth.token} onClose={() => setPreviewFile(null)} />
      ) : null}
    </AdminShell>
  );
}

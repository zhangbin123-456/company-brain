"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Logo } from "../site/logo";
import { ThemeToggle } from "../theme-provider";
import { FilePreviewModal } from "./file-preview-modal";
import { useAuth } from "../../lib/auth-context";
import { readSseStream, type AgentStreamEvent, filesApi, describeApiError, type FileRecord } from "../../lib/api";
import { randomId } from "../../lib/random-id";
import {
  buildScenarioProductSurface,
  type ScenarioProductSurface,
  type ScenarioProductSurfaceKind
} from "@ff/platform/scenario-product-surface";
import {
  getTemplateViewOption,
  templateViewOptions,
  type TemplateLibraryView
} from "../../lib/template-library-view";
import {
  buildKnowledgeAssetStats,
  filterKnowledgeAssets,
  knowledgeAssetKinds,
  knowledgeAssetRiskNote,
  knowledgeAssetScopes,
  knowledgeGovernanceActions,
  knowledgeModeLabel,
  knowledgeVisibilityLabel,
  type KnowledgeAssetKindFilter,
  type KnowledgeAssetScope
} from "../../lib/knowledge-space-view";
import { buildAccountPermissionViewModel } from "../../lib/account-permission-view";
import { createGlobalRailState, reduceGlobalRailState } from "../../lib/global-rails-state";
import {
  createScenarioDraft,
  customScenarioTemplate,
  officialTemplates,
  processingTasks,
  scenarioAvailability,
  scenarioById,
  scenarioDataSources,
  scenarioLifecycle,
  scenarioOutputs,
  scenarioSettings,
  scenarioWorkbenchById,
  templateById,
  workspaceNav,
  workspaceProfile,
  type KnowledgeSpaceObject,
  type ProcessingTask,
  type ScenarioDataSource,
  type ScenarioInstance,
  type ScenarioOutput,
  type ScenarioSettings,
  type ScenarioTemplate,
  type TemplateDemoWalkthrough,
  type ScenarioWorkbench,
  type Visibility
} from "@ff/platform/frontstage";
import {
  computePlatformSnapshotMetrics,
  sortScenariosByStatusAndTime,
  toKnowledgeSpaceObject,
  toScenarioInstance,
  type LiveKnowledgeRecord,
  type LiveScenarioRecord,
  type PlatformSnapshot
} from "./platform-live";
import { NotificationBell } from "./notification-bell";

type ShellProps = {
  active: string;
  title: string;
  eyebrow?: string;
  initialSnapshot?: PlatformSnapshot;
  children: React.ReactNode;
};

type ScenarioTab = "overview" | "data" | "tasks" | "ask" | "outputs" | "settings";
type LiveScenarioAnswer = {
  text: string;
  engine: "Gbrain" | "Naive RAG" | "GraphRAG";
  citations: Array<{
    knowledgeObjectId: string;
    sourceOriginalName: string;
    scenarioName: string;
    engine: "Gbrain" | "Naive RAG" | "GraphRAG";
    excerpt: string;
  }>;
  nextActions: string[];
};

type LiveWorkbenchTemplate = {
  id: string;
  name: string;
  category: string;
  headline: string;
  productForm: ScenarioProductSurfaceKind[];
  outputCapabilities: string[];
};

type ScenarioChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  engine?: LiveScenarioAnswer["engine"];
  citations?: LiveScenarioAnswer["citations"];
  nextActions?: string[];
  traceId?: string;
};

type ScenarioChatSession = {
  id: string;
  scenarioId: string;
  title: string;
  ownerName: string;
  updatedAt: string;
  updatedAtText?: string;
  messageCount?: number;
  latestMessage?: string;
  messages: ScenarioChatMessage[];
};

type ScenarioChatSessionSummary = Omit<ScenarioChatSession, "messages"> & {
  messageCount: number;
  latestMessage: string;
};
type ScenarioCitation = LiveScenarioAnswer["citations"][number];

type GlobalChatScope = "company" | "team" | "private";
type GlobalChatCitation = {
  knowledgeObjectId: string;
  sourceOriginalName: string;
  scenarioId: string;
  scenarioName: string;
  engine: LiveScenarioAnswer["engine"];
  knowledgeType: "知识百科" | "文档证据" | "关系图谱";
  excerpt: string;
};
// P52 §六阶段3（3D）：与 store-types 契约对齐——无 excerpt 的路由可观测 DTO（镜像，最小展示）。
type GlobalRoutingDecision = {
  engines?: LiveScenarioAnswer["engine"][];
  prunedEngines: LiveScenarioAnswer["engine"][];
  basis: "rules" | "classifier" | "fail-open" | "routing-off";
  reason: string;
  latencyMs: number;
};
type GlobalChatContextTrace = {
  layers: string[];
  scopeLabel: string;
  route: "direct" | "retrieve";
  routeReason: string;
  // P33/P36 合一（spec §2.3）：与 store-types 契约对齐，保留三字段（gateway 真值 / legacy 最小空值）。
  shortTermTurns: number;
  compressedContext: string;
  longTermMemoryHits: string[];
  retrievalTracks: Array<{ label: "文档证据" | "关系图谱" | "知识百科"; count: number; description: string }>;
  routing?: GlobalRoutingDecision;
};
type GlobalChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  citations?: GlobalChatCitation[];
  contextTrace?: GlobalChatContextTrace;
  traceId?: string;
};

// 终端用户对一次回答点赞/点踩 → 真写后端 trace(差评进后台待改进队列)。
function AnswerFeedback({ traceId }: { traceId?: string }) {
  const [vote, setVote] = useState<"up" | "down" | null>(null);
  const [tip, setTip] = useState("");
  if (!traceId) return null;
  const send = async (v: "up" | "down") => {
    setVote(v);
    try {
      const r = await fetch(`/api/platform/traces/${traceId}/feedback`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ vote: v })
      });
      const d = await r.json().catch(() => ({}));
      setTip(d.message ?? (v === "up" ? "已记录好评" : "已记录差评"));
    } catch {
      setTip("反馈提交失败");
    }
  };
  return (
    <div className="answer-feedback" aria-label="回答评价">
      <button type="button" className={vote === "up" ? "active" : ""} onClick={() => send("up")} aria-label="有帮助">👍</button>
      <button type="button" className={vote === "down" ? "active" : ""} onClick={() => send("down")} aria-label="没帮助">👎</button>
      {tip ? <span className="answer-feedback-tip">{tip}</span> : null}
    </div>
  );
}

function renderInline(text: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  let pos = 0;
  let k = 0;
  while (pos < text.length) {
    const bi = text.indexOf("**", pos);
    const ci = text.indexOf("`", pos);
    let ni = -1;
    let type: "b" | "c" | null = null;
    if (bi !== -1 && (ci === -1 || bi <= ci)) { ni = bi; type = "b"; }
    else if (ci !== -1) { ni = ci; type = "c"; }
    if (ni === -1) { parts.push(text.slice(pos)); break; }
    if (ni > pos) parts.push(text.slice(pos, ni));
    if (type === "b") {
      const ei = text.indexOf("**", ni + 2);
      if (ei === -1) { parts.push("**"); pos = ni + 2; }
      else { parts.push(<strong key={k++}>{text.slice(ni + 2, ei)}</strong>); pos = ei + 2; }
    } else {
      const ei = text.indexOf("`", ni + 1);
      if (ei === -1) { parts.push("`"); pos = ni + 1; }
      else { parts.push(<code key={k++}>{text.slice(ni + 1, ei)}</code>); pos = ei + 1; }
    }
  }
  if (!parts.length) return text;
  return <>{parts}</>;
}

function renderMarkdown(text: string): React.ReactNode {
  const blocks: React.ReactNode[] = [];
  let bk = 0;
  let listBuf: string[] = [];
  const flushList = () => {
    if (!listBuf.length) return;
    blocks.push(<ul key={bk++}>{listBuf.map((s, i) => <li key={i}>{renderInline(s)}</li>)}</ul>);
    listBuf = [];
  };
  const isTableRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
  const isSeparator = (l: string) =>
    /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/.test(l);
  const splitRow = (row: string) =>
    row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

  const lines = text.split(/\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { flushList(); continue; }
    const hm = /^#{1,6}\s+(.+)$/.exec(line);
    if (hm) { flushList(); blocks.push(<h4 className="md-h" key={bk++}>{renderInline(hm[1])}</h4>); continue; }
    const lm = /^[-*]\s+(.+)$/.exec(line);
    if (lm) { listBuf.push(lm[1]); continue; }
    if (
      isTableRow(line) &&
      i + 1 < lines.length &&
      isSeparator(lines[i + 1]) &&
      splitRow(line).length === splitRow(lines[i + 1]).length
    ) {
      flushList();
      const headerCells = splitRow(line);
      i += 2;
      const dataRows: string[][] = [];
      while (i < lines.length && isTableRow(lines[i])) {
        const cells = splitRow(lines[i]);
        dataRows.push(headerCells.map((_, ci) => cells[ci] ?? ""));
        i++;
      }
      i--;
      blocks.push(
        <table className="md-table" key={bk++}>
          <thead>
            <tr>{headerCells.map((c, ci) => <th key={ci}>{renderInline(c)}</th>)}</tr>
          </thead>
          <tbody>
            {dataRows.map((row, ri) => (
              <tr key={ri}>{row.map((c, ci) => <td key={ci}>{renderInline(c)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      );
      continue;
    }
    flushList();
    blocks.push(<p key={bk++}>{renderInline(line)}</p>);
  }
  flushList();
  return <>{blocks}</>;
}

function AssistantText({ content, animate }: { content: string; animate: boolean }) {
  const [revealed, setRevealed] = useState(animate ? "" : content);
  useEffect(() => {
    if (!animate) { setRevealed(content); return; }
    setRevealed("");
    let i = 0;
    const step = Math.max(1, Math.ceil(content.length / 120));
    const timer = setInterval(() => {
      i += step;
      if (i >= content.length) { setRevealed(content); clearInterval(timer); }
      else setRevealed(content.slice(0, i));
    }, 24);
    return () => clearInterval(timer);
  }, [content, animate]);
  return <div className="md-answer">{renderMarkdown(revealed)}</div>;
}

type GlobalChatSession = {
  id: string;
  title: string;
  scope: GlobalChatScope;
  threadId?: string;
  architectureVersion?: "legacy" | "agent-gateway";
  updatedAt: string;
  compressedContext: string;
  /** @deprecated P33 停用，仅容忍存量读入，运行逻辑不得读写 */
  memory?: {
    provider: "local";
    shortTermCount: number;
    longTermFacts: string[];
  };
  messages: GlobalChatMessage[];
};
type GlobalChatSessionSummary = {
  id: string;
  title: string;
  scope: GlobalChatScope;
  updatedAt: string;
  updatedAtText: string;
  messageCount: number;
  latestMessage: string;
};

const navGlyphs: Record<string, string> = {
  "/app": "⌂",
  "/app/ask": "⌕",
  "/app/library": "▤",
  "/app/settings": "⚙"
};

const visibilityOptions: Array<{ value: Visibility; label: string; description: string }> = [
  { value: "private", label: "仅自己可用", description: "个人资料和个人问答，不进入团队空间。" },
  { value: "team", label: "团队内可用", description: "适合销售、售前、法务等小组共同使用。" },
  { value: "company", label: "公司级场景", description: "发布前需要更严格的资料和答案复核。" }
];

export function AskHome({ initialSnapshot }: { initialSnapshot?: PlatformSnapshot } = {}) {
  return <WorkspaceHomePage initialSnapshot={initialSnapshot} />;
}

function emptyPlatformSnapshot(): PlatformSnapshot {
  return { scenarios: [], tasks: [], knowledge: [] };
}

function usePlatformSnapshot(initialSnapshot?: PlatformSnapshot) {
  const auth = useAuth();
  const [snapshot, setSnapshot] = useState<PlatformSnapshot>(() => initialSnapshot ?? emptyPlatformSnapshot());
  const [state, setState] = useState<"loading" | "ready" | "error">(initialSnapshot ? "ready" : "loading");

  useEffect(() => {
    if (auth.state === "loading") return;
    let cancelled = false;
    async function load() {
      setState("loading");
      const headers = auth.token ? { Authorization: `Bearer ${auth.token}` } : undefined;
      try {
        const [scenarioResponse, taskResponse, knowledgeResponse] = await Promise.all([
          fetch("/api/platform/scenarios", { headers, cache: "no-store" }),
          fetch("/api/platform/tasks", { headers, cache: "no-store" }),
          fetch("/api/platform/knowledge-objects", { headers, cache: "no-store" })
        ]);
        if (!scenarioResponse.ok || !taskResponse.ok || !knowledgeResponse.ok) {
          if (initialSnapshot) {
            setState("ready");
            return;
          }
          throw new Error("platform unavailable");
        }
        const [scenarioBody, taskBody, knowledgeBody] = await Promise.all([
          scenarioResponse.json(),
          taskResponse.json(),
          knowledgeResponse.json()
        ]);
        if (cancelled) return;
        setSnapshot({
          scenarios: Array.isArray(scenarioBody.scenarios) ? scenarioBody.scenarios : [],
          tasks: Array.isArray(taskBody.tasks) ? taskBody.tasks : [],
          knowledge: Array.isArray(knowledgeBody.knowledge_objects) ? knowledgeBody.knowledge_objects : []
        });
        setState("ready");
      } catch {
        if (!cancelled) {
          setSnapshot(initialSnapshot ?? emptyPlatformSnapshot());
          setState("error");
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [auth.state, auth.token, initialSnapshot]);

  return { snapshot, state };
}

export function WorkspaceHomePage({ initialSnapshot }: { initialSnapshot?: PlatformSnapshot } = {}) {
  const router = useRouter();
  const auth = useAuth();
  const [question, setQuestion] = useState("");
  const { snapshot } = usePlatformSnapshot(initialSnapshot);

  const entries = [
    {
      key: "ask",
      href: "/app/ask",
      title: "全域问答",
      description: "多轮对话追问公司知识，答案附来源依据。",
      badge: "传统检索 + 图谱双链路"
    },
    {
      key: "library",
      href: "/app/library",
      title: "文件库",
      description: "上传资料、选择权限，审核通过后即可问答。",
      badge: "私有 / 团队 / 全公司"
    },
    ...(auth.user?.is_admin
      ? [{
          key: "review",
          href: "/admin/review",
          title: "文件审核",
          description: "审核用户上传的资料，通过入库或驳回重传。",
          badge: "仅管理员"
        }]
      : []),
    {
      key: "settings",
      href: "/app/settings",
      title: "账号与权限",
      description: "查看当前账号的团队归属与知识访问边界。",
      badge: "身份与权限"
    }
  ];

  function ask() {
    const q = question.trim();
    if (!q) return;
    router.push(`/app/ask?q=${encodeURIComponent(q)}`);
  }

  return (
    <FrontstageShell active="/app" title="应用总览" eyebrow={workspaceProfile.workspaceName} initialSnapshot={snapshot}>
      <div className="home-workspace-page">
        <section className="home-portfolio-grid" aria-label="核心功能入口">
          {entries.map((entry) => (
            <Link key={entry.key} href={entry.href} className="home-portfolio-card">
              <span className="home-portfolio-badge">{entry.badge}</span>
              <b>{entry.title}</b>
              <p>{entry.description}</p>
            </Link>
          ))}
        </section>

        <section className="brain-command-center home-start-center" aria-label="问公司大脑">
          <div className="brain-command-main">
            <div className="brain-command-title">
              <span>公司大脑</span>
              <h1>有什么想了解的业务信息？</h1>
              <p>上传资料 → 管理员审核 → 提问，答案始终带出处。</p>
            </div>

            <form
              className="brain-ask-console"
              onSubmit={(event) => {
                event.preventDefault();
                ask();
              }}
            >
              <div className="home-ask-head">
                <label htmlFor="brain-home-question">问公司大脑</label>
                <span>支持 PDF、Word、Markdown、CSV、Excel 等格式（请先在文件库上传）</span>
              </div>
              <textarea
                id="brain-home-question"
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                placeholder="输入业务问题，例如：华东区上个季度的销售情况如何？"
                rows={3}
              />
              <div className="brain-ask-actions home-context-tools" aria-label="提问操作">
                <button type="submit" className="home-context-send" aria-label="发送问题">开始提问 <span aria-hidden>➤</span></button>
              </div>
            </form>
          </div>
        </section>
      </div>
    </FrontstageShell>
  );
}

export function AskPage({ initialQuery, initialSnapshot }: { initialQuery?: string; initialSnapshot?: PlatformSnapshot } = {}) {
  const [input, setInput] = useState("");
  const [sessions, setSessions] = useState<GlobalChatSessionSummary[]>([]);
  const [activeSession, setActiveSession] = useState<GlobalChatSession | null>(null);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [attachments, setAttachments] = useState<File[]>([]);
  const [pendingAttachmentLabels, setPendingAttachmentLabels] = useState<string[]>([]);
  const [scope, setScope] = useState<GlobalChatScope>("company");
  const startedInitialQueryRef = useRef(false);
  const [contextReady, setContextReady] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  // P36d 3a-ii：agent-gateway 轮次（首轮 relay / 追问 live SSE）的取消句柄，卸载时兜底 abort。
  const activeTurnAbortRef = useRef<AbortController | null>(null);
  const [animatingId, setAnimatingId] = useState<string | null>(null);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const auth = useAuth();
  const { snapshot } = usePlatformSnapshot(initialSnapshot);
  const [activeModule, setActiveModule] = useState<"global" | "traditional-rag" | "graph-rag">("global");
  const recentGlobalEntries = sessions.slice(0, 3).map((session) => ({
    id: session.id,
    title: session.title,
    description: session.latestMessage,
    meta: `${scopeLabel(session.scope)} · ${session.updatedAtText}`,
    action: () => void openSession(session.id)
  }));
  const latestAssistant = [...(activeSession?.messages ?? [])].reverse().find((item) => item.role === "assistant");
  const activeCitations = latestAssistant?.citations ?? [];
  const [railState, dispatchRail] = useReducer(reduceGlobalRailState, activeCitations.length, createGlobalRailState);
  const [isMobileWorkspace, setIsMobileWorkspace] = useState(false);
  const [mobileDrawer, setMobileDrawer] = useState<"history" | "sources" | null>(null);
  const previousCitationCountRef = useRef(activeCitations.length);
  const historyDrawerRef = useRef<HTMLElement>(null);
  const sourcesDrawerRef = useRef<HTMLElement>(null);
  const historyDrawerTriggerRef = useRef<HTMLButtonElement>(null);
  const sourcesDrawerTriggerRef = useRef<HTMLButtonElement>(null);
  const activeTrace = latestAssistant?.contextTrace;
  const citationGroups = groupGlobalCitations(activeCitations);
  const isDirectAnswer = activeTrace?.route === "direct";
  const suggestedQuestions = [
    "把最近的回答整理成一份可分享的总结。",
    "这条结论的依据分别来自哪些资料？",
    "换一种更简单的说法解释一下。"
  ];

  useEffect(() => {
    const previousCount = previousCitationCountRef.current;
    const nextCount = activeCitations.length;
    if (previousCount !== nextCount) {
      dispatchRail({ type: "citations-changed", previousCount, nextCount });
      previousCitationCountRef.current = nextCount;
    }
  }, [activeCitations.length]);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 1179px)");
    const syncViewport = () => {
      setIsMobileWorkspace(query.matches);
      if (!query.matches) setMobileDrawer(null);
    };
    syncViewport();
    query.addEventListener("change", syncViewport);
    return () => query.removeEventListener("change", syncViewport);
  }, []);

  useEffect(() => {
    if (!isMobileWorkspace || !mobileDrawer) return;
    const drawer = mobileDrawer === "history" ? historyDrawerRef.current : sourcesDrawerRef.current;
    drawer?.querySelector<HTMLElement>("[data-mobile-drawer-close]")?.focus();
  }, [isMobileWorkspace, mobileDrawer]);

  useEffect(() => {
    if (!isMobileWorkspace || !mobileDrawer) return;
    const shell = historyDrawerRef.current?.closest<HTMLElement>(".ux-shell");
    const backgroundRegions = [
      shell?.querySelector<HTMLElement>(".ux-sidebar"),
      shell?.querySelector<HTMLElement>(".ux-header")
    ].filter((element): element is HTMLElement => Boolean(element));
    const previousState = backgroundRegions.map((element) => ({
      element,
      inert: element.inert,
      ariaHidden: element.getAttribute("aria-hidden")
    }));

    for (const element of backgroundRegions) {
      element.inert = true;
      element.setAttribute("aria-hidden", "true");
    }

    return () => {
      for (const { element, inert, ariaHidden } of previousState) {
        element.inert = inert;
        if (ariaHidden === null) element.removeAttribute("aria-hidden");
        else element.setAttribute("aria-hidden", ariaHidden);
      }
    };
  }, [isMobileWorkspace, mobileDrawer]);

  const closeMobileDrawer = (drawer = mobileDrawer) => {
    if (!drawer) return;
    setMobileDrawer(null);
    requestAnimationFrame(() => {
      (drawer === "history" ? historyDrawerTriggerRef.current : sourcesDrawerTriggerRef.current)?.focus();
    });
  };

  const handleMobileDrawerKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!isMobileWorkspace || !mobileDrawer) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeMobileDrawer();
      return;
    }
    if (event.key !== "Tab") return;

    const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter((element) => !element.hasAttribute("hidden"));
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }
    const currentIndex = focusable.indexOf(document.activeElement as HTMLElement);
    const nextIndex = event.shiftKey
      ? (currentIndex <= 0 ? focusable.length - 1 : currentIndex - 1)
      : (currentIndex === focusable.length - 1 ? 0 : currentIndex + 1);
    event.preventDefault();
    focusable[nextIndex].focus();
  };

  const historyPanelVisible = railState.historyExpanded || (isMobileWorkspace && mobileDrawer === "history");
  const sourcesPanelVisible = railState.sourcesExpanded || (isMobileWorkspace && mobileDrawer === "sources");

  function requestHeaders(json = false) {
    return {
      ...(json ? { "content-type": "application/json" } : {}),
      ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {})
    };
  }

  async function loadSessions(selectSessionId?: string) {
    setLoadingSessions(true);
    try {
      const response = await fetch("/api/platform/chat-sessions", { headers: requestHeaders(), cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message ?? "会话历史加载失败。");
      const nextSessions = Array.isArray(body.sessions) ? body.sessions as GlobalChatSessionSummary[] : [];
      setSessions(nextSessions);
      if (selectSessionId) {
        await openSession(selectSessionId, false);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "会话历史加载失败。");
    } finally {
      setLoadingSessions(false);
    }
  }

  async function openSession(sessionId: string, refreshHistory = false) {
    // codex 审补强：切会话时中止仍在进行的流式轮次，避免旧会话 SSE 回调写进新打开的会话。
    activeTurnAbortRef.current?.abort();
    activeTurnAbortRef.current = null;
    setPending(true);
    setMessage("");
    try {
      const response = await fetch(`/api/platform/chat-sessions/${sessionId}`, { headers: requestHeaders(), cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message ?? "无法打开这条会话。");
      setActiveSession(body.session as GlobalChatSession);
      setAnimatingId(null);
      setScope((body.session as GlobalChatSession).scope);
      if (refreshHistory) await loadSessions();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "无法打开这条会话。");
    } finally {
      setPending(false);
    }
  }

  async function renameSession(sessionId: string, nextTitle: string) {
    const title = nextTitle.trim();
    setEditingSessionId(null);
    if (!title) return;
    const previous = sessions;
    setSessions((prev) => prev.map((item) => (item.id === sessionId ? { ...item, title } : item)));
    try {
      const response = await fetch(`/api/platform/chat-sessions/${sessionId}`, {
        method: "PATCH",
        headers: requestHeaders(true),
        body: JSON.stringify({ title })
      });
      if (!response.ok) throw new Error();
    } catch {
      setSessions(previous);
      setMessage("重命名失败，请重试。");
    }
  }

  async function deleteSession(sessionId: string) {
    const previous = sessions;
    setSessions((prev) => prev.filter((item) => item.id !== sessionId));
    if (activeSession?.id === sessionId) {
      setActiveSession(null);
      setInput("");
    }
    try {
      const response = await fetch(`/api/platform/chat-sessions/${sessionId}`, {
        method: "DELETE",
        headers: requestHeaders()
      });
      if (!response.ok) throw new Error();
    } catch {
      setSessions(previous);
      setMessage("删除失败，请重试。");
    }
  }

  // P36d 3a-ii：agent-gateway 会话共用轮次消费——首轮（create 建会话后 relay 补首答）与追问共用。
  // 内部按响应形态分流：SSE live 边读边渲染直接返回 null（调用方无需再替换 session）；
  // JSON 200（reused ①②）整体返回 session；202（reused ③ retryable）用同一 idempotencyKey 退避重试。
  async function consumeAgentTurn(
    sessionId: string,
    query: string,
    idempotencyKey: string,
    signal: AbortSignal
  ): Promise<GlobalChatSession | null> {
    const retryDelaysMs = [800, 1500, 2500];
    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
      const response = await fetch(`/api/platform/chat-sessions/${sessionId}/messages`, {
        method: "POST",
        headers: requestHeaders(true),
        body: JSON.stringify({ query, idempotency_key: idempotencyKey }),
        signal
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.message ?? "追问失败。");
      }
      if (response.status === 202) {
        if (attempt >= retryDelaysMs.length) throw new Error("追问处理超时，请重试。");
        await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]));
        continue;
      }
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("text/event-stream")) {
        await consumeAgentSseResponse(response, sessionId, signal);
        return null;
      }
      const body = await response.json().catch(() => ({}));
      return body.session as GlobalChatSession;
    }
    throw new Error("追问处理超时，请重试。");
  }

  // SSE 消费核心：追加一条流式 assistant 消息（不设 animatingId——流式本身即动画，避免与打字机冲突），
  // message_delta 增量拼 content；message_completed 写 citations/contextTrace/traceId（喂来源面板）；
  // error 回滚该流式消息并抛错，交调用方统一走失败态处理。
  async function consumeAgentSseResponse(response: Response, sessionId: string, signal: AbortSignal): Promise<void> {
    const streamingId = `streaming_${randomId()}`;
    // codex 审补强：所有回调只在「当前展示的仍是本轮 session」时更新，避免流式期间用户切会话后旧轮回调写进新会话。
    const onThisSession = (prev: GlobalChatSession | null) => prev && prev.id === sessionId;
    setActiveSession((prev) =>
      onThisSession(prev)
        ? {
            ...prev!,
            messages: [
              ...prev!.messages,
              { id: streamingId, role: "assistant", content: "", createdAt: new Date().toISOString() }
            ]
          }
        : prev
    );

    let streamError: string | null = null;
    await readSseStream(response, (event: AgentStreamEvent) => {
      if (signal.aborted) return;
      if (event.event === "message_delta") {
        const text = typeof event.data?.text === "string" ? event.data.text : "";
        if (!text) return;
        setActiveSession((prev) =>
          onThisSession(prev)
            ? {
                ...prev!,
                messages: prev!.messages.map((m) => (m.id === streamingId ? { ...m, content: m.content + text } : m))
              }
            : prev
        );
        return;
      }
      if (event.event === "message_completed") {
        const data = event.data as {
          message?: { content?: string };
          citations?: GlobalChatCitation[];
          contextTrace?: GlobalChatContextTrace;
          trace_id?: string;
        };
        const finalContent = typeof data.message?.content === "string" ? data.message.content : undefined;
        setActiveSession((prev) =>
          onThisSession(prev)
            ? {
                ...prev!,
                messages: prev!.messages.map((m) =>
                  m.id === streamingId
                    ? {
                        ...m,
                        ...(finalContent !== undefined ? { content: finalContent } : {}),
                        citations: data.citations,
                        contextTrace: data.contextTrace,
                        traceId: data.trace_id
                      }
                    : m
                )
              }
            : prev
        );
        return;
      }
      if (event.event === "error") {
        const data = event.data as { message?: string };
        streamError = data?.message ?? "生成回答失败，请重试。";
      }
    });

    if (signal.aborted) return; // 已切会话/卸载：不再抛错扰动新会话的失败态
    if (streamError) {
      setActiveSession((prev) =>
        onThisSession(prev) ? { ...prev!, messages: prev!.messages.filter((m) => m.id !== streamingId) } : prev
      );
      throw new Error(streamError);
    }
  }

  async function createSessionFromQuestion(nextQuery: string) {
    const q = nextQuery.trim();
    if (!q || pending) return;
    setPending(true);
    setMessage("");

    // 乐观渲染：发送前立即显示用户消息，清空输入框
    const optimisticUserMsg: GlobalChatMessage = {
      id: randomId(),
      role: "user",
      content: q,
      createdAt: new Date().toISOString()
    };
    setActiveSession({
      id: "",
      title: q.slice(0, 60),
      scope,
      updatedAt: new Date().toISOString(),
      compressedContext: "",
      messages: [optimisticUserMsg]
    });
    setInput("");

    const controller = new AbortController();
    activeTurnAbortRef.current = controller;

    try {
      const response = await fetch("/api/platform/chat-sessions", {
        method: "POST",
        headers: requestHeaders(true),
        body: JSON.stringify({ query: q, scope, active_module: activeModule }),
        signal: controller.signal
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message ?? "会话创建失败。");
      if (controller.signal.aborted) return; // 卸载/切会话：已 abort 则不再落 activeSession
      const createdSession = body.session as GlobalChatSession;

      if (createdSession.architectureVersion === "agent-gateway") {
        // agent-gateway：建会话 messages 为空（首轮答案由 relay 补），先把 session 骨架 + 乐观 user 落下，
        // 再对 createdSession.id 发首问，走共用 SSE 消费流程。
        setActiveSession({ ...createdSession, messages: [optimisticUserMsg] });
        const idempotencyKey = randomId();
        const relaySession = await consumeAgentTurn(createdSession.id, q, idempotencyKey, controller.signal);
        if (relaySession) setActiveSession(relaySession);
      } else {
        // legacy：createdSession 已内联答首轮，行为完全不变（整体替换 + 打字机）。
        setActiveSession(createdSession);
        const lastCreatedMsg = createdSession.messages[createdSession.messages.length - 1];
        if (lastCreatedMsg?.role === "assistant") setAnimatingId(lastCreatedMsg.id);
      }
      // 只刷新左侧历史列表，不再二次 openSession（会清空 animatingId 取消首轮打字机）；
      // createdSession 已是完整 POST 响应，activeSession.id 仍可高亮该会话。
      await loadSessions();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "会话创建失败。");
      setInput(q);       // 失败时恢复输入，不丢用户消息
      setActiveSession(null);
      setAnimatingId(null);
    } finally {
      setPending(false);
      activeTurnAbortRef.current = null;
    }
  }

  async function appendQuestion(nextQuery: string) {
    const q = nextQuery.trim();
    if (!q || !activeSession || pending) return;
    setPending(true);
    setMessage("");

    // 乐观渲染：发送前立即追加用户消息，清空输入框
    const optimisticUserMsg: GlobalChatMessage = {
      id: randomId(),
      role: "user",
      content: q,
      createdAt: new Date().toISOString()
    };
    const sessionBeforeUpdate = activeSession;
    setActiveSession({
      ...activeSession,
      messages: [...activeSession.messages, optimisticUserMsg]
    });
    setInput("");

    const controller = new AbortController();
    activeTurnAbortRef.current = controller;

    try {
      if (sessionBeforeUpdate.architectureVersion === "agent-gateway") {
        // agent-gateway：据 architectureVersion 预判直接走共用 SSE 消费（省一次 content-type 分支）；
        // consumeAgentTurn 内部仍按响应形态分流 live SSE / JSON 200（reused①②）/ 202（reused③ 重试）。
        const idempotencyKey = randomId();
        const relaySession = await consumeAgentTurn(sessionBeforeUpdate.id, q, idempotencyKey, controller.signal);
        if (relaySession) setActiveSession(relaySession);
      } else {
        // legacy：POST /chat-sessions/:id/messages 原样返回 {session}，整体替换 + 打字机，逻辑完全不变。
        const response = await fetch(`/api/platform/chat-sessions/${activeSession.id}/messages`, {
          method: "POST",
          headers: requestHeaders(true),
          body: JSON.stringify({ query: q }),
          signal: controller.signal
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.message ?? "追问失败。");
        const appendedSession = body.session as GlobalChatSession;
        setActiveSession(appendedSession);
        const lastAppendedMsg = appendedSession.messages[appendedSession.messages.length - 1];
        if (lastAppendedMsg?.role === "assistant") setAnimatingId(lastAppendedMsg.id);
      }
      await loadSessions();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "追问失败。");
      setActiveSession(sessionBeforeUpdate);  // 回滚乐观更新
      setAnimatingId(null);
      setInput(q);                            // 恢复输入
    } finally {
      setPending(false);
      activeTurnAbortRef.current = null;
    }
  }

  function submitQuestion(value = input) {
    if (activeSession) void appendQuestion(value);
    else void createSessionFromQuestion(value);
  }

  useEffect(() => {
    if (auth.state === "loading") return;
    void loadSessions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.state, auth.token]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [activeSession?.id, activeSession?.messages.length, pending]);

  useEffect(() => {
    // 卸载时兜底 abort 未完成的 agent-gateway 轮次（首轮 relay / 追问 live SSE）。
    return () => activeTurnAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (auth.state === "loading" || !contextReady || startedInitialQueryRef.current) return;
    const q = initialQuery?.trim();
    if (!q) return;
    startedInitialQueryRef.current = true;
    void createSessionFromQuestion(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.state, auth.token, initialQuery, scope, contextReady]);

  useEffect(() => {
    try {
      const contextRaw = sessionStorage.getItem("ff_companybrain_query_context");
      if (contextRaw) {
        const context = JSON.parse(contextRaw);
        if (context.knowledgeScope === "company" || context.knowledgeScope === "team" || context.knowledgeScope === "private") {
          setScope(context.knowledgeScope);
        }
        sessionStorage.removeItem("ff_companybrain_query_context");
      }
      const raw = sessionStorage.getItem("ff_companybrain_pending_attachments");
      if (!raw) return;
      const labels = JSON.parse(raw);
      if (Array.isArray(labels)) setPendingAttachmentLabels(labels.filter((item): item is string => typeof item === "string"));
      sessionStorage.removeItem("ff_companybrain_pending_attachments");
    } catch {
      setPendingAttachmentLabels([]);
    } finally {
      setContextReady(true);
    }
  }, []);

  return (
    <FrontstageShell active="/app/ask" title="全域问答" eyebrow="公司大脑" initialSnapshot={snapshot}>
      <div
        className={`global-ask-workspace ${railState.historyExpanded ? "history-expanded" : "history-collapsed"} ${railState.sourcesExpanded ? "sources-expanded" : "sources-collapsed"}`}
        data-history-expanded={railState.historyExpanded}
        data-sources-expanded={railState.sourcesExpanded}
      >
        {mobileDrawer ? <button type="button" className="global-mobile-drawer-backdrop" aria-label="关闭辅助面板" onClick={() => closeMobileDrawer()} /> : null}
        <aside
          ref={historyDrawerRef}
          id="global-history-rail"
          className={`global-chat-history ${mobileDrawer === "history" ? "global-mobile-drawer-open" : ""}`}
          aria-label="历史对话"
          aria-hidden={isMobileWorkspace && mobileDrawer !== "history" ? true : undefined}
          aria-modal={isMobileWorkspace && mobileDrawer === "history" ? true : undefined}
          inert={isMobileWorkspace && mobileDrawer !== "history"}
          role={isMobileWorkspace && mobileDrawer === "history" ? "dialog" : undefined}
          onKeyDown={handleMobileDrawerKeyDown}
        >
          {historyPanelVisible ? (
            <>
              <header>
                <span>历史对话</span>
                <div className="global-rail-header-actions">
                  <button
                    type="button"
                    className="global-rail-toggle"
                    aria-label={isMobileWorkspace ? "关闭历史对话抽屉" : "收起历史对话"}
                    aria-controls="global-history-rail"
                    aria-expanded={isMobileWorkspace ? mobileDrawer === "history" : railState.historyExpanded}
                    data-mobile-drawer-close={isMobileWorkspace ? "true" : undefined}
                    onClick={() => isMobileWorkspace ? closeMobileDrawer("history") : dispatchRail({ type: "toggle-history" })}
                  >
                    <span aria-hidden>‹</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSession(null);
                      setInput("");
                      setMessage("");
                    }}
                  >
                    新建
                  </button>
                </div>
              </header>
          <div className="global-history-list">
            {loadingSessions ? <p>正在读取会话...</p> : null}
            {!loadingSessions && sessions.length === 0 ? <p>暂无历史会话。提交第一个问题后，这里会按更新时间排序。</p> : null}
            {sessions.map((item) => (
              <div key={item.id} className={`global-history-item ${activeSession?.id === item.id ? "active" : ""}`}>
                {editingSessionId === item.id ? (
                  <input
                    autoFocus
                    defaultValue={item.title}
                    className="global-history-edit"
                    maxLength={120}
                    onBlur={(event) => void renameSession(item.id, event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void renameSession(item.id, (event.target as HTMLInputElement).value);
                      if (event.key === "Escape") setEditingSessionId(null);
                    }}
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      className="global-history-open"
                      onClick={() => void openSession(item.id)}
                    >
                      <b>{item.title}</b>
                      <span>{scopeLabel(item.scope)} · {item.updatedAtText}</span>
                      <small>{item.latestMessage}</small>
                    </button>
                    <div className="global-history-actions">
                      <button type="button" onClick={() => setEditingSessionId(item.id)} aria-label="重命名会话" title="重命名">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
                      </button>
                      <button type="button" onClick={() => void deleteSession(item.id)} aria-label="删除会话" title="删除">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M10 11v6M14 11v6" /></svg>
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
          <section className="global-scope-card">
            <span>当前知识范围</span>
            <p>{scopeDescription(scope)}</p>
          </section>
            </>
          ) : (
            <button
              type="button"
              className="global-rail-toggle global-rail-restore"
              aria-label="展开历史对话"
              aria-controls="global-history-rail"
              aria-expanded={railState.historyExpanded}
              onClick={() => dispatchRail({ type: "toggle-history" })}
            >
              <span aria-hidden>›</span>
              <span>历史</span>
            </button>
          )}
        </aside>

        <main
          className="global-chat-thread"
          aria-label="全域问答会话"
          aria-hidden={isMobileWorkspace && mobileDrawer ? true : undefined}
          inert={isMobileWorkspace && !!mobileDrawer}
        >
          <div className="global-mobile-drawer-triggers" aria-label="问答辅助面板">
            <button
              ref={historyDrawerTriggerRef}
              type="button"
              className="global-rail-toggle"
              aria-label="打开历史对话"
              aria-controls="global-history-rail"
              aria-expanded={mobileDrawer === "history"}
              onClick={() => setMobileDrawer("history")}
            >
              <span aria-hidden>☰</span>
              <span>历史</span>
            </button>
            <button
              ref={sourcesDrawerTriggerRef}
              type="button"
              className="global-rail-toggle"
              aria-label="打开溯源信息和场景推荐"
              aria-controls="global-sources-rail"
              aria-expanded={mobileDrawer === "sources"}
              onClick={() => setMobileDrawer("sources")}
            >
              <span aria-hidden>☷</span>
              <span>来源</span>
            </button>
          </div>
          {!activeSession ? (
            <section className="global-empty-state">
              <span>全域问答</span>
              <h1>先提出一个业务问题，再让公司大脑组织证据。</h1>
              <p>系统会在当前账号可访问的资料中做混合检索（传统检索 + 知识图谱），并把来源与权限范围一起呈现。</p>
              <div className="global-empty-suggestions" aria-label="最近使用">
                <span>{sessions.length > 0 ? "最近使用" : "开始之前"}</span>
                <div className="global-empty-grid">
                  {recentGlobalEntries.map((entry) => (
                  <button key={entry.id} type="button" onClick={entry.action}>
                    <small>{entry.meta}</small>
                    <b>{entry.title}</b>
                    <span>{entry.description}</span>
                  </button>
                  ))}
                  {recentGlobalEntries.length === 0 ? (
                    <Link href="/app/library">先在文件库上传资料，审核通过后即可问答</Link>
                  ) : null}
                </div>
              </div>
            </section>
          ) : (
            <div className="global-chat-messages">
              {activeSession.messages.map((item) => (
                <article key={item.id} className={`global-message ${item.role === "user" ? "user" : "assistant"}`}>
                  <span>{item.role === "user" ? "你" : "公司大脑"}</span>
                  {item.role === "user" ? <p>{item.content}</p> : <AssistantText content={item.content} animate={item.id === animatingId} />}
                  {item.role === "assistant" && item.contextTrace ? (
                    <div className="global-answer-tags global-inline-references">
                      {item.contextTrace.route === "direct" ? <em>直接回答</em> : null}
                      {item.contextTrace.route === "retrieve"
                        ? item.contextTrace.retrievalTracks.filter((track) => track.count > 0).map((track) => <em key={track.label}>{track.label} {track.count}</em>)
                        : null}
                      {/* P52 §六阶段3（3D）：最小展示路由剪枝信息，不做花哨 UI。 */}
                      {item.contextTrace.routing && item.contextTrace.routing.prunedEngines.length > 0 ? (
                        <em>已剪枝 {item.contextTrace.routing.prunedEngines.join("、")}</em>
                      ) : null}
                    </div>
                  ) : null}
                  {item.role === "assistant" ? <AnswerFeedback traceId={item.traceId} /> : null}
                </article>
              ))}
              {pending && !activeSession.messages.some((item) => item.id.startsWith("streaming_")) ? (
                <article className="global-message assistant loading">
                  <span>公司大脑</span>
                  <p>正在检索可访问知识、整理上下文和生成回答...</p>
                </article>
              ) : null}
              <div ref={messagesEndRef} aria-hidden />
            </div>
          )}
          {message ? <p className="global-error">{message}</p> : null}

          <form
            className="global-composer"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const nextQuery = String(form.get("q") ?? "");
              submitQuestion(nextQuery);
              event.currentTarget.reset();
            }}
          >
            <label htmlFor="global-ask-input">问公司大脑</label>
            <textarea
              id="global-ask-input"
              name="q"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                // Enter 发送，Shift+Enter 换行；中文输入法组字中的回车不触发发送
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  submitQuestion();
                }
              }}
              placeholder={activeSession ? "继续追问，系统会保留本次会话上下文..." : "输入复杂的业务问题，例如：提取并对比过去三个季度华东区的核心销售数据..."}
              rows={4}
            />
            <div className="global-composer-actions">
              <label htmlFor="global-ask-attachments">
                上传资料
                <input
                  id="global-ask-attachments"
                  type="file"
                  multiple
                  accept=".pdf,.doc,.docx,.md,.csv,.xlsx,.json,image/*,audio/*,video/*"
                  onChange={(event) => setAttachments(Array.from(event.currentTarget.files ?? []))}
                />
              </label>
              <select value={scope} onChange={(event) => setScope(event.target.value as GlobalChatScope)} disabled={!!activeSession?.id} aria-label="知识范围">
                <option value="company">全公司知识</option>
                <option value="team">团队知识</option>
                <option value="private">个人资料</option>
              </select>
              <select value={activeModule} onChange={(event) => setActiveModule(event.target.value as "global" | "traditional-rag" | "graph-rag")} disabled={!!activeSession?.id} aria-label="检索链路">
                <option value="global">双链路检索</option>
                <option value="traditional-rag">传统检索</option>
                <option value="graph-rag">图谱检索</option>
              </select>
              {activeSession?.id && <small className="global-scope-hint">范围与链路已锁定，切换请新建会话</small>}
              <button type="submit" disabled={pending}>{pending ? "生成中" : "发送"}</button>
            </div>
            {attachments.length || pendingAttachmentLabels.length ? (
              <div className="global-attachment-list">
                {attachments.map((file) => <span key={`${file.name}-${file.size}`}>{formatAttachmentMeta(file)}</span>)}
                {pendingAttachmentLabels.map((label) => <span key={label}>{label}</span>)}
              </div>
            ) : null}
          </form>
        </main>

        <aside
          ref={sourcesDrawerRef}
          id="global-sources-rail"
          className={`global-source-rail ${mobileDrawer === "sources" ? "global-mobile-drawer-open" : ""}`}
          aria-label="溯源信息和场景推荐"
          aria-hidden={isMobileWorkspace && mobileDrawer !== "sources" ? true : undefined}
          aria-modal={isMobileWorkspace && mobileDrawer === "sources" ? true : undefined}
          inert={isMobileWorkspace && mobileDrawer !== "sources"}
          role={isMobileWorkspace && mobileDrawer === "sources" ? "dialog" : undefined}
          onKeyDown={handleMobileDrawerKeyDown}
        >
          {sourcesPanelVisible ? (
            <>
              <div className="global-source-rail-toolbar">
                <button
                  type="button"
                  className="global-rail-toggle"
                  aria-label={isMobileWorkspace ? "关闭溯源信息和场景推荐抽屉" : "收起溯源信息和场景推荐"}
                  aria-controls="global-sources-rail"
                  aria-expanded={isMobileWorkspace ? mobileDrawer === "sources" : railState.sourcesExpanded}
                  data-mobile-drawer-close={isMobileWorkspace ? "true" : undefined}
                  onClick={() => isMobileWorkspace ? closeMobileDrawer("sources") : dispatchRail({ type: "toggle-sources" })}
                >
                  <span aria-hidden>›</span>
                </button>
              </div>
          <section className="global-source-panel">
            <header>
              <span>本轮来源</span>
              <b>{isDirectAnswer ? "未检索" : `${activeCitations.length} 条`}</b>
            </header>
            {activeCitations.length === 0 ? (
              <p>{isDirectAnswer ? "本轮识别为通用对话，由模型直接回答，没有调用企业知识库。" : "开始提问后，这里会展示命中的资料、知识类型和来源场景。"}</p>
            ) : null}
            {citationGroups.map((group) => (
              <section key={group.type} className="global-source-section">
                <header>
                  <h3>{group.type}</h3>
                  <span>{group.items.length} 条</span>
                </header>
                <p>{knowledgeSourceHint(group.type)}</p>
                {group.items.map((citation, index) => (
                  <article key={`${citation.knowledgeObjectId}-${citation.sourceOriginalName}-${index}`}>
                    <em>{sourceBadgeForCitation(citation)}</em>
                    <b>{citation.scenarioName}</b>
                    <small>{displaySourceName(citation.sourceOriginalName)}</small>
                    <p>{citation.excerpt}</p>
                  </article>
                ))}
              </section>
            ))}
          </section>

          <section className="global-source-panel">
            <header>
              <span>回答范围</span>
              <b>{activeTrace?.scopeLabel ?? scopeLabel(scope)}</b>
            </header>
            <ul className="global-answer-scope-list">
              <li><b>知识范围</b><span>{scopeDescription(activeSession?.scope ?? scope)}</span></li>
              <li><b>连续追问</b><span>{activeSession ? "会沿用当前会话的问题线索" : "提交问题后开始新会话"}</span></li>
              <li><b>路由判断</b><span>{activeTrace?.routeReason ?? "提交问题后判断是否需要检索知识库"}</span></li>
              <li><b>来源说明</b><span>{isDirectAnswer ? "本轮未检索企业知识" : activeCitations.length ? "已返回可追踪资料依据" : "回答后展示命中的来源"}</span></li>
            </ul>
          </section>

          <section className="global-source-panel">
            <header>
              <span>继续追问</span>
              <b>试试这些问题</b>
            </header>
            {suggestedQuestions.map((question) => (
              <button key={question} type="button" onClick={() => setInput(question)}>{question}</button>
            ))}
          </section>
            </>
          ) : (
            <button
              type="button"
              className="global-rail-toggle global-rail-restore"
              aria-label={`展开溯源信息，${activeCitations.length} 条来源`}
              aria-controls="global-sources-rail"
              aria-expanded={railState.sourcesExpanded}
              onClick={() => dispatchRail({ type: "toggle-sources" })}
            >
              <span aria-hidden>‹</span>
              <span>来源</span>
              <b>{activeCitations.length}</b>
            </button>
          )}
        </aside>
      </div>
    </FrontstageShell>
  );
}


export function LibraryPage() {
  const auth = useAuth();
  const [files, setFiles] = useState<FileRecord[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("private");
  const [uploading, setUploading] = useState(false);
  const [previewFile, setPreviewFile] = useState<FileRecord | null>(null);

  async function loadFiles() {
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
  }

  useEffect(() => {
    void loadFiles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.token]);

  async function handleUpload(file: File) {
    if (!auth.token || uploading) return;
    setUploading(true);
    setMessage("");
    try {
      await filesApi.upload(auth.token, { file, visibility });
      await loadFiles();
    } catch (error) {
      setMessage(describeApiError(error));
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteFile(file: FileRecord) {
    if (!auth.token) return;
    if (!window.confirm(`确认删除文件「${file.name}」？将同时清理其图谱/检索数据（重新上传可再次入库）。`)) return;
    setMessage("");
    try {
      await filesApi.remove(auth.token, file.id);
      await loadFiles();
      setMessage(`已删除文件「${file.name}」。`);
    } catch (error) {
      setMessage(describeApiError(error));
    }
  }

  const reviewLabel: Record<FileRecord["review_status"], string> = {
    awaiting_review: "待审核",
    ready: "已通过",
    rejected: "已驳回"
  };

  return (
    <FrontstageShell active="/app/library" title="文件库" eyebrow="资料上传与权限">
      <div className="library-page">
        <section className="library-upload-card">
          <span>上传资料</span>
          <h1>把资料放进公司知识库</h1>
          <p>选择可见范围后上传，管理员审核通过后即可在问答中检索到。</p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const input = event.currentTarget.elements.namedItem("file") as HTMLInputElement;
              const file = input.files?.[0];
              if (file) void handleUpload(file);
              event.currentTarget.reset();
            }}
          >
            <div className="library-visibility-options" role="radiogroup" aria-label="可见范围">
              {visibilityOptions.map((option) => (
                <label key={option.value} className={visibility === option.value ? "active" : ""}>
                  <input
                    type="radio"
                    name="visibility"
                    value={option.value}
                    checked={visibility === option.value}
                    onChange={() => setVisibility(option.value)}
                  />
                  <b>{option.label}</b>
                  <span>{option.description}</span>
                </label>
              ))}
            </div>
            <div className="library-upload-row">
              <input
                id="library-file-input"
                name="file"
                type="file"
                accept=".pdf,.docx,.md,.txt,.csv,.xlsx"
                required
              />
              <button type="submit" disabled={uploading}>{uploading ? "上传中..." : "上传"}</button>
            </div>
          </form>
        </section>

        <section className="library-file-list" aria-label="文件列表">
          <header><h2>我的文件</h2><span>{files.length} 个</span></header>
          {state === "loading" ? <p>正在读取文件...</p> : null}
          {state === "ready" && files.length === 0 ? <p>还没有上传文件。上传后需要管理员审核通过才能被检索。</p> : null}
          <div className="library-file-table">
            {files.map((file) => (
              <article key={file.id} className={`library-file-row status-${file.review_status}`}>
                <div className="library-file-main">
                  <b>{file.name}</b>
                  <small>{visibilityText(file.visibility)}{file.team_id ? ` · 团队：${file.team_id}` : ""} · 上传者：{file.uploaded_by_username}</small>
                </div>
                <span className={`library-status-badge ${file.review_status}`}>{reviewLabel[file.review_status]}</span>
                <button type="button" className="library-preview-button" onClick={() => setPreviewFile(file)}>预览</button>
                {auth.user?.is_admin ? (
                  <button type="button" className="library-preview-button library-delete-button" onClick={() => void handleDeleteFile(file)}>删除</button>
                ) : null}
                {file.reject_reason ? <p className="library-reject-reason">驳回原因：{file.reject_reason}</p> : null}
                {file.review_status === "ready" ? (
                  <Link href={`/app/ask?q=${encodeURIComponent(`关于《${file.name}》的核心内容是什么？`)}`}>就文件提问</Link>
                ) : null}
              </article>
            ))}
          </div>
        </section>
        {message ? <p className="library-error">{message}</p> : null}
        {previewFile && auth.token ? (
          <FilePreviewModal file={previewFile} token={auth.token} onClose={() => setPreviewFile(null)} />
        ) : null}
      </div>
    </FrontstageShell>
  );
}

export function SettingsPage({ initialSnapshot }: { initialSnapshot?: PlatformSnapshot } = {}) {
  const auth = useAuth();
  const { snapshot } = usePlatformSnapshot(initialSnapshot);
  const account = useMemo(
    () => auth.user ? buildAccountPermissionViewModel({ user: auth.user, snapshot }) : null,
    [auth.user, snapshot]
  );

  if (!account) return null;

  return (
    <FrontstageShell active="/app/settings" title="账号与权限" eyebrow="账号与知识权限" initialSnapshot={snapshot}>
      <div className="account-permission-page">
        <section className="account-permission-header" data-account-section="header">
          <span>账号中心</span>
          <h1>账号与权限</h1>
          <p>这里展示当前账号已获授权的身份归属与知识访问边界。</p>
        </section>
        <div className="account-permission-grid">
          <section className="account-permission-section" data-account-section="identity">
            <header>
              <span>身份归属</span>
              <h2>当前账号</h2>
            </header>
            <dl className="account-permission-details">
              <div><dt>账号</dt><dd>{account.identity.displayName}（{account.identity.username}）</dd></div>
              <div><dt>组织</dt><dd>{account.identity.organizationLabel}</dd></div>
              <div><dt>所属团队</dt><dd>{account.identity.teamLabels.length > 0 ? account.identity.teamLabels.join("、") : "未分配团队"}</dd></div>
              <div><dt>角色</dt><dd>{account.identity.roleLabel}</dd></div>
            </dl>
          </section>
          <div className="account-permission-side">
            <section className="account-permission-section" data-account-section="permissions">
              <header>
                <span>权限范围</span>
                <h2>可见知识资产</h2>
              </header>
              <div className="account-permission-counts">
                <div><b>{account.knowledgeCounts.private} 个资产</b><span>个人知识仅当前账号可见。</span></div>
                <div><b>{account.knowledgeCounts.team} 个资产</b><span>团队知识按所属团队授权。</span></div>
                <div><b>{account.knowledgeCounts.company} 个资产</b><span>公司知识在当前账号范围内可检索。</span></div>
              </div>
            </section>
            <section className="account-permission-section account-permission-links" data-account-section="quick-links">
              <header>
                <span>快捷入口</span>
                <h2>继续处理工作</h2>
              </header>
              <div>
                {account.links.filter((link) => link.visible).map((link) => (
                  <Link key={link.id} href={link.href}>
                    {link.id === "library"
                      ? "打开文件库"
                      : link.id === "ask"
                        ? "去全域问答"
                        : "进入运营后台"}
                  </Link>
                ))}
              </div>
            </section>
          </div>
        </div>
      </div>
    </FrontstageShell>
  );
}

function FrontstageShell({ active, title, eyebrow, initialSnapshot, children }: ShellProps) {
  const auth = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const currentUser = auth.user?.display_name || auth.user?.username || workspaceProfile.currentUser;
  const userInitial = currentUser.trim().slice(0, 1) || "用";
  const roleLabel = auth.user?.is_admin ? "管理员" : "成员";
  const scopeLabel = formatUserScope(auth.user);

  async function handleLogout() {
    try {
      await auth.logout();
      router.replace(`/login?next=${encodeURIComponent(pathname || active || "/app")}`);
    } catch {
      // AuthProvider 保留有效会话并把失败原因写入 auth.message，允许用户重试。
    }
  }

  return (
    <div className="ux-shell">
      <aside className="ux-sidebar">
        <Link href="/" className="ux-brand" aria-label="返回官网"><Logo size={30} /></Link>
        <nav className="ux-nav" aria-label="前台工作区导航">
          {workspaceNav.map((item) => {
            const isActive = active === item.href || (item.href !== "/app" && active.startsWith(item.href));
            return (
              <Link key={item.href} href={item.href} className={isActive ? "active" : ""}>
                <i aria-hidden>{navGlyphs[item.href] ?? "•"}</i>
                <b>{item.label}</b>
                <span>{item.description}</span>
              </Link>
            );
          })}
        </nav>
      </aside>
      <div className="ux-content">
        <header className="ux-header">
          <div className="ux-header-title">
            <small>{eyebrow ?? "公司大脑"}</small>
            <b>{title}</b>
          </div>
          <label className="ux-search">
            <span>⌘K</span>
            <input placeholder="搜索场景、资料、答案、任务..." />
          </label>
          <div className="ux-header-actions">
            {auth.user?.is_admin ? <Link className="ux-header-link" href="/admin">运营后台</Link> : null}
            <NotificationBell />
            <ThemeToggle />
            <details className="ux-account-menu">
              <summary aria-label="账号与权限菜单">
                <i>{userInitial}</i>
                <span>
                  <b>{currentUser}</b>
                  <small>{roleLabel}</small>
                </span>
              </summary>
              <div className="ux-account-popover">
                <div className="ux-account-card">
                  <i>{userInitial}</i>
                  <div>
                    <b>{currentUser}</b>
                    <span>{auth.user?.username ?? "当前账号"} · {roleLabel}</span>
                  </div>
                </div>
                <dl className="ux-account-meta">
                  <div>
                    <dt>权限范围</dt>
                    <dd>{scopeLabel}</dd>
                  </div>
                  <div>
                    <dt>数据边界</dt>
                    <dd>个人、团队、公司级知识按账号过滤</dd>
                  </div>
                </dl>
                <div className="ux-account-actions">
                  <Link href="/app/settings">账号与权限</Link>
                  {auth.user?.is_admin ? <Link href="/admin">进入知识运营后台</Link> : null}
                  <button type="button" onClick={handleLogout}>退出登录</button>
                </div>
                {auth.message ? <p className="auth-error" role="alert">{auth.message}</p> : null}
              </div>
            </details>
          </div>
        </header>
        <main className="ux-main">{children}</main>
      </div>
    </div>
  );
}

function formatUserScope(user: { organization_id?: string; team_ids?: string[] } | null) {
  if (!user) return "未登录";
  const organizationName = formatOrganizationName(user.organization_id);
  const teamNames = (user.team_ids ?? []).map(formatTeamName).filter(Boolean);
  if (teamNames.length > 0) return `${organizationName} / ${teamNames.join("、")}`;
  return `${organizationName} / 个人空间`;
}

function formatOrganizationName(id?: string) {
  if (!id) return "当前组织";
  const map: Record<string, string> = {
    "org-main": "企业组织",
    "org_companybrain": "企业组织"
  };
  return map[id] ?? id;
}

function formatTeamName(id: string) {
  const map: Record<string, string> = {
    sales: "销售团队",
    product: "产品团队",
    legal: "法务团队",
    ops: "运营团队",
    "default-team": "默认团队",
    "platform-admin": "平台管理员"
  };
  return map[id] ?? id;
}

function PanelHeading({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <header className="panel-heading">
      <span>{eyebrow}</span>
      <h2>{title}</h2>
    </header>
  );
}

function SettingsBlock({ title, items }: { title: string; items: string[] }) {
  return (
    <section className="ux-panel">
      <h2>{title}</h2>
      <div className="ux-action-list">
        {items.map((item, idx) => <div key={`${item}-${idx}`} className="ux-action-row static"><b>{item}</b></div>)}
      </div>
    </section>
  );
}

function InfoSection({ title, items, ordered = false }: { title: string; items: string[]; ordered?: boolean }) {
  return (
    <section className="ux-info-section">
      <h2>{title}</h2>
      {ordered ? <ol>{items.map((item, idx) => <li key={`${item}-${idx}`}>{item}</li>)}</ol> : <Pills items={items} />}
    </section>
  );
}

function PanelTitle({ title, actionHref, actionLabel }: { title: string; actionHref: string; actionLabel: string }) {
  return (
    <div className="ux-panel-title">
      <h2>{title}</h2>
      <Link href={actionHref}>{actionLabel}</Link>
    </div>
  );
}

function Pills({ items }: { items: string[] }) {
  return <div className="ux-pills">{items.map((item) => <span key={item}>{item}</span>)}</div>;
}

function Meta({ label, value }: { label: string; value: string }) {
  return <div className="ux-meta"><span>{label}</span><b>{value}</b></div>;
}

function statusLabel(status: ScenarioInstance["status"] | ProcessingTask["status"]) {
  if (status === "ready") return "可使用";
  if (status === "processing") return "处理中";
  if (status === "waiting_review") return "待复核";
  if (status === "submitted") return "已提交";
  if (status === "failed") return "失败";
  return "草稿";
}

function countScenariosByStatus(scenarios: ScenarioInstance[], label: string) {
  if (label === "全部") return scenarios.length;
  if (label === "处理中") return scenarios.filter((scenario) => scenario.status !== "ready" && scenario.status !== "failed").length;
  return scenarios.filter((scenario) => statusLabel(scenario.status) === label).length;
}

function truncateText(value: string, maxLength: number) {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 1))}…`;
}

function scenarioTabLabel(tab: ScenarioTab) {
  const labels: Record<ScenarioTab, string> = {
    overview: "概览",
    data: "资料",
    tasks: "任务",
    ask: "问答",
    outputs: "产物",
    settings: "设置"
  };
  return labels[tab];
}

function taskStatusGroup(task: ProcessingTask) {
  if (task.waitingFor === "后台管理员" || task.status === "submitted") return "待管理员确认";
  if (task.status === "ready") return "可使用";
  if (task.status === "failed") return "失败";
  return "处理中";
}

function visibilityText(value: Visibility) {
  if (value === "private") return "仅自己可用";
  if (value === "team") return "团队内可用";
  return "公司级场景";
}

function compareTaskTime(a: string, b: string) {
  return taskTimeRank(b) - taskTimeRank(a);
}

function taskTimeRank(value: string) {
  // 对齐 displayRelativeTime 的真实输出：刚刚 / N 分钟前 / N 小时前 / N 天前。
  // rank 越大表示越新（越靠前）：以"距今分钟数"取负偏移，分钟前>小时前>天前。
  if (value.includes("刚刚")) return Number.MAX_SAFE_INTEGER;
  const minute = value.match(/(\d+)\s*分钟前/);
  if (minute) return 1_000_000_000 - Number(minute[1]);
  const hour = value.match(/(\d+)\s*小时前/);
  if (hour) return 1_000_000_000 - Number(hour[1]) * 60;
  const day = value.match(/(\d+)\s*天前/);
  if (day) return 1_000_000_000 - Number(day[1]) * 1440;
  // 兼容可能的历史绝对文案
  if (value.includes("今天")) return 900_000_000;
  if (value.includes("昨天")) return 800_000_000;
  return 0;
}

function displaySourceName(value: string) {
  return value
    .replace(/\.(json|csv|md|txt|pdf|docx|xlsx)$/i, "")
    .replace(/RFP/gi, "投标问卷")
    .replace(/FAQ/gi, "常见问题");
}

function knowledgeTypeLabel(engine: LiveScenarioAnswer["engine"]) {
  if (engine === "Naive RAG") return "文档证据";
  if (engine === "GraphRAG") return "关系图谱";
  return "知识百科";
}

function groupScenarioCitations(citations: ScenarioCitation[]) {
  const order: Array<ScenarioCitation["engine"]> = ["Naive RAG", "GraphRAG", "Gbrain"];
  return order
    .map((engine) => ({
      engine,
      label: knowledgeTypeLabel(engine),
      count: citations.filter((citation) => citation.engine === engine).length
    }))
    .filter((group) => group.count > 0);
}

function scenarioEngineClass(engine: LiveScenarioAnswer["engine"]) {
  if (engine === "Naive RAG") return "document";
  if (engine === "GraphRAG") return "graph";
  return "wiki";
}

function scenarioEvidenceBadge(engine: LiveScenarioAnswer["engine"]) {
  if (engine === "Naive RAG") return "原文片段";
  if (engine === "GraphRAG") return "关系线索";
  return "知识条目";
}

function scenarioEvidenceHint(engine: LiveScenarioAnswer["engine"]) {
  if (engine === "Naive RAG") return "来自文档切片与向量召回，用于核对制度、合同、表格和流程原文。";
  if (engine === "GraphRAG") return "来自实体、事件和关系路径，用于判断客户、需求、风险与证据之间的连接。";
  return "来自已沉淀的知识页与事实卡，用于复用稳定结论和业务口径。";
}

function scenarioEvidenceFacts(excerpt: string) {
  const normalized = excerpt.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const semicolonFacts = normalized
    .split(/[；;]/)
    .map((item) => item.trim())
    .filter(Boolean);
  if (semicolonFacts.length > 1) return semicolonFacts.map((item) => truncateText(item, 92));
  const sentenceFacts = normalized
    .split(/(?<=[。！？!?])\s*/)
    .map((item) => item.trim())
    .filter(Boolean);
  if (sentenceFacts.length > 1) return sentenceFacts.slice(0, 3).map((item) => truncateText(item, 92));
  return [truncateText(normalized, 150)];
}

function groupGlobalCitations(citations: GlobalChatCitation[]) {
  // 桶间按「桶内最高分」排序：citations 已是 rerank 相关度降序，故按类型首次出现顺序收集，
  // 天然等价于按各类型最高分降序排桶；桶内保持数组顺序（仍是分数序）。空桶不会产生。
  const groups = new Map<GlobalChatCitation["knowledgeType"], GlobalChatCitation[]>();
  for (const citation of citations) {
    const items = groups.get(citation.knowledgeType);
    if (items) items.push(citation);
    else groups.set(citation.knowledgeType, [citation]);
  }
  return [...groups].map(([type, items]) => ({ type, items }));
}

function knowledgeSourceHint(type: GlobalChatCitation["knowledgeType"]) {
  if (type === "文档证据") return "来自 PDF、Word、Markdown、表格等资料的可追溯片段，适合核对制度、合同和流程依据。";
  if (type === "关系图谱") return "来自实体、事件和关系路径，适合判断客户、人员、供应商和风险之间的关联。";
  return "来自已经沉淀的知识页、手册和事实卡，适合快速复用稳定结论。";
}

function sourceBadgeForCitation(citation: GlobalChatCitation) {
  if (citation.knowledgeType === "文档证据") return "原文片段";
  if (citation.knowledgeType === "关系图谱") return "关系线索";
  return "知识条目";
}

function recommendTemplatesForGlobalAnswer(query: string, citations: GlobalChatCitation[]) {
  if (citations.length === 0) return [];
  const text = `${query} ${citations.map((citation) => `${citation.scenarioName} ${citation.sourceOriginalName} ${citation.knowledgeType} ${citation.excerpt}`).join(" ")}`.toLowerCase();
  const types = new Set(citations.map((citation) => citation.knowledgeType));
  const scored = officialTemplates.map((template) => {
    const searchable = [
      template.name,
      template.category,
      template.headline,
      ...template.bestFor,
      ...template.inputExamples,
      ...template.outputCapabilities
    ].join(" ").toLowerCase();
    let score = 0;
    for (const token of searchTokens(text)) {
      if (searchable.includes(token)) score += Math.min(6, token.length);
    }
    if (types.has("关系图谱") && template.productForm.includes("graph_explorer")) score += 12;
    if (types.has("文档证据") && template.productForm.includes("document_review")) score += 10;
    if (types.has("文档证据") && template.productForm.includes("chat")) score += 4;
    if (types.has("知识百科") && template.productForm.includes("knowledge_portal")) score += 8;
    if (text.includes("客户") && template.id === "customer-360") score += 10;
    if ((text.includes("制度") || text.includes("政策") || text.includes("报销")) && template.id === "policy-evidence") score += 10;
    if ((text.includes("合同") || text.includes("条款")) && template.id === "contract-playbook") score += 10;
    if ((text.includes("风险") || text.includes("关系")) && template.id === "risk-investigation") score += 8;
    return { template, score };
  });
  return scored
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((item) => item.template);
}

function searchTokens(value: string) {
  return Array.from(new Set(value
    .replace(/[？?，,。；;：:、（）()【】\[\]{}"'“”‘’·/\\_-]/g, " ")
    .split(/\s+/)
    .map((item) => item.trim())
    .filter((item) => item.length >= 2)
    .slice(0, 32)));
}

function scopeLabel(scope: GlobalChatScope) {
  if (scope === "private") return "个人资料";
  if (scope === "team") return "团队知识";
  return "全公司知识";
}

function scopeDescription(scope: GlobalChatScope) {
  if (scope === "private") return "只检索当前账号自己提交并已发布的资料，不进入团队或公司级召回。";
  if (scope === "team") return "检索当前账号所属团队可访问的知识，并叠加自己的个人资料。";
  return "检索公司级可见知识，并叠加当前账号有权限访问的团队和个人资料。";
}

function formatAttachmentMeta(file: File) {
  const size = file.size >= 1024 * 1024 ? `${(file.size / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(file.size / 1024))}KB`;
  return `${file.name} · ${size}`;
}

function makeTemplateSampleFile(sample: TemplateDemoWalkthrough["sampleInputs"][number]) {
  const typeMap: Record<string, string> = {
    md: "text/markdown",
    txt: "text/plain",
    csv: "text/csv",
    json: "application/json",
    pdf: "application/pdf"
  };
  const content = [
    `# ${sample.title}`,
    sample.description,
    "这是一份用于跑通真实提交链路的案例资料，会随场景提交进入后台资料请求。"
  ].join("\n\n");
  return new File([content], sample.fileName, { type: typeMap[sample.fileType] ?? "text/plain" });
}

function displaySourceType(value: string) {
  const normalized = value.toLowerCase();
  if (normalized.includes("csv") || normalized.includes("xlsx")) return "表格";
  if (normalized.includes("json")) return "关系数据";
  if (normalized.includes("md") || normalized.includes("txt")) return "文本";
  return "文档";
}

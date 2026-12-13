"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { Logo } from "../site/logo";
import { ThemeToggle } from "../theme-provider";
import { useAuth } from "../../lib/auth-context";
import { adminApi, filesApi, describeApiError, type FileRecord, type Team, type User } from "../../lib/api";
import { FilePreviewModal } from "../app/file-preview-modal";

// 求职版管理后台：审核队列、用户管理、处理管线、系统接入四个入口。
const adminNavItems = [
  { label: "总览", href: "/admin" },
  { label: "文件审核", href: "/admin/review" },
  { label: "处理管线", href: "/admin/pipelines" },
  { label: "用户管理", href: "/admin/users" },
  { label: "系统接入", href: "/admin/settings" }
];

function fileVisibilityLabel(file: FileRecord): string {
  if (file.visibility === "private") return "仅自己";
  if (file.visibility === "team") return "团队可见";
  return "全公司可见";
}

export function AdminOverviewPage() {
  const auth = useAuth();
  const [pendingCount, setPendingCount] = useState<number | null>(null);

  useEffect(() => {
    if (!auth.token) return;
    let cancelled = false;
    filesApi.list(auth.token)
      .then((body) => {
        if (!cancelled) {
          setPendingCount(body.files.filter((file) => file.review_status === "awaiting_review").length);
        }
      })
      .catch(() => {
        if (!cancelled) setPendingCount(null);
      });
    return () => {
      cancelled = true;
    };
  }, [auth.token]);

  const entries = [
    { href: "/admin/review", label: "文件审核", value: pendingCount === null ? "—" : String(pendingCount), helper: "待审核文件" },
    { href: "/admin/users", label: "用户管理", value: "→", helper: "查看用户并变更团队归属" },
    { href: "/admin/settings", label: "系统接入", value: "→", helper: "服务与模型接入配置" }
  ];

  return (
    <AdminShell active="/admin" title="运营总览">
      <AdminPageHead
        eyebrow="运营总览"
        title="审核、权限与系统接入"
        description="管理员进入后台后，先处理待审核文件，再管理用户团队归属与系统接入。"
        actions={<Link className="admin-primary-action" href="/admin/review">处理待审核文件</Link>}
      />

      <section className="admin-kpi-row admin-kpi-row-dashboard" aria-label="后台关键指标">
        {entries.map((item) => (
          <Link href={item.href} key={item.href} className="admin-kpi-tile healthy">
            <span>{item.label}</span>
            <b>{item.value}</b>
            <small>{item.helper}</small>
          </Link>
        ))}
      </section>
    </AdminShell>
  );
}

export function ReviewQueuePage() {
  const auth = useAuth();
  const [files, setFiles] = useState<FileRecord[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectNote, setRejectNote] = useState("");
  const [pendingAction, setPendingAction] = useState(false);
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

  async function review(fileId: string, action: "approve" | "reject", note?: string) {
    if (!auth.token || pendingAction) return;
    setPendingAction(true);
    setMessage("");
    try {
      await filesApi.review(auth.token, fileId, { action, note });
      setRejectingId(null);
      setRejectNote("");
      await loadFiles();
    } catch (error) {
      setMessage(describeApiError(error));
    } finally {
      setPendingAction(false);
    }
  }

  const pending = files.filter((file) => file.review_status === "awaiting_review");
  const reviewed = files.filter((file) => file.review_status !== "awaiting_review");

  return (
    <AdminShell active="/admin/review" title="文件审核">
      <AdminPageHead
        eyebrow="文件审核"
        title="审核用户上传的资料"
        description="通过后文件归入对应知识空间并可被检索；驳回后上传者可见原因，可修改后重新上传。"
      />
      {message ? <p className="admin-error">{message}</p> : null}

      <section className="admin-panel admin-review-queue">
        <PanelHead eyebrow="待审核" title={`待审核文件（${pending.length}）`} />
        {state === "loading" ? <p className="admin-panel-empty">正在读取文件...</p> : null}
        {state === "ready" && pending.length === 0 ? <p className="admin-panel-empty">没有待审核文件。</p> : null}
        <div className="admin-review-list">
          {pending.map((file) => (
            <article key={file.id} className="admin-review-item">
              <div className="admin-review-item-main">
                <b>{file.name}</b>
                <small>
                  {fileVisibilityLabel(file)}
                  {file.team_id ? ` · 团队 ${file.team_id}` : ""} · 上传者 {file.uploaded_by_username}
                </small>
              </div>
              {rejectingId === file.id ? (
                <div className="admin-review-reject-form">
                  <button type="button" onClick={() => setPreviewFile(file)} disabled={pendingAction}>预览</button>
                  <input
                    value={rejectNote}
                    onChange={(event) => setRejectNote(event.target.value)}
                    placeholder="驳回原因（必填）"
                    aria-label="驳回原因"
                  />
                  <button type="button" className="admin-review-reject-confirm" onClick={() => void review(file.id, "reject", rejectNote)} disabled={!rejectNote.trim() || pendingAction}>
                    确认驳回
                  </button>
                  <button type="button" onClick={() => { setRejectingId(null); setRejectNote(""); }}>取消</button>
                </div>
              ) : (
                <div className="admin-review-actions">
                  <button type="button" onClick={() => setPreviewFile(file)} disabled={pendingAction}>预览</button>
                  <Link className="admin-review-process-link" href={`/admin/pipelines?file=${encodeURIComponent(file.id)}`}>去处理</Link>
                  <button type="button" onClick={() => setRejectingId(file.id)} disabled={pendingAction}>驳回</button>
                </div>
              )}
            </article>
          ))}
        </div>
      </section>

      <section className="admin-panel admin-review-history">
        <PanelHead eyebrow="已处理" title={`已处理文件（${reviewed.length}）`} />
        {state === "ready" && reviewed.length === 0 ? <p className="admin-panel-empty">还没有已处理的文件。</p> : null}
        <div className="admin-review-list">
          {reviewed.map((file) => (
            <article key={file.id} className="admin-review-item">
              <div className="admin-review-item-main">
                <b>{file.name}</b>
                <small>
                  {file.review_status === "ready" ? "已通过" : "已驳回"}
                  {file.reject_reason ? ` · 原因：${file.reject_reason}` : ""} · 上传者 {file.uploaded_by_username}
                </small>
              </div>
              <button type="button" onClick={() => setPreviewFile(file)} disabled={pendingAction}>预览</button>
            </article>
          ))}
        </div>
      </section>

      {previewFile && auth.token ? (
        <FilePreviewModal file={previewFile} token={auth.token} onClose={() => setPreviewFile(null)} />
      ) : null}
    </AdminShell>
  );
}

export function UsersPage() {
  const auth = useAuth();
  const [users, setUsers] = useState<User[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  const [draftTeam, setDraftTeam] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  useEffect(() => {
    if (!auth.token) return;
    let cancelled = false;
    (async () => {
      setState("loading");
      try {
        const [usersBody, teamsBody] = await Promise.all([
          adminApi.listUsers(auth.token!),
          adminApi.listTeams()
        ]);
        if (cancelled) return;
        setUsers(usersBody.users);
        setTeams(teamsBody.teams.filter((team) => team.registration_enabled && team.id !== "platform-admin"));
        setState("ready");
      } catch (error) {
        if (!cancelled) {
          setMessage(describeApiError(error));
          setState("error");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [auth.token]);

  async function changeTeam(userId: string, teamId: string) {
    if (!auth.token || !teamId || savingId) return;
    setSavingId(userId);
    setMessage("");
    try {
      await adminApi.updateUserTeam(auth.token, userId, teamId);
      const body = await adminApi.listUsers(auth.token);
      setUsers(body.users);
      setDraftTeam((prev) => {
        const next = { ...prev };
        delete next[userId];
        return next;
      });
    } catch (error) {
      setMessage(describeApiError(error));
    } finally {
      setSavingId(null);
    }
  }

  return (
    <AdminShell active="/admin/users" title="用户管理">
      <AdminPageHead
        eyebrow="用户管理"
        title="账号与团队归属"
        description="管理员可把用户变更到其他团队（替换语义，立即生效）；管理员账号本身不参与团队变更。"
      />
      {message ? <p className="admin-error">{message}</p> : null}

      <section className="admin-panel admin-users-panel">
        {state === "loading" ? <p className="admin-panel-empty">正在读取用户...</p> : null}
        {state === "ready" ? (
          <div className="admin-user-table">
            <div className="admin-table-head">
              <span>账号</span>
              <span>角色</span>
              <span>当前团队</span>
              <span>变更团队</span>
              <span>操作</span>
            </div>
            {users.map((user) => {
              const currentTeamId = user.team_ids[0] ?? "";
              const selectedTeamId = draftTeam[user.id] ?? currentTeamId;
              const currentTeam = teams.find((team) => team.id === currentTeamId);
              return (
                <div className="admin-user-row" key={user.id}>
                  <b>{user.username}</b>
                  <span>{user.is_admin ? "管理员" : "普通用户"}</span>
                  <span>{currentTeam?.name ?? currentTeamId ?? "无团队"}</span>
                  <select
                    value={selectedTeamId}
                    onChange={(event) => setDraftTeam((prev) => ({ ...prev, [user.id]: event.target.value }))}
                    disabled={user.is_admin}
                    aria-label={`变更 ${user.username} 的团队`}
                  >
                    {teams.map((team) => (
                      <option key={team.id} value={team.id}>{team.name}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={user.is_admin || selectedTeamId === currentTeamId || savingId === user.id}
                    onClick={() => void changeTeam(user.id, selectedTeamId)}
                  >
                    {savingId === user.id ? "保存中..." : "保存"}
                  </button>
                </div>
              );
            })}
          </div>
        ) : null}
      </section>
    </AdminShell>
  );
}


export function AdminShell({ active, title, children }: { active: string; title: string; children: ReactNode }) {
  const auth = useAuth();
  const currentUser = auth.user?.display_name || auth.user?.username || "管理员";
  return (
    <div className="admin-shell">
      <a className="admin-skip-link" href="#admin-main">跳到主要内容</a>
      <aside className="admin-side">
        <Link href="/" className="admin-brand" aria-label="返回官网">
          <Logo size={30} />
          <small>后台管理台</small>
        </Link>
        <nav aria-label="后台管理导航">
          {adminNavItems.map((item) => (
            <Link
              key={item.href}
              className={item.href === active ? "active" : ""}
              href={item.href}
              aria-current={item.href === active ? "page" : undefined}
            >
              <span>{item.label}</span>
            </Link>
          ))}
        </nav>
        <div className="admin-side-status">
          <span>当前职责</span>
          <b>资料入库、权限复核、知识发布</b>
        </div>
      </aside>
      <main id="admin-main" className="admin-main">
        <header className="admin-top">
          <div>
            <span>{title}</span>
            <small>{currentUser} · 管理员视图</small>
          </div>
          <div className="admin-top-actions">
            <Link href="/app">前台工作区</Link>
            <ThemeToggle />
            <button type="button" onClick={auth.logout}>退出</button>
          </div>
        </header>
        {children}
      </main>
    </div>
  );
}

export function AdminPageHead({ eyebrow, title, description, actions, compact = false }: { eyebrow: string; title: string; description: string; actions?: ReactNode; compact?: boolean }) {
  return (
    <section className={`admin-head admin-page-toolbar ${compact ? "compact" : ""}`} aria-label={`${title} 专业工具栏`}>
      <div>
        <span>{eyebrow}</span>
        <h1>{title}</h1>
        <small>专业工具栏</small>
        <p className="admin-head-context">{description}</p>
      </div>
      {actions ? <div className="admin-head-actions">{actions}</div> : null}
    </section>
  );
}

export function PanelHead({ eyebrow, title, action }: { eyebrow: string; title: string; action?: ReactNode }) {
  return (
    <header className="admin-panel-head">
      <div>
        <span>{eyebrow}</span>
        <h2>{title}</h2>
      </div>
      {action ? <div className="admin-panel-action">{action}</div> : null}
    </header>
  );
}

export function AdminStatusBadge({ status }: { status: string }) {
  return <span className={`admin-status ${statusClass(status)}`}>{statusText(status)}</span>;
}

function statusText(status: string) {
  if (status === "healthy") return "正常";
  if (status === "degraded") return "需复核";
  if (status === "down") return "不可用";
  if (status === "watch") return "观察";
  if (status === "blocked") return "阻塞";
  if (status === "done") return "已完成";
  if (status === "running") return "处理中";
  if (status === "queued") return "排队中";
  if (status === "official") return "已发布";
  if (status === "candidate") return "候选";
  if (status === "experimental") return "试点";
  if (status === "custom") return "自定义";
  if (status === "paused") return "已暂停";
  if (status === "archived") return "已归档";
  return status;
}

function statusClass(status: string) {
  if (["正常", "可运行", "已发布", "已读取", "启用中", "healthy", "done", "official"].includes(status)) return "ok";
  if (["待管理员确认", "等待复核", "观察", "需复核", "等待解析", "watch", "running", "queued", "degraded", "candidate", "experimental", "custom"].includes(status)) return "warn";
  if (["阻塞", "需更新", "blocked", "down", "不可用", "paused", "archived"].includes(status)) return "danger";
  return "neutral";
}


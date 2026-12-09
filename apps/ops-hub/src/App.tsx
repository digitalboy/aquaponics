import { buildFeishuLoginUrl } from "@aquaponics/auth/react";
import {
  Badge,
  Button,
  Card,
  FeishuLoginCard,
  LoadingOverlay,
  LoadingSpinner,
  LoadingState,
  MarkdownView,
  ThemeToggle,
} from "@aquaponics/ui";
import { Bot, Map as MapIcon, MessageSquarePlus, RefreshCw, Send, Sparkles, Sprout, User } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DraftCard } from "./components/DraftCard";
import { LaborLedgerPanel } from "./components/LaborLedgerPanel";
import { ReportDownloadPage } from "./components/ReportDownloadPage";
import { RestQuickConfirmPage } from "./components/RestQuickConfirmPage";
import { StaffFootprintPage } from "./components/StaffFootprintPage";
import { VegManagementPage } from "./components/VegManagementPage";
import type {
  AuthUser,
  DraftLaborPayload,
  OpsMessageRecord,
  OpsRetryItem,
  OpsSessionSummary,
} from "./types";

const QUICK_PROMPTS = [
  "记录今天用工：黄翰斌在B2大棚焊接算1天，何翔宇和莫振强搬沙石各算半天",
  "昨天忘记填了，我想补录昨天临时工的出勤情况",
  "查一下上周一共有多少临时工干活，每个人多少工天？",
  "看看昨天和今天分别安排了哪些人干什么活",
];

function formatLocalShortDateTime(isoUtc: string): string {
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return isoUtc.slice(0, 10);
  return d.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [today, setToday] = useState("");
  const [yesterday, setYesterday] = useState("");
  const [authChecked, setAuthChecked] = useState(false);

  const [sessions, setSessions] = useState<OpsSessionSummary[]>([]);
  const [activeSession, setActiveSession] = useState<OpsSessionSummary | null>(null);
  const [messages, setMessages] = useState<OpsMessageRecord[]>([]);
  const [draft, setDraft] = useState<DraftLaborPayload | null>(null);

  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loadingSession, setLoadingSession] = useState(false);
  const [creatingSession, setCreatingSession] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [failedRetryText, setFailedRetryText] = useState("");
  const [pendingRetries, setPendingRetries] = useState<OpsRetryItem[]>([]);
  const [retryingNow, setRetryingNow] = useState(false);
  const [ledgerRefresh, setLedgerRefresh] = useState(0);
  const [mobileTab, setMobileTab] = useState<"chat" | "ledger">("chat");
  const [pathname, setPathname] = useState(() => window.location.pathname);

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigateTo = (nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, "", nextPath);
      setPathname(nextPath);
    }
  };

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const loadSessions = async () => {
    const res = await fetch("/api/sessions");
    if (!res.ok) return [];
    const data = (await res.json()) as { sessions: OpsSessionSummary[] };
    setSessions(data.sessions ?? []);
    return data.sessions ?? [];
  };

  const openSession = async (sessionId: string) => {
    setLoadingSession(true);
    try {
      const res = await fetch(`/api/sessions/${sessionId}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        session: OpsSessionSummary;
        messages: OpsMessageRecord[];
        pendingRetries?: OpsRetryItem[];
      };
      setActiveSession(data.session);
      setMessages(data.messages ?? []);
      setDraft(data.session.draftPayload ?? null);
      setPendingRetries(data.pendingRetries ?? []);
    } finally {
      setLoadingSession(false);
    }
  };

  const createNewSession = async () => {
    if (creatingSession) return null;
    setErrorMsg("");
    setCreatingSession(true);
    try {
      const res = await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        setErrorMsg("创建新对话失败，请稍后重试。");
        return null;
      }
      const data = (await res.json()) as {
        session: OpsSessionSummary;
        messages: OpsMessageRecord[];
      };
      setActiveSession(data.session);
      setMessages([]);
      setDraft(null);
      await loadSessions();
      return data.session;
    } finally {
      setCreatingSession(false);
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const meRes = await fetch("/api/me");
        if (meRes.status === 401) {
          setAuthChecked(true);
          return;
        }
        const meData = (await meRes.json()) as {
          user: AuthUser;
          today: string;
          yesterday: string;
        };
        setUser(meData.user);
        setToday(meData.today);
        setYesterday(meData.yesterday);
        setAuthChecked(true);

        const list = await loadSessions();
        if (list.length > 0) {
          await openSession(list[0].id);
        } else {
          await createNewSession();
        }
      } catch {
        setAuthChecked(true);
      }
    })();
  }, []);

  // 当存在后台自动重试队列时，每 10 秒静默刷新一次会话，用户不关页面也能自动看到结果
  useEffect(() => {
    if (!activeSession || pendingRetries.length === 0) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/sessions/${activeSession.id}`);
        if (!res.ok) return;
        const data = (await res.json()) as {
          session: OpsSessionSummary;
          messages: OpsMessageRecord[];
          pendingRetries?: OpsRetryItem[];
        };
        setActiveSession(data.session);
        setMessages(data.messages ?? []);
        setDraft(data.session.draftPayload ?? null);
        setPendingRetries(data.pendingRetries ?? []);
        if ((data.pendingRetries ?? []).length === 0) {
          setLedgerRefresh((n) => n + 1);
          void loadSessions();
        }
      } catch {
        // ignore transient polling error
      }
    }, 10000);
    return () => window.clearInterval(timer);
  }, [activeSession?.id, pendingRetries.length]);

  const sendMessage = async (textOverride?: string) => {
    const content = (textOverride ?? input).trim();
    if (!content || sending) return;

    setErrorMsg("");
    setFailedRetryText("");
    setSending(true);
    if (!textOverride) setInput("");

    let targetSession = activeSession;
    if (!targetSession) {
      targetSession = await createNewSession();
      if (!targetSession) {
        setSending(false);
        return;
      }
    }

    const optimisticId = `local_${Date.now()}`;
    const optimisticUserMsg: OpsMessageRecord = {
      id: optimisticId,
      sessionId: targetSession.id,
      role: "user",
      content,
      draftSnapshot: null,
      interactionId: null,
      createdAtUtc: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);

    try {
      const res = await fetch(`/api/sessions/${targetSession.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      const data = (await res.json()) as {
        session?: OpsSessionSummary;
        messages?: OpsMessageRecord[];
        pendingRetries?: OpsRetryItem[];
        submittedResult?: unknown;
        error?: string;
        retryable?: boolean;
      };
      if (!res.ok) {
        const err = new Error(data.error || "发送失败，请稍后重试。");
        (err as Error & { retryable?: boolean }).retryable = data.retryable !== false;
        throw err;
      }

      if (data.session) {
        setActiveSession(data.session);
        setDraft(data.session.draftPayload ?? null);
      }
      if (data.messages) setMessages(data.messages);
      setPendingRetries(data.pendingRetries ?? []);
      if (data.submittedResult) {
        setLedgerRefresh((n) => n + 1);
      }
      await loadSessions();
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      const msg = err instanceof Error ? err.message : "对话处理出错，请稍等 1～2 分钟后重试。";
      setErrorMsg(msg);
      if ((err as Error & { retryable?: boolean })?.retryable !== false) {
        setFailedRetryText(content);
      }
    } finally {
      setSending(false);
    }
  };

  const handleRetryNow = async () => {
    if (!activeSession || retryingNow) return;
    setRetryingNow(true);
    try {
      const res = await fetch(`/api/sessions/${activeSession.id}/retry-now`, { method: "POST" });
      const data = (await res.json()) as {
        session?: OpsSessionSummary;
        messages?: OpsMessageRecord[];
        pendingRetries?: OpsRetryItem[];
        submittedResult?: unknown;
      };
      if (data.session) {
        setActiveSession(data.session);
        setDraft(data.session.draftPayload ?? null);
      }
      if (data.messages) setMessages(data.messages);
      setPendingRetries(data.pendingRetries ?? []);
      if (data.submittedResult) {
        setLedgerRefresh((n) => n + 1);
      }
      await loadSessions();
    } finally {
      setRetryingNow(false);
    }
  };

  const handleDraftChange = (nextDraft: DraftLaborPayload) => {
    setDraft(nextDraft);
    if (activeSession) {
      void fetch(`/api/sessions/${activeSession.id}/draft`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draft: nextDraft }),
      });
    }
  };

  const handleSubmitDraft = async () => {
    if (!activeSession || !draft || submitting) return;
    setSubmitting(true);
    setErrorMsg("");
    try {
      const res = await fetch(`/api/sessions/${activeSession.id}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draft }),
      });
      const data = (await res.json()) as {
        session?: OpsSessionSummary;
        messages?: OpsMessageRecord[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "提交失败");
      if (data.session) {
        setActiveSession(data.session);
        setDraft(data.session.draftPayload ?? null);
      }
      if (data.messages) setMessages(data.messages);
      setLedgerRefresh((n) => n + 1);
      await loadSessions();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "提交失败");
    } finally {
      setSubmitting(false);
    }
  };

  if (!authChecked) {
    return (
      <LoadingState
        variant="fullscreen"
        scene="auth"
        label="正在核对登录状态..."
        description="光明基地运营助手"
      />
    );
  }

  if (!user) {
    return (
      <FeishuLoginCard
        title="光明基地 · 用工登记与查询助手"
        description="请使用飞书账号登录后，通过自然语言登记今日用工、补录昨日记录或查询工天统计。"
        icon={<Sparkles className="h-6 w-6" />}
        onLogin={() => {
          window.location.href = buildFeishuLoginUrl(window.location.href);
        }}
      />
    );
  }

  if (pathname === "/report" || pathname === "/api/attendance/report/download") {
    return (
      <ReportDownloadPage
        defaultMonth={today.slice(0, 7)}
        onBackHome={() => navigateTo("/map")}
      />
    );
  }

  if (pathname === "/rest") {
    return (
      <RestQuickConfirmPage
        user={user}
        today={today}
        onBackHome={() => navigateTo("/map")}
      />
    );
  }

  if (pathname === "/map") {
    return (
      <StaffFootprintPage
        user={user}
        today={today}
        yesterday={yesterday}
        onBackHome={() => navigateTo("/")}
      />
    );
  }

  if (pathname === "/veg") {
    return <VegManagementPage today={today} onBackHome={() => navigateTo("/")} />;
  }

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <header className="flex shrink-0 items-center justify-between border-b border-border bg-card px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-foreground">光明基地 · 运营问答助手</div>
            <div className="text-[11px] text-muted-foreground">
              {user.role === "admin"
                ? "管理员权限（支持历史补录与修改）"
                : `带班同事（支持今天 ${today} 与昨天 ${yesterday} 登记/补录）`}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Badge variant="outline" className="hidden sm:inline-flex">
            {user.name}
          </Badge>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => navigateTo("/veg")}
            className="h-8 text-xs"
          >
            <Sprout className="mr-1.5 h-3.5 w-3.5 text-emerald-600" />
            蔬菜台账
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => navigateTo("/map")}
            className="h-8 text-xs"
          >
            <MapIcon className="mr-1.5 h-3.5 w-3.5 text-sky-600" />
            厂区足迹图
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={creatingSession}
            onClick={() => void createNewSession()}
            className="h-8 text-xs"
          >
            {creatingSession ? (
              <LoadingSpinner size="sm" className="mr-1.5" />
            ) : (
              <MessageSquarePlus className="mr-1.5 h-3.5 w-3.5" />
            )}
            {creatingSession ? "创建中..." : "新对话"}
          </Button>
          <ThemeToggle defaultTheme="light" />
        </div>
      </header>

      <div className="flex border-b border-border bg-card lg:hidden">
        <button
          type="button"
          onClick={() => setMobileTab("chat")}
          className={`flex-1 py-2 text-xs font-medium ${
            mobileTab === "chat"
              ? "border-b-2 border-primary text-primary"
              : "text-muted-foreground"
          }`}
        >
          智能登记与问答
        </button>
        <button
          type="button"
          onClick={() => setMobileTab("ledger")}
          className={`flex-1 py-2 text-xs font-medium ${
            mobileTab === "ledger"
              ? "border-b-2 border-primary text-primary"
              : "text-muted-foreground"
          }`}
        >
          用工台账明细
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* 左侧历史会话栏（桌面端） */}
        <aside className="hidden w-60 shrink-0 flex-col border-r border-border bg-card lg:flex">
          <div className="border-b border-border px-3 py-2 text-xs font-medium text-muted-foreground">
            近期记录与问答
          </div>
          <div className="flex-1 space-y-1 overflow-y-auto p-2">
            {sessions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => void openSession(s.id)}
                className={`w-full rounded-lg px-2.5 py-2 text-left text-xs transition ${
                  activeSession?.id === s.id
                    ? "bg-accent font-medium text-accent-foreground"
                    : "text-foreground hover:bg-muted"
                }`}
              >
                <div className="truncate">{s.title}</div>
                <div className="mt-0.5 flex items-center justify-between text-[10px] text-muted-foreground">
                  <span>{formatLocalShortDateTime(s.updatedAtUtc)}</span>
                  <span>
                    {s.status === "submitted"
                      ? "已入账"
                      : s.status === "ready"
                        ? "待确认"
                        : s.status === "query_only"
                          ? "查询"
                          : "沟通中"}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </aside>

        {/* 中间主对话区 */}
        <main
          className={`relative flex min-w-0 flex-1 flex-col ${
            mobileTab === "chat" ? "flex" : "hidden lg:flex"
          }`}
        >
          <LoadingOverlay
            visible={loadingSession}
            scene="db-read"
            label="正在读取历史对话..."
          />
          <LoadingOverlay
            visible={submitting}
            scene="db-write"
            label="正在记入用工台账..."
          />
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {messages.length === 0 && (
              <div className="mx-auto max-w-xl py-8 text-center">
                <h2 className="text-base font-semibold text-foreground">
                  直接用说话的方式登记或查询临时工
                </h2>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  可以说今天谁干了什么、补录昨天的遗漏记录，也可以直接问上周用了多少工天。
                </p>
                <div className="mt-5 grid grid-cols-1 gap-2 text-left sm:grid-cols-2">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void sendMessage(q)}
                      className="rounded-lg border border-border bg-card p-3 text-xs text-foreground transition hover:border-primary hover:bg-accent/50"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex gap-2.5 ${m.role === "user" ? "justify-end" : "justify-start"}`}
              >
                {m.role === "assistant" && (
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground">
                    <Bot className="h-4 w-4" />
                  </div>
                )}
                <div
                  className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm ${
                    m.role === "user"
                      ? "bg-primary text-primary-foreground"
                      : "border border-border bg-card text-card-foreground"
                  }`}
                >
                  {m.role === "user" ? (
                    <div className="whitespace-pre-wrap">{m.content}</div>
                  ) : (
                    <MarkdownView content={m.content} />
                  )}
                </div>
                {m.role === "user" && (
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
                    <User className="h-4 w-4" />
                  </div>
                )}
              </div>
            ))}

            {sending && (
              <LoadingState
                variant="card"
                scene="ai"
                label="正在整理与核对您的说明..."
                description="正在识别人员、区域、工时或查询统计数据，请稍候"
              />
            )}

            {draft && draft.entries.length > 0 && (
              <DraftCard
                draft={draft}
                today={today}
                yesterday={yesterday}
                submitting={submitting}
                submitted={activeSession?.status === "submitted"}
                onChange={handleDraftChange}
                onSubmit={() => void handleSubmitDraft()}
              />
            )}

            <div ref={chatEndRef} />
          </div>

          {pendingRetries.length > 0 && (
            <div className="mx-4 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-900 dark:text-emerald-200">
              <div className="min-w-0 flex-1 leading-relaxed">
                <span className="font-semibold">您刚才的话我已记下！</span>
                当前网络节点临时繁忙，系统将在 60 秒后自动重新发送（第 {pendingRetries[0].attemptCount}/
                {pendingRetries[0].maxAttempts} 次）。
                <span className="font-medium">
                  即使您现在关闭页面，后台也会反复帮您自动发送处理，不用再操心。
                </span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={retryingNow}
                onClick={() => void handleRetryNow()}
                className="h-7 shrink-0 border-emerald-600/40 bg-white px-3 text-xs text-emerald-800 hover:bg-emerald-50"
              >
                {retryingNow ? (
                  <LoadingSpinner size="sm" className="mr-1" />
                ) : (
                  <RefreshCw className="mr-1 h-3 w-3" />
                )}
                {retryingNow ? "重试中..." : "立即再试"}
              </Button>
            </div>
          )}

          {errorMsg && (
            <div className="mx-4 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-900 dark:text-amber-200">
              <div className="min-w-0 flex-1 leading-relaxed">{errorMsg}</div>
              {failedRetryText && (
                <Button
                  type="button"
                  size="sm"
                  disabled={sending}
                  onClick={() => void sendMessage(failedRetryText)}
                  className="h-7 shrink-0 bg-amber-600 px-3 text-xs text-white hover:bg-amber-700"
                >
                  <RefreshCw className="mr-1 h-3 w-3" />
                  重新发送
                </Button>
              )}
            </div>
          )}

          <div className="border-t border-border bg-card p-3">
            <div className="flex items-end gap-2">
              <textarea
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void sendMessage();
                  }
                }}
                placeholder="例如：今天黄翰斌在B2大棚焊接算1天，何翔宇下午搬沙石算半天，明天计划4人..."
                className="flex-1 resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
              />
              <Button
                type="button"
                disabled={sending || !input.trim()}
                onClick={() => void sendMessage()}
                className="h-10 shrink-0 px-4"
              >
                {sending ? (
                  <LoadingSpinner size="sm" className="mr-1.5 text-primary-foreground" />
                ) : (
                  <Send className="mr-1.5 h-4 w-4" />
                )}
                {sending ? "处理中" : "发送"}
              </Button>
            </div>
          </div>
        </main>

        {/* 右侧用工台账面板 */}
        <section
          className={`w-full shrink-0 border-l border-border bg-background lg:w-96 ${
            mobileTab === "ledger" ? "block" : "hidden lg:block"
          }`}
        >
          <LaborLedgerPanel
            today={today}
            yesterday={yesterday}
            userRole={user.role}
            refreshSignal={ledgerRefresh}
          />
        </section>
      </div>
    </div>
  );
}

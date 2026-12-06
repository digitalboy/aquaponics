import {
  Badge,
  Button,
  Card,
  LoadingOverlay,
  LoadingSpinner,
  LoadingState,
  MarkdownView,
} from "@aquaponics/ui";
import { Bot, LogIn, MessageSquarePlus, Send, Sparkles, User } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DraftCard } from "./components/DraftCard";
import { LaborLedgerPanel } from "./components/LaborLedgerPanel";
import type { AuthUser, DraftLaborPayload, OpsMessageRecord, OpsSessionSummary } from "./types";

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
  const [ledgerRefresh, setLedgerRefresh] = useState(0);
  const [mobileTab, setMobileTab] = useState<"chat" | "ledger">("chat");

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
      };
      setActiveSession(data.session);
      setMessages(data.messages ?? []);
      setDraft(data.session.draftPayload ?? null);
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

  const sendMessage = async (textOverride?: string) => {
    const content = (textOverride ?? input).trim();
    if (!content || sending) return;

    setErrorMsg("");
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

    const optimisticUserMsg: OpsMessageRecord = {
      id: `local_${Date.now()}`,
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
        submittedResult?: unknown;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "发送失败");

      if (data.session) {
        setActiveSession(data.session);
        setDraft(data.session.draftPayload ?? null);
      }
      if (data.messages) setMessages(data.messages);
      if (data.submittedResult) {
        setLedgerRefresh((n) => n + 1);
      }
      await loadSessions();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "对话处理出错，请稍后重试。");
    } finally {
      setSending(false);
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
    const loginHref = `https://auth.guoshu.dev/api/auth/login?redirect=${encodeURIComponent(window.location.href)}`;
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <Card className="w-full max-w-md p-6 text-center shadow-sm">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <Sparkles className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-semibold text-slate-900">光明基地 · 用工登记与查询助手</h1>
          <p className="mt-2 text-sm text-slate-600">
            请使用飞书账号登录后，通过自然语言登记今日用工、补录昨日记录或查询工天统计。
          </p>
          <a
            href={loginHref}
            className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-700"
          >
            <LogIn className="h-4 w-4" />
            前往飞书统一登录
          </a>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-slate-50">
      <header className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-slate-900">光明基地 · 运营问答助手</div>
            <div className="text-[11px] text-slate-500">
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
        </div>
      </header>

      <div className="flex border-b border-slate-200 bg-white lg:hidden">
        <button
          type="button"
          onClick={() => setMobileTab("chat")}
          className={`flex-1 py-2 text-xs font-medium ${
            mobileTab === "chat"
              ? "border-b-2 border-emerald-600 text-emerald-700"
              : "text-slate-500"
          }`}
        >
          智能登记与问答
        </button>
        <button
          type="button"
          onClick={() => setMobileTab("ledger")}
          className={`flex-1 py-2 text-xs font-medium ${
            mobileTab === "ledger"
              ? "border-b-2 border-emerald-600 text-emerald-700"
              : "text-slate-500"
          }`}
        >
          用工台账明细
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* 左侧历史会话栏（桌面端） */}
        <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
          <div className="border-b border-slate-100 px-3 py-2 text-xs font-medium text-slate-500">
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
                    ? "bg-emerald-50 font-medium text-emerald-800"
                    : "text-slate-700 hover:bg-slate-100"
                }`}
              >
                <div className="truncate">{s.title}</div>
                <div className="mt-0.5 flex items-center justify-between text-[10px] text-slate-400">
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
                <h2 className="text-base font-semibold text-slate-800">
                  直接用说话的方式登记或查询临时工
                </h2>
                <p className="mt-1.5 text-xs text-slate-500">
                  可以说今天谁干了什么、补录昨天的遗漏记录，也可以直接问上周用了多少工天。
                </p>
                <div className="mt-5 grid grid-cols-1 gap-2 text-left sm:grid-cols-2">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void sendMessage(q)}
                      className="rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/40"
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
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                    <Bot className="h-4 w-4" />
                  </div>
                )}
                <div
                  className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm ${
                    m.role === "user"
                      ? "bg-emerald-600 text-white"
                      : "border border-slate-200 bg-white text-slate-800"
                  }`}
                >
                  {m.role === "user" ? (
                    <div className="whitespace-pre-wrap">{m.content}</div>
                  ) : (
                    <MarkdownView content={m.content} />
                  )}
                </div>
                {m.role === "user" && (
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-700">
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

          {errorMsg && (
            <div className="mx-4 mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {errorMsg}
            </div>
          )}

          <div className="border-t border-slate-200 bg-white p-3">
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
                className="flex-1 resize-none rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none"
              />
              <Button
                type="button"
                disabled={sending || !input.trim()}
                onClick={() => void sendMessage()}
                className="h-10 shrink-0 bg-emerald-600 px-4 text-white hover:bg-emerald-700"
              >
                {sending ? (
                  <LoadingSpinner size="sm" className="mr-1.5 text-white" />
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
          className={`w-full shrink-0 border-l border-slate-200 bg-slate-50 lg:w-96 ${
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

import {
  LoadingOverlay,
  LoadingSpinner,
  LoadingState,
  MarkdownView,
  SkeletonBlock,
  ThemeToggle,
} from "@aquaponics/ui";
import {
  Bot,
  Check,
  CheckCircle2,
  Link2,
  LogOut,
  MessageSquarePlus,
  Send,
  ShieldAlert,
  Sparkles,
  User,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { LoginGate } from "./components/LoginGate";
import { SpecPanel } from "./components/SpecPanel";
import { useAuth } from "./lib/auth";
import type {
  AssetEventNotice,
  ProcurementMessageRecord,
  ProcurementSessionSummary,
} from "./types";

const DEMO_PROMPTS = [
  "买个水泵",
  "买个12V导轨电源放到主控制柜里",
  "买汇川easy",
  "买一批普通纸质不干胶标签贴大棚设备",
];

export default function App() {
  const auth = useAuth();
  const [sessions, setSessions] = useState<ProcurementSessionSummary[]>([]);
  const [activeSession, setActiveSession] = useState<ProcurementSessionSummary | null>(null);
  const [messages, setMessages] = useState<ProcurementMessageRecord[]>([]);
  const [quickReplies, setQuickReplies] = useState<string[]>([]);
  const [inputText, setInputText] = useState("");
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [loadingSessionDetail, setLoadingSessionDetail] = useState(false);
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [isOwner, setIsOwner] = useState(true);
  const [copiedLink, setCopiedLink] = useState(false);
  const [assetEvents, setAssetEvents] = useState<AssetEventNotice[]>([]);
  const [errorMsg, setErrorMsg] = useState("");
  const [telemetryInfo, setTelemetryInfo] = useState("");
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const syncUrlSessionId = useCallback((sessionId: string | null) => {
    const url = new URL(window.location.href);
    if (sessionId) {
      url.searchParams.set("session", sessionId);
    } else {
      url.searchParams.delete("session");
    }
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  const authFetch = useCallback(
    async (path: string, init?: RequestInit) => {
      const res = await fetch(path, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${auth.token}`,
          ...(init?.headers ?? {}),
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data as { error?: string }).error || `请求失败 (${res.status})`);
      }
      return data;
    },
    [auth.token],
  );

  const loadSessions = useCallback(async () => {
    if (!auth.isAuthenticated) return;
    setLoadingSessions(true);
    try {
      const data = (await authFetch("/api/sessions")) as {
        sessions: ProcurementSessionSummary[];
      };
      setSessions(data.sessions ?? []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingSessions(false);
    }
  }, [auth.isAuthenticated, authFetch]);

  const selectSession = useCallback(
    async (sessionId: string) => {
      setErrorMsg("");
      setQuickReplies([]);
      setLoadingSessionDetail(true);
      try {
        const data = (await authFetch(`/api/sessions/${sessionId}`)) as {
          session: ProcurementSessionSummary;
          messages: ProcurementMessageRecord[];
          isOwner?: boolean;
        };
        setActiveSession(data.session);
        setMessages(data.messages ?? []);
        setIsOwner(data.isOwner !== false);
        syncUrlSessionId(data.session.id);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingSessionDetail(false);
      }
    },
    [authFetch, syncUrlSessionId],
  );

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  // 登录后若 URL 带有 ?session=<id>，自动打开对应会话便于同事查看分享链接
  useEffect(() => {
    if (!auth.isAuthenticated) return;
    const urlSessionId = new URLSearchParams(window.location.search).get("session");
    if (urlSessionId && activeSession?.id !== urlSessionId) {
      void selectSession(urlSessionId);
    }
    // 仅在登录态就绪时触发一次初始 URL 会话恢复
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.isAuthenticated]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const handleNewSession = () => {
    setActiveSession(null);
    setMessages([]);
    setQuickReplies([]);
    setIsOwner(true);
    setErrorMsg("");
    setTelemetryInfo("");
    syncUrlSessionId(null);
  };

  const handleCopyShareLink = async () => {
    if (!activeSession) return;
    const shareUrl = `${window.location.origin}/?session=${encodeURIComponent(activeSession.id)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setErrorMsg(`请手动复制链接：${shareUrl}`);
    }
  };

  const sendMessage = async (text: string) => {
    const content = text.trim();
    if (!content || sending) return;
    setSending(true);
    setErrorMsg("");
    setInputText("");
    setQuickReplies([]);

    // 乐观展示用户消息
    const optimisticMsg: ProcurementMessageRecord = {
      id: `temp-${Date.now()}`,
      sessionId: activeSession?.id ?? "pending",
      role: "user",
      content,
      decisionSnapshot: null,
      interactionId: null,
      createdAtUtc: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticMsg]);

    try {
      const endpoint = activeSession
        ? `/api/sessions/${activeSession.id}/messages`
        : "/api/sessions";
      const payload = activeSession ? { content } : { initialMessage: content };
      const data = (await authFetch(endpoint, {
        method: "POST",
        body: JSON.stringify(payload),
      })) as {
        session: ProcurementSessionSummary;
        messages: ProcurementMessageRecord[];
        quickReplies?: string[];
        telemetry?: {
          decisionEngine: string;
          decisionModel: string;
          interactionEngine: string;
          interactionModel: string;
        };
      };

      setActiveSession(data.session);
      setMessages(data.messages ?? []);
      setQuickReplies(data.quickReplies ?? []);
      setAssetEvents((data as { assetEvents?: AssetEventNotice[] }).assetEvents ?? []);
      setIsOwner(true);
      syncUrlSessionId(data.session.id);
      if (data.telemetry) {
        setTelemetryInfo(
          `判别: ${data.telemetry.decisionModel} (${data.telemetry.decisionEngine}) · 澄清: ${data.telemetry.interactionModel} (${data.telemetry.interactionEngine})`,
        );
      }
      await loadSessions();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setMessages((prev) => prev.filter((m) => m.id !== optimisticMsg.id));
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(inputText);
  };

  const handleConfirm = async (overrideConflict: boolean, overrideReason: string) => {
    if (!activeSession || confirming) return;
    setConfirming(true);
    setErrorMsg("");
    try {
      const data = (await authFetch(`/api/sessions/${activeSession.id}/confirm`, {
        method: "POST",
        body: JSON.stringify({ overrideConflict, overrideReason }),
      })) as { session: ProcurementSessionSummary };
      setActiveSession(data.session);
      await loadSessions();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setConfirming(false);
    }
  };

  if (auth.checking) {
    return (
      <LoadingState
        scene="auth"
        variant="fullscreen"
        label="正在验证飞书登录状态..."
        description="请稍候，马上进入采购需求助手"
      />
    );
  }

  if (!auth.isAuthenticated) {
    return <LoginGate auth={auth} />;
  }

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      {/* 顶部栏 */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-border bg-card px-5">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold text-foreground">采购需求助手</h1>
              <span className="rounded bg-accent px-1.5 py-0.5 text-[11px] text-accent-foreground">
                买前先核对 · 避免买错料
              </span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          {activeSession && (
            <button
              type="button"
              onClick={() => void handleCopyShareLink()}
              className="flex items-center gap-1.5 rounded-lg border border-primary/30 bg-accent px-2.5 py-1.5 font-medium text-accent-foreground transition hover:bg-accent/80"
            >
              {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
              {copiedLink ? "已复制会话链接" : "复制分享链接"}
            </button>
          )}
          <span>当前用户：{auth.userName}</span>
          <button
            type="button"
            onClick={auth.logout}
            className="flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          >
            <LogOut className="h-3.5 w-3.5" />
            退出
          </button>
          <ThemeToggle defaultTheme="light" />
        </div>
      </header>

      {/* 主体三栏 */}
      <div className="flex min-h-0 flex-1">
        {/* 左栏：历史会话 */}
        <aside className="hidden w-64 shrink-0 flex-col border-r border-border bg-card md:flex">
          <div className="p-3">
            <button
              type="button"
              onClick={handleNewSession}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              <MessageSquarePlus className="h-4 w-4" />
              发起新采购澄清
            </button>
          </div>
          <div className="flex-1 space-y-1 overflow-y-auto px-2 pb-3">
            {loadingSessions && sessions.length === 0 ? (
              <div className="space-y-2 p-2">
                <LoadingState scene="db-read" label="读取历史会话..." />
                <SkeletonBlock lines={4} />
              </div>
            ) : (
              loadingSessions && (
                <div className="px-2 py-1">
                  <LoadingState scene="db-read" size="sm" label="正在同步会话列表..." />
                </div>
              )
            )}
            {sessions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => void selectSession(s.id)}
                className={`w-full rounded-xl px-3 py-2.5 text-left transition ${
                  activeSession?.id === s.id
                    ? "bg-accent text-accent-foreground"
                    : "text-foreground hover:bg-muted"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-xs font-medium">{s.title}</span>
                  {s.status === "confirmed_for_inquiry" && (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary" />
                  )}
                  {s.status === "conflict_warning" && (
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-destructive" />
                  )}
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>清晰度 {s.latestDecision?.clarityScore?.toFixed(1) ?? "-"}/5</span>
                  <span>{new Date(s.updatedAtUtc).toLocaleDateString("zh-CN")}</span>
                </div>
              </button>
            ))}
          </div>
        </aside>

        {/* 中栏：多轮澄清对话 */}
        <main className="relative flex min-w-0 flex-1 flex-col bg-background">
          <LoadingOverlay
            visible={loadingSessionDetail}
            scene="db-read"
            label="正在打开历史记录..."
            description="请稍候，正在加载之前的对话与规格单"
          />
          <div className="flex-1 overflow-y-auto p-5">
            {messages.length === 0 ? (
              <div className="mx-auto mt-10 max-w-xl text-center">
                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
                  <Bot className="h-6 w-6" />
                </div>
                <h2 className="text-base font-semibold text-foreground">
                  告诉我你想买什么，我先帮你核对好规格再找货
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  直接用大白话说出需求就行（例如买什么、用在哪里、要几个）。如果有电压不对、尺寸没量准或和大棚环境冲突的情况，我会提前提醒你，确认无误后再去比价。
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-2">
                  {DEMO_PROMPTS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => void sendMessage(p)}
                      className="rounded-full border border-border bg-card px-3 py-1.5 text-xs text-foreground shadow-xs transition hover:border-primary hover:text-primary"
                    >
                      试一试：“{p}”
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-2xl space-y-4">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex gap-3 ${m.role === "user" ? "justify-end" : "justify-start"}`}
                  >
                    {m.role === "assistant" && (
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                        <Bot className="h-4 w-4" />
                      </div>
                    )}
                    <div
                      className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                        m.role === "user"
                          ? "whitespace-pre-wrap bg-primary text-primary-foreground"
                          : "border border-border bg-card text-card-foreground shadow-xs"
                      }`}
                    >
                      {m.role === "user" ? m.content : <MarkdownView content={m.content} />}
                    </div>
                    {m.role === "user" && (
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
                        <User className="h-4 w-4" />
                      </div>
                    )}
                  </div>
                ))}
                {sending && (
                  <div className="flex items-start gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
                      <Bot className="h-4 w-4" />
                    </div>
                    <LoadingState
                      scene="ai"
                      variant="card"
                      label="正在核对基地规范并整理规格..."
                      description="请稍候，正在检查型号、供电与现场要求是否匹配"
                    />
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

          {assetEvents.length > 0 && (
            <div className="mx-5 mb-2 space-y-1">
              {assetEvents.map((ev, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-primary/30 bg-accent px-3.5 py-2 text-xs text-accent-foreground"
                >
                  {ev.type === "created"
                    ? `已顺手把「${ev.name}」（数量：${ev.quantity}）记入待补充资产清单，品牌和价格等以后有空再补即可。`
                    : `已更新资产清单中「${ev.name}」的数量为 ${ev.quantity}。`}
                </div>
              ))}
            </div>
          )}

          {errorMsg && (
            <div className="mx-5 mb-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2 text-xs text-destructive">
              {errorMsg}
            </div>
          )}

          {/* 快捷回复 + 输入框 */}
          <div className="border-t border-border bg-card p-4">
            <div className="mx-auto max-w-2xl">
              {quickReplies.length > 0 &&
                isOwner &&
                activeSession?.status !== "confirmed_for_inquiry" && (
                <div className="mb-2.5 flex flex-wrap gap-1.5">
                  {quickReplies.map((qr, i) => (
                    <button
                      key={i}
                      type="button"
                      disabled={sending}
                      onClick={() => void sendMessage(qr)}
                      className="rounded-full border border-primary/30 bg-accent px-3 py-1 text-xs text-accent-foreground transition hover:bg-accent/80 disabled:opacity-50"
                    >
                      + {qr}
                    </button>
                  ))}
                </div>
              )}
              {!isOwner && activeSession ? (
                <div className="rounded-xl border border-border bg-muted px-4 py-2.5 text-center text-xs text-muted-foreground">
                  当前正在查看同事「{activeSession.requesterName}」分享的采购澄清记录（只读参考）；如需修改请点击左侧“发起新采购澄清”。
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="flex gap-2">
                  <input
                    type="text"
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    disabled={sending || activeSession?.status === "confirmed_for_inquiry"}
                    placeholder={
                      activeSession?.status === "confirmed_for_inquiry"
                        ? "本会话已确认入队，请点击左侧发起新采购澄清"
                        : "输入你想采购的物料或回答顾问的追问（如：24V DC，需要专票，买 2 台）"
                    }
                    className="flex-1 rounded-xl border border-input bg-background px-4 py-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-ring/20 disabled:opacity-50"
                  />
                  <button
                    type="submit"
                    disabled={
                      sending ||
                      !inputText.trim() ||
                      activeSession?.status === "confirmed_for_inquiry"
                    }
                    className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                  >
                    {sending ? (
                      <LoadingSpinner size="sm" className="text-primary-foreground" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    {sending ? "分析中" : "发送"}
                  </button>
                </form>
              )}
            </div>
          </div>
        </main>

        {/* 右栏：实时结构化《采购规格书》与判别仪表盘 */}
        <aside className="hidden w-96 shrink-0 border-l border-border bg-card lg:block">
          <SpecPanel
            session={activeSession}
            loading={loadingSessionDetail}
            readOnly={!isOwner}
            confirming={confirming}
            onConfirm={handleConfirm}
          />
        </aside>
      </div>
    </div>
  );
}

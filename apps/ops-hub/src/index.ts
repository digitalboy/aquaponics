import { type ConversationMessage, classifyAiError } from "@aquaponics/ai";
import {
  evaluateOpsIntent,
  handleLaborClarificationTurn,
  handleLaborQueryTurn,
} from "./ai";
import { authenticateRequest } from "./auth";
import {
  BusinessError,
  listActiveWorkers,
  queryDailyPlans,
  queryLaborLogs,
  queryLaborSummary,
  softDeleteLaborLog,
  submitLaborDraft,
  updateLaborLog,
} from "./labor-service";
import {
  type AuthUser,
  type DraftLaborPayload,
  type DurationMode,
  type Env,
  type OpsMessageRecord,
  type OpsSessionSummary,
  addDaysToDateStr,
  getBeijingDateStr,
  jsonResponse,
  nowIsoUtc,
} from "./types";

function parseJsonSafe<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function mapSessionRow(row: Record<string, unknown>): OpsSessionSummary {
  return {
    id: String(row.id),
    siteCode: String(row.site_code),
    domain: (String(row.domain) || "labor") as OpsSessionSummary["domain"],
    operatorOpenId: String(row.operator_open_id),
    operatorName: String(row.operator_name),
    title: String(row.title),
    status: (String(row.status) || "clarifying") as OpsSessionSummary["status"],
    lastInteractionId: row.last_interaction_id ? String(row.last_interaction_id) : null,
    draftPayload: parseJsonSafe<DraftLaborPayload>(row.draft_payload_json as string | null),
    createdAtUtc: String(row.created_at_utc),
    updatedAtUtc: String(row.updated_at_utc),
  };
}

function mapMessageRow(row: Record<string, unknown>): OpsMessageRecord {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    role: String(row.role) === "assistant" ? "assistant" : "user",
    content: String(row.content),
    draftSnapshot: parseJsonSafe<DraftLaborPayload>(row.draft_snapshot_json as string | null),
    interactionId: row.interaction_id ? String(row.interaction_id) : null,
    createdAtUtc: String(row.created_at_utc),
  };
}

async function loadSession(
  env: Env,
  sessionId: string,
  user: AuthUser,
): Promise<OpsSessionSummary | null> {
  const row = await env.CORE_DB.prepare(`SELECT * FROM ops_sessions WHERE id = ? LIMIT 1`)
    .bind(sessionId)
    .first<Record<string, unknown>>();
  if (!row) return null;
  const session = mapSessionRow(row);
  if (session.operatorOpenId !== user.openId && user.role !== "admin") {
    return null;
  }
  return session;
}

async function loadSessionMessages(env: Env, sessionId: string): Promise<OpsMessageRecord[]> {
  const res = await env.CORE_DB.prepare(
    `SELECT * FROM ops_messages WHERE session_id = ? ORDER BY created_at_utc ASC`,
  )
    .bind(sessionId)
    .all<Record<string, unknown>>();
  return (res.results ?? []).map(mapMessageRow);
}

async function appendMessage(
  env: Env,
  params: {
    sessionId: string;
    role: "user" | "assistant";
    content: string;
    draftSnapshot?: DraftLaborPayload | null;
    interactionId?: string | null;
  },
): Promise<OpsMessageRecord> {
  const id = `om_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const now = nowIsoUtc();
  await env.CORE_DB.prepare(
    `INSERT INTO ops_messages (id, session_id, role, content, draft_snapshot_json, interaction_id, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      params.sessionId,
      params.role,
      params.content,
      params.draftSnapshot ? JSON.stringify(params.draftSnapshot) : null,
      params.interactionId ?? null,
      now,
    )
    .run();

  return {
    id,
    sessionId: params.sessionId,
    role: params.role,
    content: params.content,
    draftSnapshot: params.draftSnapshot ?? null,
    interactionId: params.interactionId ?? null,
    createdAtUtc: now,
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (path === "/api/health" && method === "GET") {
      return jsonResponse({ ok: true, service: "ops-hub", nowUtc: nowIsoUtc() });
    }

    if (path.startsWith("/api/")) {
      const user = await authenticateRequest(request);
      if (!user) {
        return jsonResponse(
          { error: "请先登录后再使用基地运营工作台。", loginUrl: "https://auth.guoshu.dev" },
          401,
        );
      }

      try {
        if (path === "/api/me" && method === "GET") {
          return jsonResponse({
            user,
            today: getBeijingDateStr(0),
            yesterday: getBeijingDateStr(-1),
            siteCode: env.DEFAULT_SITE_CODE || "GM01",
          });
        }

        if (path === "/api/workers" && method === "GET") {
          const workers = await listActiveWorkers(env);
          return jsonResponse({ workers });
        }

        if (path === "/api/labor/logs" && method === "GET") {
          const today = getBeijingDateStr(0);
          const startDate = url.searchParams.get("startDate") || getBeijingDateStr(-1);
          const endDate = url.searchParams.get("endDate") || today;
          const workerName = url.searchParams.get("workerName") || undefined;
          const zone = url.searchParams.get("zone") || undefined;

          const [logs, summary, plans] = await Promise.all([
            queryLaborLogs(env, { startDate, endDate, workerName, zone, limit: 150 }),
            queryLaborSummary(env, { startDate, endDate, workerName, zone }),
            queryDailyPlans(env, addDaysToDateStr(today, 1)),
          ]);
          return jsonResponse({ logs, summary, plans, today, yesterday: getBeijingDateStr(-1) });
        }

        const logMatch = path.match(/^\/api\/labor\/logs\/([^/]+)$/);
        if (logMatch && method === "PATCH") {
          const body = (await request.json()) as {
            workDate?: string;
            workerName?: string;
            zone?: string;
            taskDesc?: string;
            durationMode?: DurationMode;
            hours?: number;
            reason?: string;
          };
          const updated = await updateLaborLog(env, user, logMatch[1], body);
          return jsonResponse({ log: updated });
        }

        if (logMatch && method === "DELETE") {
          const body = (await request.json().catch(() => ({}))) as {
            confirmWorkerName?: string;
            reason?: string;
          };
          await softDeleteLaborLog(
            env,
            user,
            logMatch[1],
            body.confirmWorkerName ?? "",
            body.reason || "前台列表删除",
          );
          return jsonResponse({ ok: true });
        }

        if (path === "/api/sessions" && method === "GET") {
          const rows = await env.CORE_DB.prepare(
            `SELECT * FROM ops_sessions WHERE operator_open_id = ? ORDER BY updated_at_utc DESC LIMIT 40`,
          )
            .bind(user.openId)
            .all<Record<string, unknown>>();
          return jsonResponse({ sessions: (rows.results ?? []).map(mapSessionRow) });
        }

        if (path === "/api/sessions" && method === "POST") {
          const body = (await request.json().catch(() => ({}))) as { title?: string };
          const id = `os_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
          const now = nowIsoUtc();
          const siteCode = env.DEFAULT_SITE_CODE || "GM01";
          const title = body.title?.trim() || `${getBeijingDateStr(0)} 用工登记与查询`;

          await env.CORE_DB.prepare(
            `INSERT INTO ops_sessions
              (id, site_code, domain, operator_open_id, operator_name, title, status, created_at_utc, updated_at_utc)
             VALUES (?, ?, 'labor', ?, ?, ?, 'clarifying', ?, ?)`,
          )
            .bind(id, siteCode, user.openId, user.name, title, now, now)
            .run();

          const session = await loadSession(env, id, user);
          return jsonResponse({ session, messages: [] }, 201);
        }

        const sessionMatch = path.match(/^\/api\/sessions\/([^/]+)$/);
        if (sessionMatch && method === "GET") {
          const session = await loadSession(env, sessionMatch[1], user);
          if (!session) return jsonResponse({ error: "未找到该会话。" }, 404);
          const messages = await loadSessionMessages(env, session.id);
          return jsonResponse({ session, messages });
        }

        const draftMatch = path.match(/^\/api\/sessions\/([^/]+)\/draft$/);
        if (draftMatch && method === "PATCH") {
          const session = await loadSession(env, draftMatch[1], user);
          if (!session) return jsonResponse({ error: "未找到该会话。" }, 404);
          const body = (await request.json()) as { draft: DraftLaborPayload };
          const now = nowIsoUtc();
          const nextStatus =
            body.draft.entries.length > 0 && body.draft.missingItems.length === 0
              ? "ready"
              : "clarifying";
          await env.CORE_DB.prepare(
            `UPDATE ops_sessions SET draft_payload_json = ?, status = ?, updated_at_utc = ? WHERE id = ?`,
          )
            .bind(JSON.stringify(body.draft), nextStatus, now, session.id)
            .run();
          const updated = await loadSession(env, session.id, user);
          return jsonResponse({ session: updated });
        }

        const submitMatch = path.match(/^\/api\/sessions\/([^/]+)\/submit$/);
        if (submitMatch && method === "POST") {
          const session = await loadSession(env, submitMatch[1], user);
          if (!session) return jsonResponse({ error: "未找到该会话。" }, 404);
          const body = (await request.json().catch(() => ({}))) as { draft?: DraftLaborPayload };
          const draft = body.draft ?? session.draftPayload;
          if (!draft) {
            return jsonResponse({ error: "当前没有可提交的用工草稿。" }, 400);
          }

          const submittedResult = await submitLaborDraft(env, user, draft, "前端确认按钮提交");
          const now = nowIsoUtc();
          await env.CORE_DB.prepare(
            `UPDATE ops_sessions SET draft_payload_json = ?, status = 'submitted', updated_at_utc = ? WHERE id = ?`,
          )
            .bind(JSON.stringify(draft), now, session.id)
            .run();

          const summaryText = [
            `已成功登记 ${draft.workDate} 的 ${submittedResult.savedLogs.length} 条用工明细！`,
            submittedResult.newlyCreatedWorkers.length > 0
              ? `新加入花名册：${submittedResult.newlyCreatedWorkers.join("、")}。`
              : "",
            submittedResult.savedPlan
              ? `明日（${submittedResult.savedPlan.planDate}）计划人数已记录为 ${submittedResult.savedPlan.plannedHeadcount} 人。`
              : "",
          ]
            .filter(Boolean)
            .join("\n");

          await appendMessage(env, {
            sessionId: session.id,
            role: "assistant",
            content: summaryText,
            draftSnapshot: draft,
          });

          const [updatedSession, messages] = await Promise.all([
            loadSession(env, session.id, user),
            loadSessionMessages(env, session.id),
          ]);
          return jsonResponse({ session: updatedSession, messages, submittedResult });
        }

        const msgMatch = path.match(/^\/api\/sessions\/([^/]+)\/messages$/);
        if (msgMatch && method === "POST") {
          const session = await loadSession(env, msgMatch[1], user);
          if (!session) return jsonResponse({ error: "未找到该会话。" }, 404);

          const body = (await request.json()) as { content?: string };
          const content = body.content?.trim();
          if (!content) {
            return jsonResponse({ error: "请输入内容后再发送。" }, 400);
          }

          const prevMessages = await loadSessionMessages(env, session.id);
          const fallbackHistory: ConversationMessage[] = [
            ...prevMessages.slice(-9).map((m) => ({
              role: m.role,
              content: m.content,
            })),
            { role: "user", content },
          ];
          const transcriptText = [
            ...prevMessages
              .slice(-7)
              .map((m) => `${m.role === "user" ? "同事" : "助手"}：${m.content}`),
            `同事：${content}`,
          ].join("\n");

          const decision = await evaluateOpsIntent(env, user, {
            sessionId: session.id,
            latestUserMessage: content,
            transcriptText,
            currentDraft: session.draftPayload,
          });

          let assistantReply = "";
          let nextDraft: DraftLaborPayload | null = session.draftPayload;
          let nextStatus: OpsSessionSummary["status"] = session.status;
          let nextInteractionId = session.lastInteractionId;
          let submittedResult: Awaited<ReturnType<typeof submitLaborDraft>> | null = null;

          if (
            (decision.intent === "confirm_submit" || decision.userConfirmedSubmit) &&
            session.draftPayload &&
            session.draftPayload.entries.length > 0 &&
            session.draftPayload.missingItems.length === 0
          ) {
            submittedResult = await submitLaborDraft(
              env,
              user,
              session.draftPayload,
              "对话确认由AI代提交",
            );
            nextStatus = "submitted";
            assistantReply = [
              `好的，已为您把 ${session.draftPayload.workDate} 的 ${submittedResult.savedLogs.length} 条用工记录记入台账！`,
              submittedResult.newlyCreatedWorkers.length > 0
                ? `同时已将新临时工加入花名册：${submittedResult.newlyCreatedWorkers.join("、")}。`
                : "",
              submittedResult.savedPlan
                ? `明日（${submittedResult.savedPlan.planDate}）计划人数已记录为 ${submittedResult.savedPlan.plannedHeadcount} 人。`
                : "",
            ]
              .filter(Boolean)
              .join("\n");
          } else if (decision.intent === "query_labor") {
            const qRes = await handleLaborQueryTurn(env, user, {
              sessionId: session.id,
              latestUserMessage: content,
              previousInteractionId: session.lastInteractionId,
              fallbackHistory,
            });
            assistantReply = qRes.reply;
            nextInteractionId = qRes.interactionId ?? nextInteractionId;
            if (session.status !== "submitted") {
              nextStatus = "query_only";
            }
          } else {
            const today = getBeijingDateStr(0);
            const yesterday = getBeijingDateStr(-1);
            const [workers, recentLogs] = await Promise.all([
              listActiveWorkers(env),
              queryLaborLogs(env, { startDate: yesterday, endDate: today, limit: 30 }),
            ]);

            const cRes = await handleLaborClarificationTurn(env, user, {
              sessionId: session.id,
              latestUserMessage: content,
              previousInteractionId: session.lastInteractionId,
              fallbackHistory,
              currentDraft: session.status === "submitted" ? null : session.draftPayload,
              workers,
              recentLogs,
            });
            assistantReply = cRes.reply;
            nextDraft = cRes.draft;
            nextStatus = cRes.draftStatus;
            nextInteractionId = cRes.interactionId ?? nextInteractionId;
          }

          await appendMessage(env, {
            sessionId: session.id,
            role: "user",
            content,
          });

          await appendMessage(env, {
            sessionId: session.id,
            role: "assistant",
            content: assistantReply,
            draftSnapshot: nextDraft,
            interactionId: nextInteractionId,
          });

          const nextTitle =
            session.title.includes("用工登记与查询") && content.length >= 2
              ? content.slice(0, 22)
              : session.title;

          await env.CORE_DB.prepare(
            `UPDATE ops_sessions
             SET title = ?, status = ?, last_interaction_id = ?, draft_payload_json = ?, updated_at_utc = ?
             WHERE id = ?`,
          )
            .bind(
              nextTitle,
              nextStatus,
              nextInteractionId,
              nextDraft ? JSON.stringify(nextDraft) : null,
              nowIsoUtc(),
              session.id,
            )
            .run();

          const [updatedSession, messages] = await Promise.all([
            loadSession(env, session.id, user),
            loadSessionMessages(env, session.id),
          ]);
          return jsonResponse({ session: updatedSession, messages, submittedResult });
        }

        return jsonResponse({ error: "接口不存在。" }, 404);
      } catch (err) {
        if (err instanceof BusinessError) {
          return jsonResponse({ error: err.message, retryable: false }, err.status);
        }
        const classified = classifyAiError(err);
        return jsonResponse(
          { error: classified.userMessage, retryable: classified.retryable },
          503,
        );
      }
    }

    return env.ASSETS.fetch(request);
  },
};

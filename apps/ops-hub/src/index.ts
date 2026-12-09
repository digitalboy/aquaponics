import { type ConversationMessage, classifyAiError } from "@aquaponics/ai";
import {
  evaluateOpsIntent,
  handleLaborClarificationTurn,
  handleLaborQueryTurn,
} from "./ai";
import { authenticateRequest } from "./auth";
import {
  createAttendanceLeave,
  deleteAttendanceLeave,
  queryAttendanceQuickStatus,
  queryDailyFootprints,
  queryEmployeeMonthlyCalendar,
  upsertAttendanceMakeup,
} from "./footprint-service";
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
  batchCreateVegContainers,
  createVegBatch,
  createVegEvent,
  createVegProcurement,
  enrichVegBatch,
  listHydroRaceways,
  listVegBatches,
  listVegContainers,
  listVegEvents,
  listVegProcurements,
  softDeleteVegRecord,
} from "./veg-service";
import {
  listVegVisionReports,
  maybeRunScheduledVegVisionDigest,
  runVegVisionDigest,
} from "./veg-vision-service";
import {
  type AuthUser,
  type DraftLaborPayload,
  type DurationMode,
  type Env,
  type OpsMessageRecord,
  type OpsRetryItem,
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

async function loadPendingRetries(env: Env, sessionId: string): Promise<OpsRetryItem[]> {
  const res = await env.CORE_DB.prepare(
    `SELECT * FROM ops_retry_queue
     WHERE session_id = ? AND status IN ('pending', 'processing')
     ORDER BY created_at_utc ASC`,
  )
    .bind(sessionId)
    .all<Record<string, unknown>>();
  return (res.results ?? []).map((r) => ({
    id: String(r.id),
    sessionId: String(r.session_id),
    content: String(r.content),
    status: String(r.status) as OpsRetryItem["status"],
    attemptCount: Number(r.attempt_count ?? 1),
    maxAttempts: Number(r.max_attempts ?? 5),
    nextRetryAtUtc: String(r.next_retry_at_utc),
    lastError: r.last_error ? String(r.last_error) : null,
  }));
}

async function processSessionTurn(
  env: Env,
  user: AuthUser,
  session: OpsSessionSummary,
  content: string,
  options?: { skipAppendUserMessage?: boolean },
): Promise<{
  session: OpsSessionSummary | null;
  messages: OpsMessageRecord[];
  submittedResult: Awaited<ReturnType<typeof submitLaborDraft>> | null;
}> {
  const prevMessages = await loadSessionMessages(env, session.id);
  const fallbackHistory: ConversationMessage[] = [
    ...prevMessages.slice(-9).map((m) => ({
      role: m.role,
      content: m.content,
    })),
    ...(options?.skipAppendUserMessage ? [] : [{ role: "user" as const, content }]),
  ];
  const transcriptText = [
    ...prevMessages
      .slice(-7)
      .map((m) => `${m.role === "user" ? "同事" : "助手"}：${m.content}`),
    ...(options?.skipAppendUserMessage ? [] : [`同事：${content}`]),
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

  if (!options?.skipAppendUserMessage) {
    await appendMessage(env, {
      sessionId: session.id,
      role: "user",
      content,
    });
  }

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
  return { session: updatedSession, messages, submittedResult };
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

        if (path === "/api/footprints" && method === "GET") {
          const date = url.searchParams.get("date") || getBeijingDateStr(0);
          const result = await queryDailyFootprints(env, date);
          return jsonResponse(result);
        }

        if (path === "/api/footprints/calendar" && method === "GET") {
          const personId = (url.searchParams.get("personId") || "").trim();
          const month = (url.searchParams.get("month") || getBeijingDateStr(0).slice(0, 7)).trim();
          if (!personId) {
            return jsonResponse({ error: "缺少员工标识 personId" }, 400);
          }
          const result = await queryEmployeeMonthlyCalendar(env, personId, month, getBeijingDateStr(0));
          return jsonResponse(result);
        }

        if (path === "/api/attendance/report/download" && method === "GET") {
          const month = (url.searchParams.get("month") || getBeijingDateStr(0).slice(0, 7)).trim();
          if (!/^\d{4}-\d{2}$/.test(month)) {
            return jsonResponse({ error: "月份格式无效，请使用 YYYY-MM" }, 400);
          }
          if (!env.VIDEO_R2) {
            return jsonResponse({ error: "报表存储暂未就绪" }, 503);
          }
          const key = `attendance-reports/${month}/attendance_report_${month}.csv`;
          const forceRefresh = url.searchParams.get("refresh") === "1";
          let obj = forceRefresh ? null : await env.VIDEO_R2.get(key);
          if (!obj) {
            const genRes = await fetch(
              `https://video-gw.guoshu.dev/api/internal/attendance/report/generate?month=${encodeURIComponent(month)}`,
              { method: "POST", signal: AbortSignal.timeout(10000) },
            );
            if (!genRes.ok) {
              return jsonResponse({ error: "生成月度报表失败，请稍后重试" }, 502);
            }
            obj = await env.VIDEO_R2.get(key);
          }
          if (!obj) {
            return jsonResponse({ error: "未找到该月考勤报表" }, 404);
          }
          const headers = new Headers();
          headers.set("Content-Type", "text/csv; charset=utf-8");
          headers.set(
            "Content-Disposition",
            `attachment; filename*=UTF-8''${encodeURIComponent(`光明基地考勤月报_${month}.csv`)}`,
          );
          headers.set("Cache-Control", "private, no-store");
          return new Response(obj.body, { status: 200, headers });
        }

        if (path === "/api/attendance/quick-status" && method === "GET") {
          const personId = (url.searchParams.get("personId") || user.openId).trim();
          const date = (url.searchParams.get("date") || getBeijingDateStr(0)).trim();
          const result = await queryAttendanceQuickStatus(env, personId, date);
          return jsonResponse(result);
        }

        if (path === "/api/attendance/leave" && method === "POST") {
          const body = (await request.json().catch(() => null)) as {
            personId?: string;
            date?: string;
            period?: "full_day" | "am" | "pm" | "hours";
            hours?: number;
            hourlySlot?: "am_late" | "am_early" | "pm_late" | "pm_early";
            leaveType?: "auto" | "other" | "comp_off" | "personal" | "sick";
            reason?: string;
          } | null;
          if (!body?.personId || !body?.date || !body?.period) {
            return jsonResponse({ error: "请先选择人员、日期和时段" }, 400);
          }
          try {
            const result = await createAttendanceLeave(env, user, {
              personId: body.personId,
              date: body.date,
              period: body.period,
              hours: body.hours,
              hourlySlot: body.hourlySlot,
              leaveType: body.leaveType ?? "auto",
              reason: body.reason,
            });
            return jsonResponse({ ok: true, ...result }, 201);
          } catch (err) {
            return jsonResponse({ error: err instanceof Error ? err.message : "提交失败" }, 400);
          }
        }

        if (path.startsWith("/api/attendance/leave/") && method === "DELETE") {
          const leaveId = decodeURIComponent(path.slice("/api/attendance/leave/".length)).trim();
          if (!leaveId) {
            return jsonResponse({ error: "缺少记录编号" }, 400);
          }
          try {
            await deleteAttendanceLeave(env, user, leaveId);
            return jsonResponse({ ok: true });
          } catch (err) {
            return jsonResponse({ error: err instanceof Error ? err.message : "撤销失败" }, 400);
          }
        }

        if (path === "/api/attendance/makeup" && method === "POST") {
          const body = (await request.json().catch(() => null)) as {
            personId?: string;
            date?: string;
            mode?: "overtime" | "normal_day";
            startTime?: string;
            endTime?: string;
            period?: "full_day" | "am" | "pm";
            note?: string;
          } | null;
          if (!body?.personId || !body?.date || !body?.mode) {
            return jsonResponse({ error: "请填写完整补卡信息" }, 400);
          }
          try {
            const result = await upsertAttendanceMakeup(env, user, {
              personId: body.personId,
              date: body.date,
              mode: body.mode,
              startTime: body.startTime,
              endTime: body.endTime,
              period: body.period,
              note: body.note,
            });
            return jsonResponse({ ok: true, ...result }, 201);
          } catch (err) {
            return jsonResponse({ error: err instanceof Error ? err.message : "补录失败" }, 400);
          }
        }

        if (path === "/api/footprints/image" && method === "GET") {
          const key = (url.searchParams.get("key") || "").trim();
          if (!key || key.includes("..") || key.startsWith("/")) {
            return jsonResponse({ error: "图片路径无效。" }, 400);
          }
          if (!env.VIDEO_R2) {
            return jsonResponse({ error: "抓拍存储暂未就绪。" }, 503);
          }
          const obj = await env.VIDEO_R2.get(key);
          if (!obj) {
            return jsonResponse({ error: "该抓拍图片已超过保存期或不存在。" }, 404);
          }
          const headers = new Headers();
          headers.set("Content-Type", obj.httpMetadata?.contentType || "image/jpeg");
          headers.set("Cache-Control", "private, max-age=3600");
          return new Response(obj.body, { status: 200, headers });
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
          const [messages, pendingRetries] = await Promise.all([
            loadSessionMessages(env, session.id),
            loadPendingRetries(env, session.id),
          ]);
          return jsonResponse({ session, messages, pendingRetries });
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

        const retryMatch = path.match(/^\/api\/sessions\/([^/]+)\/retry-now$/);
        if (retryMatch && method === "POST") {
          const session = await loadSession(env, retryMatch[1], user);
          if (!session) return jsonResponse({ error: "未找到该会话。" }, 404);
          const pending = await loadPendingRetries(env, session.id);
          const item = pending[0];
          if (!item) {
            const [messages, pendingRetries] = await Promise.all([
              loadSessionMessages(env, session.id),
              loadPendingRetries(env, session.id),
            ]);
            return jsonResponse({ session, messages, pendingRetries });
          }

          await env.CORE_DB.prepare(
            `UPDATE ops_retry_queue SET status = 'processing', updated_at_utc = ? WHERE id = ?`,
          )
            .bind(nowIsoUtc(), item.id)
            .run();

          try {
            const turnRes = await processSessionTurn(env, user, session, item.content, {
              skipAppendUserMessage: true,
            });
            await env.CORE_DB.prepare(
              `UPDATE ops_retry_queue SET status = 'succeeded', updated_at_utc = ? WHERE id = ?`,
            )
              .bind(nowIsoUtc(), item.id)
              .run();
            const pendingRetries = await loadPendingRetries(env, session.id);
            return jsonResponse({ ...turnRes, pendingRetries });
          } catch (err) {
            const classified = classifyAiError(err);
            const nextRetryAt = new Date(Date.now() + 60_000).toISOString();
            await env.CORE_DB.prepare(
              `UPDATE ops_retry_queue
               SET status = 'pending', attempt_count = attempt_count + 1, next_retry_at_utc = ?, last_error = ?, updated_at_utc = ?
               WHERE id = ?`,
            )
              .bind(nextRetryAt, classified.userMessage, nowIsoUtc(), item.id)
              .run();
            const [messages, pendingRetries] = await Promise.all([
              loadSessionMessages(env, session.id),
              loadPendingRetries(env, session.id),
            ]);
            return jsonResponse(
              { session, messages, pendingRetries, queuedRetry: pendingRetries[0] ?? null },
              202,
            );
          }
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

          try {
            const turnRes = await processSessionTurn(env, user, session, content);
            const pendingRetries = await loadPendingRetries(env, session.id);
            return jsonResponse({ ...turnRes, pendingRetries });
          } catch (err) {
            if (err instanceof BusinessError) throw err;
            const classified = classifyAiError(err);
            if (!classified.retryable) throw err;

            // 经验备注：遇到 AI 网关跨区限制或临时限流时，先落库用户消息并入队 ops_retry_queue（60秒后 Cron 自动重发），
            // 确保用户即使关闭手机页面，后台也能反复自动重试直至成功。
            const now = nowIsoUtc();
            const nextRetryAt = new Date(Date.now() + 60_000).toISOString();
            const retryId = `or_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

            await appendMessage(env, {
              sessionId: session.id,
              role: "user",
              content,
            });
            await env.CORE_DB.prepare(
              `INSERT INTO ops_retry_queue
                (id, session_id, operator_open_id, operator_name, operator_role, content, status, attempt_count, max_attempts, next_retry_at_utc, last_error, created_at_utc, updated_at_utc)
               VALUES (?, ?, ?, ?, ?, ?, 'pending', 1, 5, ?, ?, ?, ?)`,
            )
              .bind(
                retryId,
                session.id,
                user.openId,
                user.name,
                user.role,
                content,
                nextRetryAt,
                classified.userMessage,
                now,
                now,
              )
              .run();

            const [updatedSession, messages, pendingRetries] = await Promise.all([
              loadSession(env, session.id, user),
              loadSessionMessages(env, session.id),
              loadPendingRetries(env, session.id),
            ]);
            return jsonResponse(
              {
                session: updatedSession,
                messages,
                pendingRetries,
                queuedRetry: pendingRetries[0] ?? null,
              },
              202,
            );
          }
        }

        if (url.pathname.startsWith("/api/veg/")) {
          const siteCode = env.DEFAULT_SITE_CODE || "GM01";
          if (url.pathname === "/api/veg/overview" && request.method === "GET") {
          const [raceways, containers, procurements, batches, events] = await Promise.all([
            listHydroRaceways(env, siteCode),
            listVegContainers(env, siteCode),
            listVegProcurements(env, siteCode),
            listVegBatches(env, siteCode),
            listVegEvents(env, siteCode),
          ]);
          return jsonResponse({ raceways, containers, procurements, batches, events });
        }

        if (url.pathname === "/api/veg/containers/batch" && request.method === "POST") {
          const body = (await request.json().catch(() => ({}))) as {
            buildingId?: string;
            zoneName?: string;
            containerType?: "nursery_pot" | "substrate_bed" | "other";
            prefix?: string;
            startNo?: number;
            endNo?: number;
          };
          const result = await batchCreateVegContainers(env, siteCode, {
            buildingId: body.buildingId,
            zoneName: body.zoneName,
            containerType: body.containerType ?? "nursery_pot",
            prefix: body.prefix,
            startNo: Number(body.startNo ?? 1),
            endNo: Number(body.endNo ?? 10),
          });
          return jsonResponse(result, 201);
        }

        if (url.pathname === "/api/veg/procurements" && request.method === "POST") {
          const body = (await request.json().catch(() => ({}))) as Parameters<
            typeof createVegProcurement
          >[3];
          const procurement = await createVegProcurement(env, user, siteCode, body);
          return jsonResponse({ procurement }, 201);
        }

        if (url.pathname === "/api/veg/batches" && request.method === "POST") {
          const body = (await request.json().catch(() => ({}))) as Parameters<
            typeof createVegBatch
          >[3];
          const batch = await createVegBatch(env, user, siteCode, body);
          return jsonResponse({ batch }, 201);
        }

        const vegEnrichMatch = url.pathname.match(/^\/api\/veg\/batches\/([^/]+)\/enrich$/);
        if (vegEnrichMatch && request.method === "PATCH") {
          const batchId = decodeURIComponent(vegEnrichMatch[1]);
          const body = (await request.json().catch(() => ({}))) as Parameters<
            typeof enrichVegBatch
          >[3];
          const batch = await enrichVegBatch(env, siteCode, batchId, body);
          return jsonResponse({ batch });
        }

          if (url.pathname === "/api/veg/events" && request.method === "POST") {
            const body = (await request.json().catch(() => ({}))) as Parameters<
              typeof createVegEvent
            >[3];
            const result = await createVegEvent(env, user, siteCode, body);
            return jsonResponse(result, 201);
          }

          if (url.pathname === "/api/veg/vision-reports" && request.method === "GET") {
            const reports = await listVegVisionReports(env, siteCode);
            return jsonResponse({ reports });
          }

          if (url.pathname === "/api/veg/vision-digest/run" && request.method === "POST") {
            const body = (await request.json().catch(() => ({}))) as {
              reportDate?: string;
              prevDate?: string;
              sendFeishu?: boolean;
            };
            const report = await runVegVisionDigest(env, siteCode, {
              reportDate: body.reportDate,
              prevDate: body.prevDate,
              actor: user,
              sendFeishu: body.sendFeishu !== false,
            });
            return jsonResponse({ report });
          }

          const vegDeleteMatch = url.pathname.match(
            /^\/api\/veg\/(procurements|batches|events)\/([^/]+)$/,
          );
          if (vegDeleteMatch && request.method === "DELETE") {
            const kindMap = {
              procurements: "procurement",
              batches: "batch",
              events: "event",
            } as const;
            const kind = kindMap[vegDeleteMatch[1] as keyof typeof kindMap];
            const id = decodeURIComponent(vegDeleteMatch[2]);
            await softDeleteVegRecord(env, siteCode, kind, id);
            return jsonResponse({ ok: true });
          }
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

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    try {
      await maybeRunScheduledVegVisionDigest(env);
    } catch (err) {
      console.error("scheduled veg vision digest failed:", err);
    }
    const now = nowIsoUtc();
    const dueRes = await env.CORE_DB.prepare(
      `SELECT * FROM ops_retry_queue
       WHERE status = 'pending' AND next_retry_at_utc <= ?
       ORDER BY next_retry_at_utc ASC
       LIMIT 5`,
    )
      .bind(now)
      .all<Record<string, unknown>>();

    for (const row of dueRes.results ?? []) {
      const retryId = String(row.id);
      const sessionId = String(row.session_id);
      const attemptCount = Number(row.attempt_count ?? 1);
      const maxAttempts = Number(row.max_attempts ?? 5);
      const content = String(row.content);
      const user: AuthUser = {
        openId: String(row.operator_open_id),
        name: String(row.operator_name),
        role: (String(row.operator_role) || "member") as AuthUser["role"],
        departmentNames: [],
      };

      await env.CORE_DB.prepare(
        `UPDATE ops_retry_queue SET status = 'processing', updated_at_utc = ? WHERE id = ?`,
      )
        .bind(nowIsoUtc(), retryId)
        .run();

      const sessionRow = await env.CORE_DB.prepare(`SELECT * FROM ops_sessions WHERE id = ? LIMIT 1`)
        .bind(sessionId)
        .first<Record<string, unknown>>();
      if (!sessionRow) {
        await env.CORE_DB.prepare(
          `UPDATE ops_retry_queue SET status = 'failed', last_error = '会话不存在', updated_at_utc = ? WHERE id = ?`,
        )
          .bind(nowIsoUtc(), retryId)
          .run();
        continue;
      }

      try {
        await processSessionTurn(env, user, mapSessionRow(sessionRow), content, {
          skipAppendUserMessage: true,
        });
        await env.CORE_DB.prepare(
          `UPDATE ops_retry_queue SET status = 'succeeded', updated_at_utc = ? WHERE id = ?`,
        )
          .bind(nowIsoUtc(), retryId)
          .run();
      } catch (err) {
        const classified = classifyAiError(err);
        if (attemptCount < maxAttempts && classified.retryable) {
          const nextRetryAt = new Date(Date.now() + 60_000).toISOString();
          await env.CORE_DB.prepare(
            `UPDATE ops_retry_queue
             SET status = 'pending', attempt_count = ?, next_retry_at_utc = ?, last_error = ?, updated_at_utc = ?
             WHERE id = ?`,
          )
            .bind(attemptCount + 1, nextRetryAt, classified.userMessage, nowIsoUtc(), retryId)
            .run();
        } else {
          await env.CORE_DB.prepare(
            `UPDATE ops_retry_queue SET status = 'failed', last_error = ?, updated_at_utc = ? WHERE id = ?`,
          )
            .bind(classified.userMessage, nowIsoUtc(), retryId)
            .run();
          await appendMessage(env, {
            sessionId,
            role: "assistant",
            content: `${user.name}，刚才后台自动重发了 ${attemptCount} 次仍未能连上，请稍等几分钟后再发一次或点击重发。`,
          });
        }
      }
    }
  },
};

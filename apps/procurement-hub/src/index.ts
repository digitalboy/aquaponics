import { evaluateProcurementRequirement, generateClarificationTurn } from "./ai";
import { authenticateRequest } from "./auth";
import {
  ASSET_CATEGORY_META,
  type AssetCategoryCode,
  type AssetEventNotice,
  type AssetLifecycleStatus,
  type AuthUser,
  type DecisionEvaluation,
  type DraftProcurementSpec,
  type Env,
  type ExistingAssetSummary,
  type ProcurementCategory,
  type ProcurementMessageRecord,
  type ProcurementSessionSummary,
  type SessionGateStatus,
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

function mapSessionRow(row: Record<string, unknown>): ProcurementSessionSummary {
  return {
    id: String(row.id),
    requesterOpenId: String(row.requester_open_id),
    requesterName: String(row.requester_name),
    title: String(row.title),
    category: String(row.category) as ProcurementCategory,
    status: String(row.status) as SessionGateStatus,
    lastInteractionId: row.last_interaction_id ? String(row.last_interaction_id) : null,
    latestDecision: parseJsonSafe<DecisionEvaluation>(row.latest_decision_json as string | null),
    draftSpec: parseJsonSafe<DraftProcurementSpec>(row.draft_spec_json as string | null),
    overrideConflict: Number(row.override_conflict ?? 0) === 1,
    overrideReason: row.override_reason ? String(row.override_reason) : null,
    createdAtUtc: String(row.created_at_utc),
    updatedAtUtc: String(row.updated_at_utc),
  };
}

function mapMessageRow(row: Record<string, unknown>): ProcurementMessageRecord {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    role: String(row.role) === "assistant" ? "assistant" : "user",
    content: String(row.content),
    decisionSnapshot: parseJsonSafe<DecisionEvaluation>(
      row.decision_snapshot_json as string | null,
    ),
    interactionId: row.interaction_id ? String(row.interaction_id) : null,
    createdAtUtc: String(row.created_at_utc),
  };
}

async function loadExistingAssets(env: Env): Promise<ExistingAssetSummary[]> {
  const rows = await env.PROCUREMENT_DB.prepare(
    `SELECT id, name, category, category_label, quantity, completeness_status, lifecycle_status, status_note, source_note
     FROM assets
     ORDER BY updated_at_utc DESC
     LIMIT 80`,
  ).all<Record<string, unknown>>();
  return (rows.results ?? []).map((r) => ({
    id: String(r.id),
    name: String(r.name),
    category: String(r.category ?? "hand_tool"),
    categoryLabel: String(r.category_label ?? "工具工器具"),
    quantity: Number(r.quantity ?? 1),
    completenessStatus: String(r.completeness_status ?? "draft_discovered"),
    lifecycleStatus: String(r.lifecycle_status ?? "in_use") as AssetLifecycleStatus,
    statusNote: r.status_note ? String(r.status_note) : null,
    sourceNote: r.source_note ? String(r.source_note) : null,
  }));
}

async function nextSemanticAssetId(env: Env, category: AssetCategoryCode): Promise<string> {
  const meta = ASSET_CATEGORY_META[category] ?? ASSET_CATEGORY_META.hand_tool;
  const now = new Date();
  const yymm = `${String(now.getUTCFullYear()).slice(-2)}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const prefix = `GM01-${meta.idPrefix}-${yymm}-`;
  const row = await env.PROCUREMENT_DB.prepare(
    `SELECT id FROM assets WHERE id LIKE ? ORDER BY id DESC LIMIT 1`,
  )
    .bind(`${prefix}%`)
    .first<{ id: string }>();
  let nextSeq = 1;
  if (row?.id) {
    const tail = row.id.slice(prefix.length);
    const num = Number.parseInt(tail, 10);
    if (Number.isFinite(num) && num >= 1) {
      nextSeq = num + 1;
    }
  }
  return `${prefix}${String(nextSeq).padStart(3, "0")}`;
}

async function applyDiscoveredAssets(
  env: Env,
  session: ProcurementSessionSummary,
  user: AuthUser,
  discovered: Awaited<ReturnType<typeof generateClarificationTurn>>["discoveredAssets"],
): Promise<AssetEventNotice[]> {
  const events: AssetEventNotice[] = [];
  if (!discovered.length) return events;

  const now = nowIsoUtc();
  for (const item of discovered) {
    if (item.action === "update_quantity" && item.matchAssetId) {
      await env.PROCUREMENT_DB.prepare(
        `UPDATE assets
         SET quantity = ?,
             source_note = COALESCE(?, source_note),
             updated_at_utc = ?
         WHERE id = ?`,
      )
        .bind(item.quantity, item.note || null, now, item.matchAssetId)
        .run();
      events.push({ type: "updated", name: item.name, quantity: item.quantity });
      continue;
    }

    // 二次防重校验：只有数据库里确实不存在处于可用/在修状态的同类资产时才自动插入（已丢失/已报废的不拦阻新登记）
    const existing = await env.PROCUREMENT_DB.prepare(
      `SELECT id FROM assets
       WHERE lifecycle_status IN ('in_use', 'idle', 'repairing')
         AND (lower(name) = lower(?) OR name LIKE ?)
       LIMIT 1`,
    )
      .bind(item.name, `%${item.name}%`)
      .first<{ id: string }>();

    if (!existing) {
      const meta = ASSET_CATEGORY_META[item.category] ?? ASSET_CATEGORY_META.hand_tool;
      const assetId = await nextSemanticAssetId(env, item.category);
      await env.PROCUREMENT_DB.prepare(
        `INSERT INTO assets
           (id, name, category, category_label, quantity, completeness_status, lifecycle_status, source_session_id, source_note, reported_by_open_id, reported_by_name, created_at_utc, updated_at_utc)
         VALUES (?, ?, ?, ?, ?, 'draft_discovered', 'in_use', ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          assetId,
          item.name,
          item.category,
          meta.label,
          item.quantity,
          session.id,
          item.note || "采购对话中自动发现",
          user.openId,
          user.name,
          now,
          now,
        )
        .run();
      events.push({ type: "created", name: item.name, quantity: item.quantity });
    }
  }
  return events;
}

async function processUserMessageTurn(
  env: Env,
  session: ProcurementSessionSummary,
  user: AuthUser,
  userMessage: string,
) {
  const userMsgId = crypto.randomUUID();
  const userTs = nowIsoUtc();

  await env.PROCUREMENT_DB.prepare(
    `INSERT INTO proc_messages (id, session_id, role, content, created_at_utc)
     VALUES (?, ?, 'user', ?, ?)`,
  )
    .bind(userMsgId, session.id, userMessage, userTs)
    .run();

  const historyRows = await env.PROCUREMENT_DB.prepare(
    `SELECT * FROM proc_messages WHERE session_id = ? ORDER BY created_at_utc ASC`,
  )
    .bind(session.id)
    .all<Record<string, unknown>>();
  const history = (historyRows.results ?? []).map(mapMessageRow);

  const transcriptText = history
    .map((m) => `[${m.role === "user" ? "采购人" : "工程顾问"}]: ${m.content}`)
    .join("\n\n");

  // 1) Decisions API (gemini-decision-1) 判别门禁
  const decision = await evaluateProcurementRequirement(env, {
    transcriptText,
    currentCategoryHint: session.category,
    currentDraftSpec: session.draftSpec,
    actor: user,
    sessionId: session.id,
  });

  // 读取全厂共享 assets 台账用于比对是否已有同类资产
  const existingAssets = await loadExistingAssets(env);

  // 2) Interactions API (gemini-3.5-flash-lite) 多轮澄清与规格书更新
  const turn = await generateClarificationTurn(env, {
    userMessage,
    previousInteractionId: session.lastInteractionId,
    history: history.slice(0, -1),
    decision,
    currentDraftSpec: session.draftSpec,
    existingAssets,
    actor: user,
    sessionId: session.id,
  });

  const assetEvents = await applyDiscoveredAssets(
    env,
    session,
    user,
    turn.discoveredAssets,
  );

  const assistantMsgId = crypto.randomUUID();
  const assistantTs = nowIsoUtc();
  const nextTitle =
    turn.draftSpec.itemName && turn.draftSpec.itemName !== "待明确采购物料"
      ? turn.draftSpec.itemName.slice(0, 48)
      : session.title;

  await env.PROCUREMENT_DB.prepare(
    `INSERT INTO proc_messages
       (id, session_id, role, content, decision_snapshot_json, interaction_id, created_at_utc)
     VALUES (?, ?, 'assistant', ?, ?, ?, ?)`,
  )
    .bind(
      assistantMsgId,
      session.id,
      turn.replyMarkdown,
      JSON.stringify(decision),
      turn.interactionId,
      assistantTs,
    )
    .run();

  await env.PROCUREMENT_DB.prepare(
    `UPDATE proc_sessions
     SET title = ?,
         category = ?,
         status = ?,
         last_interaction_id = COALESCE(?, last_interaction_id),
         latest_decision_json = ?,
         draft_spec_json = ?,
         updated_at_utc = ?
     WHERE id = ?`,
  )
    .bind(
      nextTitle,
      decision.category,
      decision.gateStatus,
      turn.interactionId,
      JSON.stringify(decision),
      JSON.stringify(turn.draftSpec),
      assistantTs,
      session.id,
    )
    .run();

  const updatedRow = await env.PROCUREMENT_DB.prepare(
    `SELECT * FROM proc_sessions WHERE id = ?`,
  )
    .bind(session.id)
    .first<Record<string, unknown>>();

  const updatedMessages = await env.PROCUREMENT_DB.prepare(
    `SELECT * FROM proc_messages WHERE session_id = ? ORDER BY created_at_utc ASC`,
  )
    .bind(session.id)
    .all<Record<string, unknown>>();

  return {
    session: updatedRow ? mapSessionRow(updatedRow) : session,
    messages: (updatedMessages.results ?? []).map(mapMessageRow),
    quickReplies: turn.quickReplies,
    assetEvents,
    telemetry: {
      decisionEngine: decision.engine,
      decisionModel: decision.modelUsed,
      decisionFallbackReason: decision.fallbackReason,
      interactionEngine: turn.interactionEngine,
      interactionModel: turn.interactionModel,
      interactionFallbackReason: turn.interactionFallbackReason,
    },
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/health" && request.method === "GET") {
      let hasApiKey = Boolean(env.GOOGLE_AI_STUDIO_API_KEY?.trim());
      if (!hasApiKey && env.GEMINI_API_KEY_SECRET) {
        try {
          hasApiKey = Boolean((await env.GEMINI_API_KEY_SECRET.get()).trim());
        } catch {
          hasApiKey = false;
        }
      }
      return jsonResponse({
        service: "aquaponics-procurement-hub",
        status: "ok",
        aiGateway: env.AI_GATEWAY_NAME,
        hasApiKey,
        time: nowIsoUtc(),
      });
    }

    if (!url.pathname.startsWith("/api/")) {
      return new Response("Not Found", { status: 404 });
    }

    const user = await authenticateRequest(request, env);
    if (!user) {
      return jsonResponse({ error: "未登录或飞书会话已失效，请重新登录" }, 401);
    }

    try {
      // GET /api/sessions
      if (url.pathname === "/api/sessions" && request.method === "GET") {
        const rows = await env.PROCUREMENT_DB.prepare(
          `SELECT * FROM proc_sessions
           WHERE requester_open_id = ?
           ORDER BY updated_at_utc DESC
           LIMIT 50`,
        )
          .bind(user.openId)
          .all<Record<string, unknown>>();
        return jsonResponse({
          user,
          sessions: (rows.results ?? []).map(mapSessionRow),
        });
      }

      // POST /api/sessions
      if (url.pathname === "/api/sessions" && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as { initialMessage?: string };
        const initialMessage = (body.initialMessage ?? "").trim();
        const id = crypto.randomUUID();
        const now = nowIsoUtc();
        const initialTitle = initialMessage ? initialMessage.slice(0, 36) : "新建采购需求澄清";

        await env.PROCUREMENT_DB.prepare(
          `INSERT INTO proc_sessions
             (id, requester_open_id, requester_name, title, category, status, created_at_utc, updated_at_utc)
           VALUES (?, ?, ?, ?, 'unclear', 'clarifying', ?, ?)`,
        )
          .bind(id, user.openId, user.name, initialTitle, now, now)
          .run();

        const createdRow = await env.PROCUREMENT_DB.prepare(
          `SELECT * FROM proc_sessions WHERE id = ?`,
        )
          .bind(id)
          .first<Record<string, unknown>>();
        const session = mapSessionRow(createdRow!);

        if (initialMessage) {
          const result = await processUserMessageTurn(env, session, user, initialMessage);
          return jsonResponse(result, 201);
        }

        return jsonResponse({ session, messages: [], quickReplies: [] }, 201);
      }

      // GET /api/sessions/:id (已登录内部同事均可通过分享链接查看详情)
      const sessionMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)$/);
      if (sessionMatch && request.method === "GET") {
        const sessionId = sessionMatch[1];
        const row = await env.PROCUREMENT_DB.prepare(
          `SELECT * FROM proc_sessions WHERE id = ?`,
        )
          .bind(sessionId)
          .first<Record<string, unknown>>();
        if (!row) {
          return jsonResponse({ error: "会话不存在" }, 404);
        }
        const msgRows = await env.PROCUREMENT_DB.prepare(
          `SELECT * FROM proc_messages WHERE session_id = ? ORDER BY created_at_utc ASC`,
        )
          .bind(sessionId)
          .all<Record<string, unknown>>();
        const session = mapSessionRow(row);
        return jsonResponse({
          session,
          messages: (msgRows.results ?? []).map(mapMessageRow),
          isOwner: session.requesterOpenId === user.openId,
        });
      }

      // POST /api/sessions/:id/messages
      const msgMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/messages$/);
      if (msgMatch && request.method === "POST") {
        const sessionId = msgMatch[1];
        const row = await env.PROCUREMENT_DB.prepare(
          `SELECT * FROM proc_sessions WHERE id = ? AND requester_open_id = ?`,
        )
          .bind(sessionId, user.openId)
          .first<Record<string, unknown>>();
        if (!row) {
          return jsonResponse({ error: "会话不存在" }, 404);
        }
        const session = mapSessionRow(row);
        if (session.status === "confirmed_for_inquiry") {
          return jsonResponse({ error: "该采购规格书已确认入队，请新建会话发起新需求" }, 409);
        }
        const body = (await request.json().catch(() => ({}))) as { content?: string };
        const content = (body.content ?? "").trim();
        if (!content) {
          return jsonResponse({ error: "消息内容不能为空" }, 400);
        }
        const result = await processUserMessageTurn(env, session, user, content);
        return jsonResponse(result);
      }

      // GET /api/assets (预留给后续单独的资产补录页面使用)
      if (url.pathname === "/api/assets" && request.method === "GET") {
        const rows = await env.PROCUREMENT_DB.prepare(
          `SELECT * FROM assets ORDER BY updated_at_utc DESC LIMIT 100`,
        ).all<Record<string, unknown>>();
        return jsonResponse({
          assets: rows.results ?? [],
        });
      }

      // POST /api/sessions/:id/confirm
      const confirmMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/confirm$/);
      if (confirmMatch && request.method === "POST") {
        const sessionId = confirmMatch[1];
        const row = await env.PROCUREMENT_DB.prepare(
          `SELECT * FROM proc_sessions WHERE id = ? AND requester_open_id = ?`,
        )
          .bind(sessionId, user.openId)
          .first<Record<string, unknown>>();
        if (!row) {
          return jsonResponse({ error: "会话不存在" }, 404);
        }
        const session = mapSessionRow(row);
        if (!session.draftSpec) {
          return jsonResponse({ error: "尚无结构化采购规格书，无法确认" }, 400);
        }
        const body = (await request.json().catch(() => ({}))) as {
          overrideConflict?: boolean;
          overrideReason?: string;
        };

        if (session.status === "clarifying") {
          return jsonResponse(
            {
              error:
                "当前采购需求清晰度未达标（需先补充缺失的关键规格参数），门禁暂不允许放行入队。",
            },
            422,
          );
        }

        if (session.status === "conflict_warning" && !body.overrideConflict) {
          return jsonResponse(
            {
              error: "存在工程规范冲突，必须显式勾选忽略风险并提供理由后方可强制确认。",
            },
            422,
          );
        }

        const now = nowIsoUtc();
        const queueId = crypto.randomUUID();
        const overrideFlag = body.overrideConflict ? 1 : 0;
        const overrideReason = (body.overrideReason ?? "").trim() || null;

        await env.PROCUREMENT_DB.prepare(
          `UPDATE proc_sessions
           SET status = 'confirmed_for_inquiry',
               override_conflict = ?,
               override_reason = ?,
               updated_at_utc = ?
           WHERE id = ?`,
        )
          .bind(overrideFlag, overrideReason, now, session.id)
          .run();

        await env.PROCUREMENT_DB.prepare(
          `INSERT INTO proc_inquiry_queue
             (id, session_id, requester_open_id, requester_name, status, confirmed_spec_json, override_conflict, override_reason, created_at_utc, updated_at_utc)
           VALUES (?, ?, ?, ?, 'pending_edge', ?, ?, ?, ?, ?)`,
        )
          .bind(
            queueId,
            session.id,
            user.openId,
            user.name,
            JSON.stringify(session.draftSpec),
            overrideFlag,
            overrideReason,
            now,
            now,
          )
          .run();

        const updatedRow = await env.PROCUREMENT_DB.prepare(
          `SELECT * FROM proc_sessions WHERE id = ?`,
        )
          .bind(session.id)
          .first<Record<string, unknown>>();

        return jsonResponse({
          queueId,
          session: mapSessionRow(updatedRow!),
          message: "采购规格书已确认并进入待询价队列（二期 N100 边缘节点将从此队列消费）。",
        });
      }

      if (url.pathname === "/api/ai/usage" && request.method === "GET") {
        const limitRaw = Number(url.searchParams.get("limit") ?? "50");
        const limit = Number.isFinite(limitRaw) ? Math.min(200, Math.max(1, Math.round(limitRaw))) : 50;
        const [logsRes, summaryRes] = await Promise.all([
          env.PROCUREMENT_DB.prepare(
            `SELECT id, service, scenario, engine, model, actor_type, actor_open_id, actor_name, actor_department,
                    session_id, input_tokens, output_tokens, thought_tokens, cached_tokens, total_tokens,
                    estimated_cost_usd, latency_ms, status, created_at
             FROM ai_usage_logs
             ORDER BY id DESC
             LIMIT ?`,
          )
            .bind(limit)
            .all(),
          env.PROCUREMENT_DB.prepare(
            `SELECT model,
                    COUNT(*) AS calls,
                    COALESCE(SUM(input_tokens), 0) AS input_tokens,
                    COALESCE(SUM(output_tokens), 0) AS output_tokens,
                    COALESCE(SUM(total_tokens), 0) AS total_tokens,
                    ROUND(COALESCE(SUM(estimated_cost_usd), 0), 6) AS estimated_cost_usd
             FROM ai_usage_logs
             GROUP BY model
             ORDER BY total_tokens DESC`,
          ).all(),
        ]);
        return jsonResponse({
          logs: logsRes.results ?? [],
          summaryByModel: summaryRes.results ?? [],
        });
      }

      return jsonResponse({ error: "API 路由不存在" }, 404);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return jsonResponse({ error: `服务端处理失败：${msg}` }, 500);
    }
  },
};

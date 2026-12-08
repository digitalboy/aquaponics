import { getOrgUserByOpenId, listOrgDepartments, listOrgUsers } from "@aquaponics/auth/server";
import { type Env, jsonResponse, nowIsoUtc } from "../types";

export interface StaffGalleryPayload {
  site_id: string;
  faces_version: string;
  faces: Record<string, number[][]>;
}

/** 计算当前站点活跃员工人脸底库的版本摘要（以 org_users 在职状态为唯一真相来源） */
export async function getSiteFacesVersion(db: D1Database, siteId: string): Promise<string> {
  const row = await db
    .prepare(
      `SELECT
         COUNT(s.sample_id) AS sample_count,
         MAX(f.updated_at) AS max_face_updated,
         MAX(s.created_at) AS max_sample_created,
         COUNT(DISTINCT u.open_id) AS active_user_count
       FROM staff_face_samples s
       INNER JOIN org_users u ON u.open_id = s.person_id
       LEFT JOIN staff_faces f ON f.person_id = s.person_id AND f.site_id = s.site_id
       WHERE s.site_id = ?1
         AND s.status = 'ready'
         AND u.is_active = 1
         AND u.is_resigned = 0
         AND COALESCE(f.status, 'active') = 'active'`,
    )
    .bind(siteId)
    .first<{
      sample_count: number;
      max_face_updated: string | null;
      max_sample_created: string | null;
      active_user_count: number;
    }>();

  const count = row?.sample_count ?? 0;
  const fUp = row?.max_face_updated ?? "none";
  const sUp = row?.max_sample_created ?? "none";
  const uCnt = row?.active_user_count ?? 0;
  return `${count}:${uCnt}:${fUp}:${sUp}`;
}

/** 导出站点下所有在职员工姓名 -> 512 维特征向量列表（离职员工自动熔断剔除） */
export async function exportSiteFacesGallery(db: D1Database, siteId: string): Promise<StaffGalleryPayload> {
  const facesVersion = await getSiteFacesVersion(db, siteId);
  const { results } = await db
    .prepare(
      `SELECT u.name, s.embedding_json
       FROM staff_face_samples s
       INNER JOIN org_users u ON u.open_id = s.person_id
       LEFT JOIN staff_faces f ON f.person_id = s.person_id AND f.site_id = s.site_id
       WHERE s.site_id = ?1
         AND s.status = 'ready'
         AND u.is_active = 1
         AND u.is_resigned = 0
         AND COALESCE(f.status, 'active') = 'active'
       ORDER BY u.name ASC, s.created_at ASC`,
    )
    .bind(siteId)
    .all<{ name: string; embedding_json: string }>();

  const faces: Record<string, number[][]> = {};
  for (const row of results ?? []) {
    try {
      const vec = JSON.parse(row.embedding_json) as number[];
      if (!Array.isArray(vec) || vec.length === 0) continue;
      if (!faces[row.name]) faces[row.name] = [];
      faces[row.name]!.push(vec);
    } catch {
      // 跳过异常 JSON 记录
    }
  }

  return {
    site_id: siteId,
    faces_version: facesVersion,
    faces,
  };
}

/** 内部管理路由（受 INTERNAL_API_KEY Bearer 鉴权保护）：查询、录入与停用员工人脸档案 */
export async function handleInternalFacesRoutes(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response> {
  const siteId = url.searchParams.get("site_id") || env.DEFAULT_SITE_ID || "guangming-01";

  if (url.pathname === "/api/internal/faces" && request.method === "GET") {
    const [orgUsers, departments, staffStateRes, samplesRes] = await Promise.all([
      listOrgUsers(env.VIDEO_DB, { activeOnly: true }),
      listOrgDepartments(env.VIDEO_DB, { activeOnly: true }),
      env.VIDEO_DB.prepare(
        `SELECT person_id, status, updated_at
         FROM staff_faces
         WHERE site_id = ?1`,
      )
        .bind(siteId)
        .all<{ person_id: string; status: string; updated_at: string }>(),
      env.VIDEO_DB.prepare(
        `SELECT sample_id, person_id, r2_key, COALESCE(angle, 'front') AS angle, status, error_message, created_at
         FROM staff_face_samples
         WHERE site_id = ?1
         ORDER BY created_at DESC`,
      )
        .bind(siteId)
        .all<{
          sample_id: string;
          person_id: string;
          r2_key: string | null;
          angle: string;
          status: string;
          error_message: string | null;
          created_at: string;
        }>(),
    ]);

    const stateMap = new Map<string, { status: string; updated_at: string }>();
    for (const row of staffStateRes.results ?? []) {
      stateMap.set(row.person_id, { status: row.status, updated_at: row.updated_at });
    }

    const sampleMap = new Map<string, NonNullable<typeof samplesRes.results>>();
    for (const s of samplesRes.results ?? []) {
      const list = sampleMap.get(s.person_id) ?? [];
      list.push(s);
      sampleMap.set(s.person_id, list);
    }

    // 全量返回所有飞书在职员工（不再支持自建人员，管理员直接为在职员工上传/更新人脸照片）
    const staff = orgUsers
      .map((u) => {
        const samples = sampleMap.get(u.open_id) ?? [];
        const st = stateMap.get(u.open_id);
        return {
          person_id: u.open_id,
          open_id: u.open_id,
          site_id: siteId,
          name: u.name,
          avatar_url: u.avatar_url,
          job_title: u.job_title,
          department_names: u.department_names,
          role: u.role,
          status: st?.status === "disabled" ? "disabled" : "active",
          updated_at: st?.updated_at ?? u.synced_at,
          sample_count: samples.filter((s) => s.status === "ready").length,
          samples,
        };
      })
      .sort((a, b) => b.sample_count - a.sample_count || a.name.localeCompare(b.name, "zh-CN"));

    const version = await getSiteFacesVersion(env.VIDEO_DB, siteId);
    return jsonResponse(
      { site_id: siteId, faces_version: version, staff, org_users: orgUsers, departments },
      200,
      env.ALLOWED_ORIGINS,
    );
  }

  if (url.pathname === "/api/internal/faces/upload-sample" && request.method === "POST") {
    const form = await request.formData();
    const openId = String(form.get("open_id") ?? form.get("person_id") ?? "").trim();
    const rawAngle = String(form.get("angle") ?? "front").trim().toLowerCase();
    const allowedAngles = new Set(["front", "left", "right", "topdown", "hat", "mask", "hat_mask", "other"]);
    const angle = allowedAngles.has(rawAngle) ? rawAngle : "front";
    const file = form.get("file");

    if (!openId || !(file instanceof File)) {
      return jsonResponse({ error: "open_id and photo file are required" }, 400, env.ALLOWED_ORIGINS);
    }
    if (file.size === 0 || file.size > 10 * 1024 * 1024) {
      return jsonResponse({ error: "Photo size must be between 1B and 10MB" }, 400, env.ALLOWED_ORIGINS);
    }

    const orgUser = await getOrgUserByOpenId(env.VIDEO_DB, openId);
    if (!orgUser || !orgUser.is_active || orgUser.is_resigned) {
      return jsonResponse({ error: "未在飞书在职花名册中找到该员工，请先同步飞书通讯录" }, 404, env.ALLOWED_ORIGINS);
    }

    const now = nowIsoUtc();
    const sampleId = `SMP-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const r2Key = `staff-faces/${openId}/raw/${angle}_${sampleId}.jpg`;
    const bytes = await file.arrayBuffer();

    await env.VIDEO_R2.put(r2Key, bytes, {
      httpMetadata: { contentType: file.type || "image/jpeg" },
    });

    const cmdId = `CMD-FACE-${Date.now()}-${sampleId}`;
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();

    await env.VIDEO_DB.batch([
      env.VIDEO_DB.prepare(
        `INSERT INTO staff_faces (person_id, site_id, name, role, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 'active', ?5, ?6)
         ON CONFLICT(person_id) DO UPDATE SET
           name = excluded.name,
           role = excluded.role,
           updated_at = excluded.updated_at`,
      ).bind(openId, siteId, orgUser.name, orgUser.role, now, now),
      env.VIDEO_DB.prepare(
        `INSERT INTO staff_face_samples (sample_id, person_id, site_id, r2_key, angle, embedding_json, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, '[]', 'pending', ?6)`,
      ).bind(sampleId, openId, siteId, r2Key, angle, now),
      env.VIDEO_DB.prepare(
        `INSERT INTO agent_commands (cmd_id, site_id, cam_id, action, payload_json, status, expires_at, created_at)
         VALUES (?1, ?2, 'SYSTEM', 'extract_face', ?3, 'pending', ?4, ?5)`,
      ).bind(
        cmdId,
        siteId,
        JSON.stringify({ person_id: openId, sample_id: sampleId, r2_key: r2Key }),
        expiresAt,
        now,
      ),
    ]);

    return jsonResponse(
      { ok: true, open_id: openId, person_id: openId, sample_id: sampleId, angle, r2_key: r2Key, status: "pending" },
      200,
      env.ALLOWED_ORIGINS,
    );
  }

  if (url.pathname === "/api/internal/faces/status" && request.method === "POST") {
    const body = (await request.json()) as { person_id?: string; status?: "active" | "disabled" };
    if (!body.person_id || (body.status !== "active" && body.status !== "disabled")) {
      return jsonResponse({ error: "Invalid person_id or status" }, 400, env.ALLOWED_ORIGINS);
    }
    const now = nowIsoUtc();
    await env.VIDEO_DB.prepare(
      `UPDATE staff_faces SET status = ?1, updated_at = ?2 WHERE person_id = ?3 AND site_id = ?4`,
    )
      .bind(body.status, now, body.person_id, siteId)
      .run();
    return jsonResponse({ ok: true, person_id: body.person_id, status: body.status }, 200, env.ALLOWED_ORIGINS);
  }

  if (url.pathname.startsWith("/api/internal/faces/") && request.method === "DELETE") {
    const personId = decodeURIComponent(url.pathname.slice("/api/internal/faces/".length));
    if (!personId || personId === "upsert" || personId === "media" || personId === "status") {
      return jsonResponse({ error: "Invalid person_id" }, 400, env.ALLOWED_ORIGINS);
    }
    await env.VIDEO_DB.batch([
      env.VIDEO_DB.prepare(`DELETE FROM staff_face_samples WHERE person_id = ?1 AND site_id = ?2`).bind(
        personId,
        siteId,
      ),
      env.VIDEO_DB.prepare(`DELETE FROM staff_faces WHERE person_id = ?1 AND site_id = ?2`).bind(
        personId,
        siteId,
      ),
    ]);
    return jsonResponse({ ok: true, deleted: personId }, 200, env.ALLOWED_ORIGINS);
  }

  if (url.pathname === "/api/internal/faces/media" && request.method === "GET") {
    const r2Key = url.searchParams.get("key") || "";
    if (!r2Key || r2Key.includes("..")) {
      return jsonResponse({ error: "Invalid key" }, 400, env.ALLOWED_ORIGINS);
    }
    const obj = await env.VIDEO_R2.get(r2Key);
    if (!obj) {
      return jsonResponse({ error: "Not Found" }, 404, env.ALLOWED_ORIGINS);
    }
    return new Response(obj.body, {
      status: 200,
      headers: {
        "Content-Type": obj.httpMetadata?.contentType || "image/jpeg",
        "Cache-Control": "private, max-age=300",
        "Access-Control-Allow-Origin": env.ALLOWED_ORIGINS || "*",
      },
    });
  }

  if (url.pathname === "/api/internal/events/night-ai" && request.method === "GET") {
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || "100"), 1), 200);
    const dateParam = url.searchParams.get("date") ?? "";
    const monthParam = url.searchParams.get("month") ?? "";

    const cstDateRangeUtc = (yyyyMmDd: string): [string, string] | null => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(yyyyMmDd)) return null;
      const startMs = Date.parse(`${yyyyMmDd}T00:00:00.000+08:00`);
      const endMs = Date.parse(`${yyyyMmDd}T23:59:59.999+08:00`);
      if (Number.isNaN(startMs) || Number.isNaN(endMs)) return null;
      return [new Date(startMs).toISOString(), new Date(endMs).toISOString()];
    };

    const cstMonthRangeUtc = (yyyyMm: string): [string, string] | null => {
      if (!/^\d{4}-\d{2}$/.test(yyyyMm)) return null;
      const [y, m] = yyyyMm.split("-").map(Number);
      const lastDay = new Date(y!, m!, 0).getDate();
      const startMs = Date.parse(`${yyyyMm}-01T00:00:00.000+08:00`);
      const endMs = Date.parse(`${yyyyMm}-${String(lastDay).padStart(2, "0")}T23:59:59.999+08:00`);
      if (Number.isNaN(startMs) || Number.isNaN(endMs)) return null;
      return [new Date(startMs).toISOString(), new Date(endMs).toISOString()];
    };

    const toCstDateStr = (isoUtc: string): string => {
      const ms = Date.parse(isoUtc);
      if (Number.isNaN(ms)) return isoUtc.slice(0, 10);
      const cst = new Date(ms + 8 * 3600 * 1000);
      return cst.toISOString().slice(0, 10);
    };

    const dateRange = dateParam ? cstDateRangeUtc(dateParam) : null;
    const eventsSql = dateRange
      ? `SELECT e.event_id, e.site_id, e.cam_id, COALESCE(c.name, e.cam_id) AS cam_name,
                e.trigger_at, e.r2_key, e.meta_json
         FROM video_events e
         LEFT JOIN cameras c ON c.cam_id = e.cam_id
         WHERE e.site_id = ?1 AND e.source_type = 'night_person_ai'
           AND e.trigger_at >= ?2 AND e.trigger_at <= ?3
         ORDER BY e.trigger_at DESC
         LIMIT ?4`
      : `SELECT e.event_id, e.site_id, e.cam_id, COALESCE(c.name, e.cam_id) AS cam_name,
                e.trigger_at, e.r2_key, e.meta_json
         FROM video_events e
         LEFT JOIN cameras c ON c.cam_id = e.cam_id
         WHERE e.site_id = ?1 AND e.source_type = 'night_person_ai'
         ORDER BY e.trigger_at DESC
         LIMIT ?2`;

    const eventsStmt = dateRange
      ? env.VIDEO_DB.prepare(eventsSql).bind(siteId, dateRange[0], dateRange[1], limit)
      : env.VIDEO_DB.prepare(eventsSql).bind(siteId, limit);

    const { results } = await eventsStmt.all<{
      event_id: string;
      site_id: string;
      cam_id: string;
      cam_name: string;
      trigger_at: string;
      r2_key: string | null;
      meta_json: string | null;
    }>();

    const dailySummary: Record<string, { total: number; known: number; unknown: number }> = {};
    const targetMonth = monthParam || toCstDateStr(nowIsoUtc()).slice(0, 7);
    const monthRange = cstMonthRangeUtc(targetMonth);
    if (monthRange) {
      const { results: monthRows } = await env.VIDEO_DB.prepare(
        `SELECT trigger_at, meta_json
         FROM video_events
         WHERE site_id = ?1 AND source_type = 'night_person_ai'
           AND trigger_at >= ?2 AND trigger_at <= ?3`,
      )
        .bind(siteId, monthRange[0], monthRange[1])
        .all<{ trigger_at: string; meta_json: string | null }>();

      for (const r of monthRows ?? []) {
        const day = toCstDateStr(r.trigger_at);
        if (!dailySummary[day]) dailySummary[day] = { total: 0, known: 0, unknown: 0 };
        dailySummary[day]!.total += 1;
        let isKnown = false;
        try {
          const meta = r.meta_json ? (JSON.parse(r.meta_json) as { recognized_names?: string[] }) : {};
          isKnown = Array.isArray(meta.recognized_names) && meta.recognized_names.length > 0;
        } catch {
          isKnown = false;
        }
        if (isKnown) dailySummary[day]!.known += 1;
        else dailySummary[day]!.unknown += 1;
      }
    }

    const events = (results ?? []).map((row) => {
      let meta: Record<string, unknown> = {};
      try {
        if (row.meta_json) meta = JSON.parse(row.meta_json) as Record<string, unknown>;
      } catch {
        meta = {};
      }
      return {
        event_id: row.event_id,
        cam_id: row.cam_id,
        cam_name: row.cam_name,
        trigger_at: row.trigger_at,
        r2_key: row.r2_key,
        recognized_names: Array.isArray(meta.recognized_names) ? meta.recognized_names : [],
        face_similarity: typeof meta.face_similarity === "number" ? meta.face_similarity : null,
        person_count: typeof meta.person_count === "number" ? meta.person_count : 1,
        max_confidence: typeof meta.max_confidence === "number" ? meta.max_confidence : null,
        frames: Array.isArray(meta.frames) ? meta.frames : [],
      };
    });

    return jsonResponse(
      { site_id: siteId, month: targetMonth, date: dateParam || null, daily_summary: dailySummary, events },
      200,
      env.ALLOWED_ORIGINS,
    );
  }

  if (url.pathname === "/api/internal/faces/upsert" && request.method === "POST") {
    const body = (await request.json()) as {
      person_id: string;
      site_id?: string;
      name: string;
      role?: string;
      status?: "active" | "disabled";
      samples?: Array<{ sample_id: string; r2_key?: string; embedding: number[] }>;
    };

    if (!body.person_id || !body.name) {
      return jsonResponse({ error: "person_id and name are required" }, 400, env.ALLOWED_ORIGINS);
    }

    const targetSite = body.site_id || siteId;
    const now = nowIsoUtc();
    const role = body.role || "staff";
    const status = body.status === "disabled" ? "disabled" : "active";

    await env.VIDEO_DB.prepare(
      `INSERT INTO staff_faces (person_id, site_id, name, role, status, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT(person_id) DO UPDATE SET
         name = excluded.name,
         role = excluded.role,
         status = excluded.status,
         updated_at = excluded.updated_at`,
    )
      .bind(body.person_id, targetSite, body.name, role, status, now, now)
      .run();

    let insertedSamples = 0;
    if (Array.isArray(body.samples) && body.samples.length > 0) {
      const stmts = body.samples
        .filter((s) => s.sample_id && Array.isArray(s.embedding) && s.embedding.length > 0)
        .map((s) =>
          env.VIDEO_DB.prepare(
            `INSERT INTO staff_face_samples (sample_id, person_id, site_id, r2_key, embedding_json, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(sample_id) DO UPDATE SET
               r2_key = excluded.r2_key,
               embedding_json = excluded.embedding_json`,
          ).bind(
            s.sample_id,
            body.person_id,
            targetSite,
            s.r2_key ?? null,
            JSON.stringify(s.embedding),
            now,
          ),
        );
      if (stmts.length > 0) {
        await env.VIDEO_DB.batch(stmts);
        insertedSamples = stmts.length;
      }
    }

    const version = await getSiteFacesVersion(env.VIDEO_DB, targetSite);
    return jsonResponse(
      { ok: true, person_id: body.person_id, inserted_samples: insertedSamples, faces_version: version },
      200,
      env.ALLOWED_ORIGINS,
    );
  }

  // 查询全摄像头人员行动轨迹与门禁记录
  if (url.pathname === "/api/internal/faces/sightings" && request.method === "GET") {
    const targetSite = url.searchParams.get("site_id") || siteId;
    const personName = url.searchParams.get("person_name")?.trim() || "";
    const camId = url.searchParams.get("cam_id")?.trim() || "";
    const eventKind = url.searchParams.get("event_kind")?.trim() || "";
    const dateParam = url.searchParams.get("date")?.trim() || "";
    const fromParam = url.searchParams.get("from")?.trim() || "";
    const toParam = url.searchParams.get("to")?.trim() || "";
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") || "100")));

    let startIso = fromParam;
    let endIso = toParam;
    if (!startIso && !endIso && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      const startMs = Date.parse(`${dateParam}T00:00:00.000+08:00`);
      startIso = new Date(startMs).toISOString();
      endIso = new Date(startMs + 86_400_000).toISOString();
    }

    const conds: string[] = ["site_id = ?"];
    const binds: Array<string | number> = [targetSite];
    if (personName) {
      conds.push("person_name = ?");
      binds.push(personName);
    }
    if (camId) {
      conds.push("cam_id = ?");
      binds.push(camId);
    }
    if (eventKind) {
      conds.push("event_kind = ?");
      binds.push(eventKind);
    }
    if (startIso) {
      conds.push("detected_at >= ?");
      binds.push(startIso);
    }
    if (endIso) {
      conds.push("detected_at < ?");
      binds.push(endIso);
    }
    binds.push(limit);

    const { results } = await env.VIDEO_DB.prepare(
      `SELECT sighting_id, site_id, cam_id, person_id, person_name, similarity, is_known, event_kind, gate_action, r2_key, detected_at
       FROM face_sightings
       WHERE ${conds.join(" AND ")}
       ORDER BY detected_at DESC
       LIMIT ?`,
    )
      .bind(...binds)
      .all();

    return jsonResponse({ site_id: targetSite, sightings: results }, 200, env.ALLOWED_ORIGINS);
  }

  // 上班考勤打卡聚合接口：按北京时间自然日统计每位员工首次/末次识别时间与机位
  if (url.pathname === "/api/internal/faces/attendance" && request.method === "GET") {
    const targetSite = url.searchParams.get("site_id") || siteId;
    const dateParam = url.searchParams.get("date")?.trim() || new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      return jsonResponse({ error: "date must be YYYY-MM-DD" }, 400, env.ALLOWED_ORIGINS);
    }

    const startMs = Date.parse(`${dateParam}T00:00:00.000+08:00`);
    const startIso = new Date(startMs).toISOString();
    const endIso = new Date(startMs + 86_400_000).toISOString();

    const { results } = await env.VIDEO_DB.prepare(
      `SELECT person_id, person_name, cam_id, similarity, event_kind, gate_action, detected_at
       FROM face_sightings
       WHERE site_id = ?1 AND is_known = 1 AND person_name IS NOT NULL
         AND detected_at >= ?2 AND detected_at < ?3
       ORDER BY detected_at ASC`,
    )
      .bind(targetSite, startIso, endIso)
      .all<{
        person_id: string | null;
        person_name: string;
        cam_id: string;
        similarity: number;
        event_kind: string;
        gate_action: string;
        detected_at: string;
      }>();

    const summaryMap = new Map<
      string,
      {
        person_id: string | null;
        person_name: string;
        first_seen_at: string;
        first_cam_id: string;
        last_seen_at: string;
        last_cam_id: string;
        sighting_count: number;
        gate_grants: number;
        cameras_visited: string[];
      }
    >();

    for (const row of results) {
      let entry = summaryMap.get(row.person_name);
      if (!entry) {
        entry = {
          person_id: row.person_id,
          person_name: row.person_name,
          first_seen_at: row.detected_at,
          first_cam_id: row.cam_id,
          last_seen_at: row.detected_at,
          last_cam_id: row.cam_id,
          sighting_count: 0,
          gate_grants: 0,
          cameras_visited: [],
        };
        summaryMap.set(row.person_name, entry);
      }
      entry.last_seen_at = row.detected_at;
      entry.last_cam_id = row.cam_id;
      entry.sighting_count += 1;
      if (row.gate_action === "grant") {
        entry.gate_grants += 1;
      }
      if (!entry.cameras_visited.includes(row.cam_id)) {
        entry.cameras_visited.push(row.cam_id);
      }
    }

    return jsonResponse(
      {
        site_id: targetSite,
        date: dateParam,
        window_utc: { start: startIso, end: endIso },
        records: Array.from(summaryMap.values()),
      },
      200,
      env.ALLOWED_ORIGINS,
    );
  }

  // 一键重新提取所有已有照片样本的人脸特征（升级至 InsightFace 512 维底库时使用）
  if (url.pathname === "/api/internal/faces/reextract-all" && request.method === "POST") {
    const targetSite = url.searchParams.get("site_id") || siteId;
    const { results: samples } = await env.VIDEO_DB.prepare(
      `SELECT sample_id, person_id, r2_key
       FROM staff_face_samples
       WHERE site_id = ?1 AND r2_key IS NOT NULL AND r2_key != ''`,
    )
      .bind(targetSite)
      .all<{ sample_id: string; person_id: string; r2_key: string }>();

    if (samples.length === 0) {
      return jsonResponse({ ok: true, queued: 0 }, 200, env.ALLOWED_ORIGINS);
    }

    const now = nowIsoUtc();
    const expires = new Date(Date.now() + 3600_000).toISOString();
    const stmts: D1PreparedStatement[] = [];
    for (const s of samples) {
      const cmdId = `CMD-FACE-REEXTRACT-${Date.now()}-${s.sample_id}`;
      stmts.push(
        env.VIDEO_DB.prepare(
          `UPDATE staff_face_samples SET status = 'pending', error_message = NULL WHERE sample_id = ?1 AND site_id = ?2`,
        ).bind(s.sample_id, targetSite),
      );
      stmts.push(
        env.VIDEO_DB.prepare(
          `INSERT OR IGNORE INTO agent_commands (cmd_id, site_id, cam_id, action, payload_json, status, expires_at, created_at)
           VALUES (?1, ?2, 'SYSTEM', 'extract_face', ?3, 'pending', ?4, ?5)`,
        ).bind(
          cmdId,
          targetSite,
          JSON.stringify({ sample_id: s.sample_id, person_id: s.person_id, r2_key: s.r2_key }),
          expires,
          now,
        ),
      );
    }
    await env.VIDEO_DB.batch(stmts);
    return jsonResponse({ ok: true, queued: samples.length }, 200, env.ALLOWED_ORIGINS);
  }

  return jsonResponse({ error: "Not Found" }, 404, env.ALLOWED_ORIGINS);
}

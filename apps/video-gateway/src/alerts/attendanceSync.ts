import { type Env, nowIsoUtc, resolveSecret } from "../types";
import { fetchFeishuTenantToken } from "./channels";
import { getAlertState, upsertAlertState } from "./healthCheck";

const PUSH_THROTTLE_MS = 15 * 60 * 1000; // 15 分钟节流：避免走动反复刷爆飞书打卡流水

export interface AttendanceSightingInput {
  siteId: string;
  camId: string;
  camName: string;
  personId: string | null;
  personName: string | null;
  similarity: number;
  detectedAtUtc: string;
}

/** 通过群机器人 Webhook 发送考勤异常/补卡提醒卡片 */
export async function sendAttendanceAlertBot(
  env: Env,
  title: string,
  markdownLines: string[],
  template: "red" | "orange" | "blue" = "orange",
): Promise<boolean> {
  const webhookUrl = (env.ATTENDANCE_ALERT_WEBHOOK_URL || env.FEISHU_WEBHOOK_URL || "").trim();
  if (!webhookUrl) return false;

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template,
            title: { tag: "plain_text", content: title },
          },
          elements: [
            { tag: "markdown", content: markdownLines.join("\n") },
          ],
        },
      }),
      signal: AbortSignal.timeout(4000),
    });
    return res.ok;
  } catch (err) {
    console.warn("sendAttendanceAlertBot failed:", err);
    return false;
  }
}

/**
 * 将摄像头识别到的指定考勤人员（attendance_enabled=1）自动写入飞书官方考勤打卡流水。
 * 采用 15 分钟节流写入，兼顾上下班与夜间加班记录完整性，同时防止流水爆炸。
 */
export async function syncSightingsToFeishuAttendance(
  env: Env,
  siteId: string,
  items: AttendanceSightingInput[],
): Promise<void> {
  const candidates = items.filter((it) => Boolean(it.personId && it.personName));
  if (candidates.length === 0) return;

  const appId = env.FEISHU_APP_ID?.trim();
  const appSecret = await resolveSecret(env.FEISHU_APP_SECRET);
  if (!appId || !appSecret) return;

  const { results: enabledRows } = await env.VIDEO_DB.prepare(
    `SELECT f.person_id AS open_id, u.user_id AS feishu_user_id, u.name
     FROM staff_faces f
     INNER JOIN org_users u ON u.open_id = f.person_id
     WHERE f.site_id = ?1
       AND f.attendance_enabled = 1
       AND COALESCE(f.status, 'active') = 'active'
       AND u.is_active = 1
       AND u.is_resigned = 0
       AND u.user_id IS NOT NULL
       AND u.user_id != ''`,
  )
    .bind(siteId)
    .all<{ open_id: string; feishu_user_id: string; name: string }>();

  if (!enabledRows || enabledRows.length === 0) return;
  const enabledMap = new Map(enabledRows.map((r) => [r.open_id, r]));

  const throttleCutoff = new Date(Date.now() - PUSH_THROTTLE_MS).toISOString();
  const now = nowIsoUtc();
  const toPush: Array<{
    item: AttendanceSightingInput;
    feishuUserId: string;
    checkTimeSec: number;
  }> = [];

  // 同批去重：每人每批最多取 1 条
  const seenOpenIds = new Set<string>();
  for (const item of candidates) {
    const openId = item.personId!;
    if (seenOpenIds.has(openId)) continue;
    const cfg = enabledMap.get(openId);
    if (!cfg) continue;

    const recent = await env.VIDEO_DB.prepare(
      `SELECT id FROM attendance_push_logs
       WHERE open_id = ?1 AND status = 'ok' AND created_at >= ?2
       LIMIT 1`,
    )
      .bind(openId, throttleCutoff)
      .first<{ id: number }>();

    if (recent) continue;
    const ms = Date.parse(item.detectedAtUtc);
    if (!Number.isFinite(ms)) continue;
    seenOpenIds.add(openId);
    toPush.push({
      item,
      feishuUserId: cfg.feishu_user_id,
      checkTimeSec: Math.floor(ms / 1000),
    });
  }

  if (toPush.length === 0) return;

  try {
    const token = await fetchFeishuTenantToken(appId, appSecret);
    const flowRecords = toPush.map((p) => ({
      user_id: p.feishuUserId,
      creator_id: p.feishuUserId,
      location_name: p.item.camName || p.item.camId,
      check_time: String(p.checkTimeSec),
      comment: `摄像头无感刷脸自动打卡（相似度 ${Math.round(p.item.similarity * 100)}%）`,
      is_field: false,
    }));

    const res = await fetch(
      "https://open.feishu.cn/open-apis/attendance/v1/user_flows/batch_create?employee_type=employee_id",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ flow_records: flowRecords }),
      },
    );
    const respText = await res.text();
    let ok = res.ok;
    let errMsg: string | null = null;
    try {
      const parsed = JSON.parse(respText) as { code?: number; msg?: string };
      if ((parsed.code ?? 0) !== 0) {
        ok = false;
        errMsg = `Feishu code ${parsed.code}: ${parsed.msg ?? respText}`;
      }
    } catch {
      if (!res.ok) errMsg = `HTTP ${res.status}: ${respText}`;
    }

    const stmts = toPush.map((p) =>
      env.VIDEO_DB.prepare(
        `INSERT INTO attendance_push_logs
           (site_id, open_id, feishu_user_id, person_name, cam_id, check_time_sec, status, error_message, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
      ).bind(
        siteId,
        p.item.personId!,
        p.feishuUserId,
        p.item.personName!,
        p.item.camId,
        p.checkTimeSec,
        ok ? "ok" : "failed",
        errMsg,
        now,
      ),
    );
    await env.VIDEO_DB.batch(stmts);

    if (!ok) {
      const names = toPush.map((p) => p.item.personName).join("、");
      await sendAttendanceAlertBot(
        env,
        "⚠️ 摄像头刷脸写入飞书考勤失败",
        [
          `系统已捕捉到 **${names}** 的刷脸画面，但自动写入飞书考勤接口报错：`,
          `- **原因**：${errMsg ?? "未知错误"}`,
          `- **建议**：请相关员工本次手动在飞书补打卡一次。`,
        ],
        "red",
      );
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await sendAttendanceAlertBot(
      env,
      "⚠️ 摄像头刷脸同步飞书考勤异常",
      [
        `尝试同步 **${toPush.map((p) => p.item.personName).join("、")}** 的考勤打卡时发生异常：`,
        `- **原因**：${errMsg}`,
        `- **建议**：请相关员工本次手动在飞书补打卡一次。`,
      ],
      "red",
    );
  }
}

/**
 * 定时考勤兜底巡检（每 2 分钟随 Cron 触发）：
 * 1. 上下班关键窗口若工控机离线或正门摄像头停滞，立即群提醒改用飞书手动打卡。
 * 2. 上午 07:15 / 下午 14:15 后若仍未捕获考勤员工人脸，发一次温和补卡提醒。
 */
export async function runAttendanceGuardCheck(env: Env): Promise<void> {
  const siteId = env.DEFAULT_SITE_ID || "guangming-01";
  const { results: staffRows } = await env.VIDEO_DB.prepare(
    `SELECT f.person_id AS open_id, u.name
     FROM staff_faces f
     INNER JOIN org_users u ON u.open_id = f.person_id
     WHERE f.site_id = ?1
       AND f.attendance_enabled = 1
       AND COALESCE(f.status, 'active') = 'active'
       AND u.is_active = 1
       AND u.is_resigned = 0`,
  )
    .bind(siteId)
    .all<{ open_id: string; name: string }>();

  if (!staffRows || staffRows.length === 0) return;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const cst = new Date(nowMs + 8 * 3600 * 1000);
  const dateStr = cst.toISOString().slice(0, 10);
  const minsOfDay = cst.getUTCHours() * 60 + cst.getUTCMinutes();

  // 关键上下班窗口（06:50~07:20, 11:25~11:45, 13:50~14:20, 17:25~17:45）检查设备健康
  const inKeyWindow =
    (minsOfDay >= 6 * 60 + 50 && minsOfDay <= 7 * 60 + 20) ||
    (minsOfDay >= 11 * 60 + 25 && minsOfDay <= 11 * 60 + 45) ||
    (minsOfDay >= 13 * 60 + 50 && minsOfDay <= 14 * 60 + 20) ||
    (minsOfDay >= 17 * 60 + 25 && minsOfDay <= 17 * 60 + 45);

  if (inKeyWindow) {
    const staleCutoff = new Date(nowMs - 5 * 60 * 1000).toISOString();
    const { results: cams } = await env.VIDEO_DB.prepare(
      `SELECT cam_id, name, online_status, last_seen_at FROM cameras WHERE site_id = ?1 AND stream_mode != 'disabled'`,
    )
      .bind(siteId)
      .all<{ cam_id: string; name: string; online_status: string; last_seen_at: string | null }>();

    const activeCams = cams ?? [];
    const anyOnline = activeCams.some((c) => c.last_seen_at && c.last_seen_at >= staleCutoff);
    const gateCam = activeCams.find((c) => c.cam_id === "B3-CAM-GATE-OUT-01");
    const gateDown = gateCam ? gateCam.online_status !== "online" : false;

    if (!anyOnline || gateDown) {
      const alertKey = `attendance_device_fault:${siteId}`;
      const prev = await getAlertState(env.VIDEO_DB, alertKey);
      const lastSentMs = prev?.last_notified_at ? Date.parse(prev.last_notified_at) : 0;
      if (!lastSentMs || (nowMs - lastSentMs) >= 30 * 60 * 1000) {
        const names = staffRows.map((s) => s.name).join("、");
        const reason = !anyOnline
          ? "工控机心跳中断（可能断电或断网）"
          : "正门厅摄像头离线或异常";
        const sent = await sendAttendanceAlertBot(
          env,
          "🚨 考勤设备异常：请手动在飞书补打卡",
          [
            `当前正值上下班打卡时段，系统检测到 **${reason}**，摄像头可能无法自动记录考勤。`,
            `- **提醒人员**：${names}`,
            `- **处理方式**：请直接在飞书手机端「考勤打卡」手动打卡一次，以免影响工时统计。`,
          ],
          "red",
        );
        if (sent) {
          await upsertAlertState(env.VIDEO_DB, {
            alertKey,
            siteId,
            alertType: "attendance_device_fault",
            status: "firing",
            lastTriggeredAt: nowIso,
            lastNotifiedAt: nowIso,
            lastResolvedAt: null,
            lastMessage: reason,
            updatedAt: nowIso,
          });
        }
      }
    }
  }

  // 上午 07:15~07:25 与下午 14:15~14:25 检查是否有人漏识别
  const shiftCheck: { tag: "am" | "pm"; label: string; sinceIso: string } | null =
    minsOfDay >= 7 * 60 + 15 && minsOfDay <= 7 * 60 + 25
      ? {
          tag: "am",
          label: "上午 (07:00)",
          sinceIso: new Date(Date.parse(`${dateStr}T04:00:00.000+08:00`)).toISOString(),
        }
      : minsOfDay >= 14 * 60 + 15 && minsOfDay <= 14 * 60 + 25
        ? {
            tag: "pm",
            label: "下午 (14:00)",
            sinceIso: new Date(Date.parse(`${dateStr}T13:00:00.000+08:00`)).toISOString(),
          }
        : null;

  if (shiftCheck) {
    const missingNames: string[] = [];
    for (const s of staffRows) {
      const seen = await env.VIDEO_DB.prepare(
        `SELECT sighting_id FROM face_sightings
         WHERE site_id = ?1 AND person_id = ?2 AND detected_at >= ?3
         LIMIT 1`,
      )
        .bind(siteId, s.open_id, shiftCheck.sinceIso)
        .first<{ sighting_id: string }>();

      if (seen) continue;
      const missKey = `attendance_missing:${siteId}:${shiftCheck.tag}:${dateStr}:${s.open_id}`;
      const prev = await getAlertState(env.VIDEO_DB, missKey);
      if (prev?.status === "firing") continue;
      missingNames.push(s.name);
      await upsertAlertState(env.VIDEO_DB, {
        alertKey: missKey,
        siteId,
        alertType: "attendance_missing",
        status: "firing",
        lastTriggeredAt: nowIso,
        lastNotifiedAt: nowIso,
        lastResolvedAt: null,
        lastMessage: "no face sighting yet",
        updatedAt: nowIso,
      });
    }

    if (missingNames.length > 0) {
      await sendAttendanceAlertBot(
        env,
        `⏰ ${shiftCheck.label} 暂未检测到刷脸记录`,
        [
          `截至目前，摄像头暂未捕捉到 **${missingNames.join("、")}** 的人脸记录。`,
          `- 如果您已在基地工作，请在门口正视摄像头露个脸，或在飞书上手动补打卡一次；如今日休息/请假可忽略本提示。`,
        ],
        "orange",
      );
    }
  }
}

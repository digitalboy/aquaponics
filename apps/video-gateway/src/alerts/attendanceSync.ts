import { type Env, nowIsoUtc, resolveSecret } from "../types";
import { fetchFeishuTenantToken } from "./channels";
import { ensureFactoryCalendarDay, formatCalendarDayBadge, maybeNightlyCalendarSync } from "./factoryCalendar";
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

/** 通过群机器人 Webhook 发送 JSON 2.0 交互式卡片（支持原生 table 表格组件） */
async function sendAttendanceV2Card(
  env: Env,
  card: Record<string, unknown>,
): Promise<boolean> {
  const webhookUrl = (env.ATTENDANCE_ALERT_WEBHOOK_URL || env.FEISHU_WEBHOOK_URL || "").trim();
  if (!webhookUrl) return false;
  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ msg_type: "interactive", card }),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch (err) {
    console.warn("sendAttendanceV2Card failed:", err);
    return false;
  }
}

interface SightingRow {
  person_id: string;
  person_name: string;
  cam_id: string;
  detected_at: string;
}

interface DaySummary {
  dateStr: string;
  weekdayLabel: string;
  amIn: string | null;
  amInLate: boolean;
  amOut: string | null;
  amOutEarly: boolean;
  pmIn: string | null;
  pmInLate: boolean;
  pmOut: string | null;
  pmOutEarly: boolean;
  latestTime: string | null;
  latestCam: string | null;
  overtimeRanges: string[];
  estimatedOvertimeHours: number;
  hasRecords: boolean;
}

const WEEKDAY_CN = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const SESSION_MAX_GAP_MS = 60 * 60 * 1000; // 超过 60 分钟无人识别视为分段休息/回家
const MIN_OVERTIME_SESSION_MS = 15 * 60 * 1000; // 孤立路过 <15 分钟不计为加班

function toCstInfo(isoUtc: string): { dateStr: string; hhmm: string; minsOfDay: number; ms: number } {
  const ms = Date.parse(isoUtc);
  const cst = new Date(ms + 8 * 3600 * 1000);
  const h = cst.getUTCHours();
  const m = cst.getUTCMinutes();
  const hhmm = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  const dateStr = cst.toISOString().slice(0, 10);
  return { dateStr, hhmm, minsOfDay: h * 60 + m, ms };
}

function formatCstHhmm(utcMs: number, isDayEnd = false, dayEndMs = 0): string {
  if (isDayEnd && utcMs === dayEndMs) return "24:00";
  const cst = new Date(utcMs + 8 * 3600 * 1000);
  return `${String(cst.getUTCHours()).padStart(2, "0")}:${String(cst.getUTCMinutes()).padStart(2, "0")}`;
}

/**
 * 将单个员工的跨天原始识别流按 60 分钟空档合并为连续在岗会话，
 * 再以午夜 00:00 (UTC+8) 为界切分到各个自然日，分别提取「00:00~04:30 凌晨加班」与「17:30~24:00 晚间加班」。
 */
function buildDailySummaries(
  allRecords: SightingRow[],
  targetDates: string[],
  camNameMap: Map<string, string>,
): Map<string, DaySummary> {
  const sorted = [...allRecords]
    .map((r) => ({ ...r, info: toCstInfo(r.detected_at) }))
    .filter((r) => Number.isFinite(r.info.ms))
    .sort((a, b) => a.info.ms - b.info.ms);

  // 1. 先跨天合并连续在岗会话
  const sessions: Array<{ startMs: number; endMs: number }> = [];
  for (const r of sorted) {
    const t = r.info.ms;
    const last = sessions[sessions.length - 1];
    if (!last || (t - last.endMs) > SESSION_MAX_GAP_MS) {
      sessions.push({ startMs: t, endMs: t });
    } else {
      last.endMs = t;
    }
  }

  // 2. 按自然日 (00:00~24:00 UTC+8) 分桶记录与计算加班切片
  const recordsByDay = new Map<string, typeof sorted>();
  for (const r of sorted) {
    const list = recordsByDay.get(r.info.dateStr) ?? [];
    list.push(r);
    recordsByDay.set(r.info.dateStr, list);
  }

  const result = new Map<string, DaySummary>();
  for (const dateStr of targetDates) {
    const dMs = Date.parse(`${dateStr}T00:00:00.000Z`);
    const weekdayLabel = WEEKDAY_CN[new Date(dMs).getUTCDay()] ?? "";
    const dayStartMs = Date.parse(`${dateStr}T00:00:00.000+08:00`);
    const dayEndMs = dayStartMs + 86_400_000;
    const earlyEndMs = dayStartMs + 4.5 * 3600_000; // 04:30
    const workEndMs = dayStartMs + 17.5 * 3600_000; // 17:30
    const eveningThresholdMs = dayStartMs + 17.75 * 3600_000; // 17:45

    const dayRecs = recordsByDay.get(dateStr) ?? [];

    let amIn: { hhmm: string; mins: number } | null = null;
    let amOutWin: { hhmm: string; mins: number } | null = null;
    let amOutAfter: { hhmm: string; mins: number } | null = null;
    let amOutEarlyCand: { hhmm: string; mins: number } | null = null;
    let pmIn: { hhmm: string; mins: number } | null = null;
    let pmOutWin: { hhmm: string; mins: number } | null = null;
    let pmOutAfter: { hhmm: string; mins: number } | null = null;
    let pmOutEarlyCand: { hhmm: string; mins: number } | null = null;
    let latest: { hhmm: string; mins: number; camId: string } | null = null;

    for (const r of dayRecs) {
      const m = r.info.minsOfDay;
      // 00:00~04:30 归为凌晨在厂，不污染当天上午上班打卡
      if (m >= 4 * 60 + 30 && m <= 11 * 60 + 20) {
        if (!amIn || m < amIn.mins) amIn = { hhmm: r.info.hhmm, mins: m };
      }
      // 经验教训：优先锁定标准下班窗口（11:30±10m → 11:20~11:40），防止被午间路过或晚间返厂记录覆盖
      if (m >= 11 * 60 + 20 && m <= 11 * 60 + 40) {
        if (!amOutWin || m > amOutWin.mins) amOutWin = { hhmm: r.info.hhmm, mins: m };
      } else if (m > 11 * 60 + 40 && m <= 13 * 60) {
        if (!amOutAfter || m < amOutAfter.mins) amOutAfter = { hhmm: r.info.hhmm, mins: m };
      } else if (m >= 11 * 60 && m < 11 * 60 + 20) {
        if (!amOutEarlyCand || m > amOutEarlyCand.mins) amOutEarlyCand = { hhmm: r.info.hhmm, mins: m };
      }
      if (m >= 13 * 60 && m <= 17 * 60 + 20) {
        if (!pmIn || m < pmIn.mins) pmIn = { hhmm: r.info.hhmm, mins: m };
      }
      // 优先锁定下午标准下班窗口（17:30±10m → 17:20~17:40），不被 18:20 后返厂在厂记录覆盖
      if (m >= 17 * 60 + 20 && m <= 17 * 60 + 40) {
        if (!pmOutWin || m > pmOutWin.mins) pmOutWin = { hhmm: r.info.hhmm, mins: m };
      } else if (m > 17 * 60 + 40 && m <= 19 * 60) {
        if (!pmOutAfter || m < pmOutAfter.mins) pmOutAfter = { hhmm: r.info.hhmm, mins: m };
      } else if (m >= 17 * 60 && m < 17 * 60 + 20) {
        if (!pmOutEarlyCand || m > pmOutEarlyCand.mins) pmOutEarlyCand = { hhmm: r.info.hhmm, mins: m };
      }
      if (!latest || m >= latest.mins) {
        latest = { hhmm: r.info.hhmm, mins: m, camId: r.cam_id };
      }
    }

    const amOut = amOutWin ?? amOutAfter ?? amOutEarlyCand;
    let pmOut = pmOutWin ?? pmOutAfter ?? pmOutEarlyCand;

    // 计算当天在「00:00~04:30 凌晨段」与「17:30~24:00 晚间段」的加班切片
    let overtimeMs = 0;
    const overtimeRanges: string[] = [];
    for (const sess of sessions) {
      if (sess.endMs <= dayStartMs || sess.startMs >= dayEndMs) continue;
      // 孤立短时路过（整段会话 <15 分钟且未跨夜）不计入加班
      const rawSessMs = sess.endMs - sess.startMs;
      if (rawSessMs < MIN_OVERTIME_SESSION_MS && sess.startMs >= dayStartMs && sess.endMs <= dayEndMs) {
        continue;
      }

      // 1) 凌晨段 (00:00 ~ 04:30)
      const eStart = Math.max(sess.startMs, dayStartMs);
      const eEnd = Math.min(sess.endMs, earlyEndMs);
      if (eEnd > eStart && (eEnd - eStart >= MIN_OVERTIME_SESSION_MS || sess.startMs < dayStartMs)) {
        overtimeMs += eEnd - eStart;
        overtimeRanges.push(`${formatCstHhmm(eStart)}~${formatCstHhmm(eEnd)}`);
      }

      // 2) 晚间段 (17:30 ~ 24:00，需结束时间晚于 17:45 才算加班)
      const nStart = Math.max(sess.startMs, workEndMs);
      const nEnd = Math.min(sess.endMs, dayEndMs);
      if (nEnd > nStart && nEnd > eveningThresholdMs && (nEnd - nStart >= MIN_OVERTIME_SESSION_MS || sess.endMs > dayEndMs)) {
        overtimeMs += nEnd - nStart;
        overtimeRanges.push(`${formatCstHhmm(nStart)}~${formatCstHhmm(nEnd, true, dayEndMs)}`);
        // 若晚间连续干到 17:30 以后但 17:00~19:00 恰好没抓到，补充标记下午正常下班
        if (!pmOut && sess.startMs <= workEndMs) {
          pmOut = { hhmm: "17:30+", mins: 17 * 60 + 30 };
        }
      }
    }

    const estimatedOvertimeHours = Math.round((overtimeMs / 3600_000) * 10) / 10;
    const hasRecords = dayRecs.length > 0 || overtimeMs > 0;

    result.set(dateStr, {
      dateStr,
      weekdayLabel,
      amIn: amIn?.hhmm ?? null,
      amInLate: Boolean(amIn && amIn.mins > 7 * 60 + 10),
      amOut: amOut?.hhmm ?? null,
      // 上下班统一采用 ±10 分钟弹性窗口（11:30±10m → 11:20 前算早退；17:30±10m → 17:20 前算早退）
      amOutEarly: Boolean(amOut && amOut.mins < 11 * 60 + 20),
      pmIn: pmIn?.hhmm ?? null,
      pmInLate: Boolean(pmIn && pmIn.mins > 14 * 60 + 10),
      pmOut: pmOut?.hhmm ?? null,
      pmOutEarly: Boolean(pmOut && pmOut.mins < 17 * 60 + 20),
      latestTime: latest?.hhmm ?? (overtimeMs > 0 ? "24:00" : null),
      latestCam: latest ? (camNameMap.get(latest.camId) ?? latest.camId) : null,
      overtimeRanges,
      estimatedOvertimeHours,
      hasRecords,
    });
  }
  return result;
}

/** 每天 21:00 推送两位员工当日上下班时间与最晚轨迹日报 */
async function maybeSendDailyAttendanceReport(
  env: Env,
  siteId: string,
  staffRows: Array<{ open_id: string; name: string }>,
  dateStr: string,
  minsOfDay: number,
  nowIso: string,
): Promise<void> {
  if (minsOfDay < 21 * 60 || minsOfDay > 21 * 60 + 10) return;

  const reportKey = `attendance_daily_report:${siteId}:${dateStr}`;
  const prev = await getAlertState(env.VIDEO_DB, reportKey);
  if (prev?.status === "firing") return;

  // 多往前拉 2 小时以完整合并跨越 00:00 的凌晨加班会话
  const queryStartIso = new Date(Date.parse(`${dateStr}T00:00:00.000+08:00`) - 2 * 3600_000).toISOString();
  const [{ results: sightingRows }, { results: camRows }] = await Promise.all([
    env.VIDEO_DB.prepare(
      `SELECT person_id, person_name, cam_id, detected_at
       FROM face_sightings
       WHERE site_id = ?1 AND is_known = 1 AND person_id IS NOT NULL AND detected_at >= ?2
       ORDER BY detected_at ASC`,
    )
      .bind(siteId, queryStartIso)
      .all<SightingRow>(),
    env.VIDEO_DB.prepare(`SELECT cam_id, name FROM cameras WHERE site_id = ?1`)
      .bind(siteId)
      .all<{ cam_id: string; name: string }>(),
  ]);

  const camMap = new Map((camRows ?? []).map((c) => [c.cam_id, c.name]));
  const byPerson = new Map<string, SightingRow[]>();
  for (const r of sightingRows ?? []) {
    const list = byPerson.get(r.person_id) ?? [];
    list.push(r);
    byPerson.set(r.person_id, list);
  }

  const calDay = await ensureFactoryCalendarDay(env.VIDEO_DB, dateStr);
  const lines: string[] = [
    `以下为 **${dateStr}（${formatCalendarDayBadge(calDay)}）** 截至 **21:00** 全摄像头人脸识别考勤汇总（按午夜 00:00 切分自然日；上下班基准：` +
      `上午 \`07:00±10m / 11:30±10m\`，下午 \`14:00±10m / 17:30±10m\`）：\n`,
  ];

  for (const s of staffRows) {
    const summary = buildDailySummaries(byPerson.get(s.open_id) ?? [], [dateStr], camMap).get(dateStr)!;
    if (!summary.hasRecords) {
      lines.push(`**👤 ${s.name}**：今日截至 21:00 未捕捉到识别记录（可能休息或请假）\n`);
      continue;
    }
    const amInTxt = summary.amIn ? `${summary.amIn}${summary.amInLate ? " (迟到)" : ""}` : "未记录";
    const amOutTxt = summary.amOut ? `${summary.amOut}${summary.amOutEarly ? " (早退)" : ""}` : "未记录";
    const pmInTxt = summary.pmIn ? `${summary.pmIn}${summary.pmInLate ? " (迟到)" : ""}` : "未记录";
    const pmOutTxt = summary.pmOut ? `${summary.pmOut}${summary.pmOutEarly ? " (早退)" : ""}` : "未记录";
    const otTxt = summary.estimatedOvertimeHours > 0
      ? ` · 17:30后在厂 **${summary.estimatedOvertimeHours}h** (${summary.overtimeRanges.join(", ")})`
      : "";

    lines.push(
      `**👤 ${s.name}**\n` +
        `- 上午：到 \`${amInTxt}\` ｜ 离 \`${amOutTxt}\`\n` +
        `- 下午：到 \`${pmInTxt}\` ｜ 离 \`${pmOutTxt}\`\n` +
        `- 最晚轨迹：\`${summary.latestTime ?? "-"}\`（${summary.latestCam ?? "-"} 离厂）${otTxt}\n`,
    );
  }

  const sent = await sendAttendanceAlertBot(env, `📋 今日考勤日报 (${dateStr} 21:00)`, lines, "blue");
  if (sent) {
    await upsertAlertState(env.VIDEO_DB, {
      alertKey: reportKey,
      siteId,
      alertType: "attendance_daily_report",
      status: "firing",
      lastTriggeredAt: nowIso,
      lastNotifiedAt: nowIso,
      lastResolvedAt: null,
      lastMessage: `daily report sent for ${dateStr}`,
      updatedAt: nowIso,
    });
  }
}

/** 每周日 22:00 推送本周（周一至周日）考勤与预估加班统计表格 */
async function maybeSendWeeklyAttendanceReport(
  env: Env,
  siteId: string,
  staffRows: Array<{ open_id: string; name: string }>,
  sundayDateStr: string,
  cstWeekday: number,
  minsOfDay: number,
  nowIso: string,
): Promise<void> {
  if (cstWeekday !== 0 || minsOfDay < 22 * 60 || minsOfDay > 22 * 60 + 10) return;

  const reportKey = `attendance_weekly_report:${siteId}:${sundayDateStr}`;
  const prev = await getAlertState(env.VIDEO_DB, reportKey);
  if (prev?.status === "firing") return;

  const sundayMs = Date.parse(`${sundayDateStr}T00:00:00.000Z`);
  const weekDates: string[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    weekDates.push(new Date(sundayMs + offset * 86_400_000).toISOString().slice(0, 10));
  }
  const mondayDateStr = weekDates[0]!;
  // 多往前拉 2 小时以合并跨周日晚间的连续工作会话
  const queryStartIso = new Date(Date.parse(`${mondayDateStr}T00:00:00.000+08:00`) - 2 * 3600_000).toISOString();

  const [{ results: sightingRows }, { results: camRows }] = await Promise.all([
    env.VIDEO_DB.prepare(
      `SELECT person_id, person_name, cam_id, detected_at
       FROM face_sightings
       WHERE site_id = ?1 AND is_known = 1 AND person_id IS NOT NULL AND detected_at >= ?2
       ORDER BY detected_at ASC`,
    )
      .bind(siteId, queryStartIso)
      .all<SightingRow>(),
    env.VIDEO_DB.prepare(`SELECT cam_id, name FROM cameras WHERE site_id = ?1`)
      .bind(siteId)
      .all<{ cam_id: string; name: string }>(),
  ]);

  const camMap = new Map((camRows ?? []).map((c) => [c.cam_id, c.name]));
  const byPerson = new Map<string, SightingRow[]>();
  for (const r of sightingRows ?? []) {
    const list = byPerson.get(r.person_id) ?? [];
    list.push(r);
    byPerson.set(r.person_id, list);
  }

  const elements: Array<Record<string, unknown>> = [
    {
      tag: "markdown",
      content:
        `统计周期：**${mondayDateStr}（周一）至 ${sundayDateStr}（周日）**（按午夜 00:00 切分自然日）\n` +
        `> 注：预估加班按「60分钟空档合并连续在岗时段，剔除休息/回家空档，统计凌晨 00:00~04:30 与晚间 17:30~24:00」，供主管核对参考，最终以飞书考勤审批为准。`,
    },
  ];

  for (const s of staffRows) {
    let workDays = 0;
    let totalOvertime = 0;
    const rows: Array<Record<string, string>> = [];
    const daySummaries = buildDailySummaries(byPerson.get(s.open_id) ?? [], weekDates, camMap);

    for (const dStr of weekDates) {
      const sum = daySummaries.get(dStr)!;
      if (sum.hasRecords) workDays += 1;
      totalOvertime += sum.estimatedOvertimeHours;

      const amTxt = sum.amIn || sum.amOut
        ? `${sum.amIn ?? "-"}${sum.amInLate ? "(迟)" : ""} / ${sum.amOut ?? "-"}${sum.amOutEarly ? "(早)" : ""}`
        : "无记录";
      const pmTxt = sum.pmIn || sum.pmOut
        ? `${sum.pmIn ?? "-"}${sum.pmInLate ? "(迟)" : ""} / ${sum.pmOut ?? "-"}${sum.pmOutEarly ? "(早)" : ""}`
        : "无记录";
      const otCell = sum.estimatedOvertimeHours > 0
        ? `${sum.estimatedOvertimeHours}h (${sum.overtimeRanges.join(",")})`
        : "-";
      rows.push({
        day: `${dStr.slice(5)} ${sum.weekdayLabel}`,
        am: amTxt,
        pm: pmTxt,
        latest: sum.latestTime ? `${sum.latestTime} (${sum.latestCam ?? ""})` : "-",
        overtime: otCell,
      });
    }

    totalOvertime = Math.round(totalOvertime * 10) / 10;
    elements.push({
      tag: "markdown",
      content: `**👤 ${s.name}**（本周出勤 **${workDays}** 天 ｜ 累计预估加班 **${totalOvertime} 小时**）`,
    });
    elements.push({
      tag: "table",
      page_size: 7,
      row_height: "low",
      freeze_first_column: true,
      header_style: {
        text_align: "left",
        text_size: "normal",
        background_style: "grey",
      },
      columns: [
        { name: "day", display_name: "日期", width: "95px" },
        { name: "am", display_name: "上午 (到/离)", width: "130px" },
        { name: "pm", display_name: "下午 (到/离)", width: "130px" },
        { name: "latest", display_name: "最晚轨迹", width: "130px" },
        { name: "overtime", display_name: "预估加班", width: "85px" },
      ],
      rows,
    });
  }

  const card = {
    schema: "2.0",
    header: {
      template: "indigo",
      title: { tag: "plain_text", content: `📊 本周员工考勤与预估加班周报 (${mondayDateStr} ~ ${sundayDateStr})` },
    },
    body: { elements },
  };

  const sent = await sendAttendanceV2Card(env, card);
  if (sent) {
    await upsertAlertState(env.VIDEO_DB, {
      alertKey: reportKey,
      siteId,
      alertType: "attendance_weekly_report",
      status: "firing",
      lastTriggeredAt: nowIso,
      lastNotifiedAt: nowIso,
      lastResolvedAt: null,
      lastMessage: `weekly report sent for ${mondayDateStr}..${sundayDateStr}`,
      updatedAt: nowIso,
    });
  }
}

/**
 * 定时考勤兜底巡检（每 2 分钟随 Cron 触发）：
 * 1. 上下班关键窗口若工控机离线或正门摄像头停滞，立即群提醒改用飞书手动打卡。
 * 2. 上午 07:15 / 下午 14:15 后若仍未捕获考勤员工人脸，发一次温和补卡提醒。
 * 3. 每天 21:00 推送当日上下班时间日报；每周日 22:00 推送本周统计表格。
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
  const cstWeekday = cst.getUTCDay();
  const minsOfDay = cst.getUTCHours() * 60 + cst.getUTCMinutes();

  // 关键上下班窗口（06:50~07:20, 11:20~11:40, 13:50~14:20, 17:20~17:40）检查设备健康
  const inKeyWindow =
    (minsOfDay >= 6 * 60 + 50 && minsOfDay <= 7 * 60 + 20) ||
    (minsOfDay >= 11 * 60 + 20 && minsOfDay <= 11 * 60 + 40) ||
    (minsOfDay >= 13 * 60 + 50 && minsOfDay <= 14 * 60 + 20) ||
    (minsOfDay >= 17 * 60 + 20 && minsOfDay <= 17 * 60 + 40);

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
          sinceIso: new Date(Date.parse(`${dateStr}T04:30:00.000+08:00`)).toISOString(),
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

  await maybeSendDailyAttendanceReport(env, siteId, staffRows, dateStr, minsOfDay, nowIso);
  await maybeSendWeeklyAttendanceReport(env, siteId, staffRows, dateStr, cstWeekday, minsOfDay, nowIso);
  await maybeNightlyCalendarSync(env, siteId, dateStr, minsOfDay, nowMs);
}

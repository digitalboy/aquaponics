import { type Env, nowIsoUtc } from "../types";
import {
  type FactoryCalendarDay,
  ensureFactoryCalendarDay,
  formatCalendarDayBadge,
  maybeNightlyCalendarSync,
} from "./factoryCalendar";
import { getAlertState, upsertAlertState } from "./healthCheck";
import { maybeSendFinanceMonthlyReport } from "./monthlyReport";

export interface AttendanceSightingInput {
  siteId: string;
  camId: string;
  camName: string;
  personId: string | null;
  personName: string | null;
  similarity: number;
  detectedAtUtc: string;
}

export interface CardActionLink {
  text: string;
  url: string;
  type?: "primary" | "default" | "danger";
}

function addDaysToYmd(ymd: string, deltaDays: number): string {
  const ms = Date.parse(`${ymd}T00:00:00.000Z`);
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

export async function sendAttendanceAlertBot(
  env: Env,
  title: string,
  markdownLines: string[],
  template: "red" | "orange" | "blue" | "green" = "orange",
  actions?: CardActionLink[],
): Promise<boolean> {
  const webhookUrl = (env.ATTENDANCE_ALERT_WEBHOOK_URL || env.FEISHU_WEBHOOK_URL || "").trim();
  if (!webhookUrl) return false;

  const elements: Array<Record<string, unknown>> = [
    { tag: "markdown", content: markdownLines.join("\n") },
  ];
  if (actions && actions.length > 0) {
    elements.push({
      tag: "action",
      actions: actions.map((a) => ({
        tag: "button",
        text: { tag: "plain_text", content: a.text },
        type: a.type ?? "default",
        url: a.url,
      })),
    });
  }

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
          elements,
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

type PunchType = "am_in" | "am_out" | "pm_in" | "pm_out";

function resolvePunchWindow(minsOfDay: number): { punchType: PunchType; label: string } | null {
  if (minsOfDay >= 4 * 60 + 30 && minsOfDay <= 11 * 60 + 20) {
    return { punchType: "am_in", label: "上午上班" };
  }
  if (minsOfDay > 11 * 60 + 20 && minsOfDay <= 11 * 60 + 40) {
    return { punchType: "am_out", label: "上午下班" };
  }
  if (minsOfDay >= 13 * 60 && minsOfDay <= 17 * 60 + 20) {
    return { punchType: "pm_in", label: "下午上班" };
  }
  if (minsOfDay > 17 * 60 + 20 && minsOfDay <= 17 * 60 + 40) {
    return { punchType: "pm_out", label: "下午下班" };
  }
  return null;
}

const PUNCH_LABELS: Record<PunchType, string> = {
  am_in: "上午上班",
  am_out: "上午下班",
  pm_in: "下午上班",
  pm_out: "下午下班",
};

async function sendPunchAckCardWithBalance(
  env: Env,
  params: {
    siteId: string;
    openId: string;
    personName: string;
    punchType: PunchType;
    punchAtUtc: string;
    camName: string;
    joinedAt: string | null;
    monthlyRestDays: number | null;
  },
): Promise<boolean> {
  const info = toCstInfo(params.punchAtUtc);
  const label = PUNCH_LABELS[params.punchType];
  const extraLines =
    params.punchType === "pm_out" && params.joinedAt
      ? await buildPunchRestBalanceLines(
          env.VIDEO_DB,
          params.siteId,
          params.openId,
          info.dateStr,
          Number(params.monthlyRestDays ?? 4),
        )
      : [];

  const actions: CardActionLink[] = [];
  if (params.joinedAt) {
    if (params.punchType === "am_out") {
      actions.push({
        text: "📅 申请今天下午休息",
        url: `https://ops.guoshu.dev/rest?personId=${encodeURIComponent(params.openId)}&date=${info.dateStr}&period=pm`,
      });
    } else if (params.punchType === "pm_out") {
      const tomorrowStr = addDaysToYmd(info.dateStr, 1);
      actions.push(
        {
          text: "📅 申请明天上午休息",
          url: `https://ops.guoshu.dev/rest?personId=${encodeURIComponent(params.openId)}&date=${tomorrowStr}&period=am`,
        },
        {
          text: "📅 申请明天全天休息",
          url: `https://ops.guoshu.dev/rest?personId=${encodeURIComponent(params.openId)}&date=${tomorrowStr}&period=full_day`,
        },
      );
    }
  }

  return sendAttendanceAlertBot(
    env,
    `✅ ${params.personName} 已完成${label}打卡`,
    [
      `**${params.personName}** 已经打卡成功。`,
      `- **班次**：${label}`,
      `- **时间**：${info.dateStr} ${info.hhmm}（北京时间）`,
      `- **位置**：${params.camName}`,
      ...extraLines,
    ],
    "green",
    actions,
  );
}

/** 消费 alert_states 中待发送的休息登记/撤销群通知（支持实时唤醒 + 定时兜底） */
export async function flushPendingLeaveAlerts(env: Env): Promise<{ sent: number }> {
  const siteId = env.DEFAULT_SITE_ID || "guangming-01";
  const nowIso = nowIsoUtc();
  const { results: pending } = await env.VIDEO_DB.prepare(
    `SELECT alert_key, last_message
     FROM alert_states
     WHERE site_id = ?1 AND alert_type = 'attendance_leave_notify' AND status = 'firing'`,
  )
    .bind(siteId)
    .all<{ alert_key: string; last_message: string | null }>();

  let sentCount = 0;
  for (const job of pending ?? []) {
    if (!job.last_message) continue;
    let payload: {
      action?: "apply" | "cancel";
      personId?: string;
      personName?: string;
      date?: string;
      period?: string;
      periodLabel?: string;
      hours?: number;
      leaveTypeLabel?: string;
      reason?: string;
      operatorName?: string;
    } | null = null;
    try {
      payload = JSON.parse(job.last_message);
    } catch {
      payload = null;
    }
    if (!payload?.personName || !payload?.date) continue;

    const isCancel = payload.action === "cancel";
    const title = isCancel
      ? `🔄 休息撤销通知：${payload.personName}（${payload.date} ${payload.periodLabel || ""}）`
      : `📅 休息通知：${payload.personName} 已申请 ${payload.date} ${payload.periodLabel || ""}休息`;
    const lines = isCancel
      ? [
          `**${payload.personName}** 原登记的 **${payload.date} ${payload.periodLabel || ""}（${payload.hours ?? 0} 小时）** 休息已撤销，恢复正常排班。`,
          `- **操作人**：${payload.operatorName || payload.personName}`,
        ]
      : [
          `**${payload.personName}** 已申请 **${payload.date} ${payload.periodLabel || ""}（${payload.hours ?? 0} 小时）** ${payload.leaveTypeLabel || "休息"}。`,
          `- **操作人**：${payload.operatorName || payload.personName}`,
          ...(payload.reason ? [`- **备注**：${payload.reason}`] : []),
          `> 请大家注意工作完成与互相协调顶替。`,
        ];

    const actions: CardActionLink[] =
      !isCancel && payload.personId
        ? [
            {
              text: "🔄 取消休息（恢复上班）",
              url: `https://ops.guoshu.dev/rest?personId=${encodeURIComponent(payload.personId)}&date=${payload.date}&period=${encodeURIComponent(payload.period || "full_day")}`,
            },
          ]
        : [];

    const ok = await sendAttendanceAlertBot(env, title, lines, isCancel ? "blue" : "orange", actions);
    if (ok) {
      sentCount += 1;
      await upsertAlertState(env.VIDEO_DB, {
        alertKey: job.alert_key,
        siteId,
        alertType: "attendance_leave_notify",
        status: "ok",
        lastTriggeredAt: nowIso,
        lastNotifiedAt: nowIso,
        lastResolvedAt: nowIso,
        lastMessage: job.last_message,
        updatedAt: nowIso,
      });
    }
  }
  return { sent: sentCount };
}

/** 处理通过 alert_states (alert_type='attendance_resend_punch', status='firing') 触发的单次打卡卡片补发请求 */
async function processPendingResendPunchCards(
  env: Env,
  siteId: string,
  nowIso: string,
): Promise<void> {
  const { results: pending } = await env.VIDEO_DB.prepare(
    `SELECT alert_key, last_message
     FROM alert_states
     WHERE site_id = ?1 AND alert_type = 'attendance_resend_punch' AND status = 'firing'`,
  )
    .bind(siteId)
    .all<{ alert_key: string; last_message: string | null }>();

  for (const job of pending ?? []) {
    const parts = (job.last_message ?? "").split("|");
    const workDate = parts[0]?.trim();
    const personId = parts[1]?.trim();
    const punchType = parts[2]?.trim() as PunchType | undefined;
    if (!workDate || !personId || !punchType || !(punchType in PUNCH_LABELS)) continue;

    const [rec, staff] = await Promise.all([
      env.VIDEO_DB.prepare(
        `SELECT r.punch_at, r.cam_id, c.name AS cam_name
         FROM attendance_records r
         LEFT JOIN cameras c ON c.site_id = r.site_id AND c.cam_id = r.cam_id
         WHERE r.site_id = ?1 AND r.person_id = ?2 AND r.work_date = ?3 AND r.punch_type = ?4
         ORDER BY r.punch_at DESC
         LIMIT 1`,
      )
        .bind(siteId, personId, workDate, punchType)
        .first<{ punch_at: string; cam_id: string | null; cam_name: string | null }>(),
      env.VIDEO_DB.prepare(
        `SELECT name, joined_at, monthly_rest_days
         FROM staff_faces
         WHERE site_id = ?1 AND person_id = ?2
         LIMIT 1`,
      )
        .bind(siteId, personId)
        .first<{ name: string; joined_at: string | null; monthly_rest_days: number | null }>(),
    ]);

    if (!rec || !staff) continue;

    const sent = await sendPunchAckCardWithBalance(env, {
      siteId,
      openId: personId,
      personName: staff.name,
      punchType,
      punchAtUtc: rec.punch_at,
      camName: rec.cam_name || rec.cam_id || "人工补卡",
      joinedAt: staff.joined_at,
      monthlyRestDays: staff.monthly_rest_days,
    });

    if (sent) {
      await upsertAlertState(env.VIDEO_DB, {
        alertKey: job.alert_key,
        siteId,
        alertType: "attendance_resend_punch",
        status: "ok",
        lastTriggeredAt: nowIso,
        lastNotifiedAt: nowIso,
        lastResolvedAt: nowIso,
        lastMessage: `${job.last_message} (resent)`,
        updatedAt: nowIso,
      });
    }
  }
}

/**
 * ============================================================================
 * 【防视频误判核心参数（2026-12-12 复盘经验沉淀，便于后续调优）】
 * 1. 绝不信任单帧低置信度识别：2026-12-11/12 连续发生 4 起 38%~52% 的单帧误判，
 *    导致休息日员工被错误打卡并推送群卡片。
 * 2. 门禁近景相机（GATE-IN / GATE-OUT / BACK-IN）单帧相似度 >= 0.43 可直接确认；
 *    低于 0.43 或远景全景相机（FISH-PAN / HYDRO-PAN 等），必须 10 分钟内累计 >= 2 次
 *    （且每次 >= 0.32）才正式写入打卡，且 punch_at 取窗口内最早一次识别时间，不吃掉早到时间。
 *    2026-12-22 经验教训：原值 0.58 过于保守。实际员工通过正门厅只有 3~5 秒单次抓拍，
 *    edgeface_xxs 在门禁距离下的真实得分集中在 0.40~0.56，导致已通过 N100 多重防误判过滤的
 *    准确识别（如 14:01:51 @ 0.437）仍被丢弃，直到稍后碰巧 10 分钟内路过两次才滞后打卡。
 *    在已完成底库脏样本清理且 N100 边缘侧已启用 det>=0.60/离群抑制/跨人 Margin/请假拦截后，
 *    将门禁单帧直通阈值调至 0.43；0.32~0.42 与远景相机仍保持 10 分钟双帧确认。
 * 3. 已登记当日/该半天休息或请假（attendance_leaves）的员工，禁止直接写入打卡，
 *    交由 autoResolveLeaves 确认其真实连续在厂 >= 30 分钟并消假后再恢复出勤。
 * ============================================================================
 */
const GATE_CAMERA_IDS = new Set([
  "B3-CAM-GATE-IN-01",
  "B3-CAM-GATE-OUT-01",
  "B3-CAM-BACK-IN-01",
]);
const SINGLE_FRAME_HIGH_SIM_GATE = 0.43;
// 2026-12-16 经验教训：边缘侧已启用“清晰正脸强领先通道”(det>=0.70, sim>=0.32, gap>=0.14)，
// 因此云端多帧双确认下限需对齐至 0.32，否则边缘侧连续认出(如 0.35 + 0.36)仍会被云端 0.42 拦截。
const MULTI_FRAME_MIN_SIM = 0.32;
const MULTI_FRAME_WINDOW_MS = 10 * 60_000;
const MULTI_FRAME_MIN_COUNT = 2;
const AUTO_RESOLVE_MIN_SIMILARITY = 0.45;

/**
 * 将摄像头识别到的指定考勤人员（attendance_enabled=1）写入自有 D1 数据库考勤表 attendance_records，
 * 并在上下班关键班次首次识别成功时向群机器人推送“某某某已打卡成功”绿色确认卡片。
 * 已完全脱离飞书官方考勤接口，所有工时/调休均在农业工厂自有数据库中独立运行。
 */
export async function syncSightingsToFeishuAttendance(
  env: Env,
  siteId: string,
  items: AttendanceSightingInput[],
): Promise<void> {
  const candidates = items.filter((it) => Boolean(it.personId && it.personName));
  if (candidates.length === 0) return;

  const { results: enabledRows } = await env.VIDEO_DB.prepare(
    `SELECT person_id AS open_id, name, joined_at, monthly_rest_days
     FROM staff_faces
     WHERE site_id = ?1
       AND attendance_enabled = 1
       AND COALESCE(status, 'active') = 'active'`,
  )
    .bind(siteId)
    .all<{ open_id: string; name: string; joined_at: string | null; monthly_rest_days: number | null }>();

  if (!enabledRows || enabledRows.length === 0) return;
  const enabledMap = new Map(enabledRows.map((r) => [r.open_id, r]));

  const now = nowIsoUtc();
  const seenKeys = new Set<string>();

  for (const item of candidates) {
    const openId = item.personId!;
    const cfg = enabledMap.get(openId);
    if (!cfg) continue;

    const ms = Date.parse(item.detectedAtUtc);
    if (!Number.isFinite(ms)) continue;
    const info = toCstInfo(item.detectedAtUtc);
    const win = resolvePunchWindow(info.minsOfDay);
    if (!win) continue;

    const ackKey = `attendance_punch_ack:${siteId}:${info.dateStr}:${openId}:${win.punchType}`;
    if (seenKeys.has(ackKey)) continue;

    const isOutPunch = win.punchType === "am_out" || win.punchType === "pm_out";
    const isGateCam = GATE_CAMERA_IDS.has(item.camId);
    const recordId = `att_${info.dateStr.replace(/-/g, "")}_${openId.slice(-8)}_${win.punchType}`;

    const prev = await getAlertState(env.VIDEO_DB, ackKey);
    const isAlreadyAcked = prev?.status === "ok";
    if (isAlreadyAcked) {
      // 2026-12-24 经验教训（方案B）：
      // 下班窗口(±10m)若此前已由室内全景（如鱼池全景）或更早的门禁抓拍写入，
      // 当员工后续在门禁相机有更晚的有效离厂识别时，允许静默覆盖更新 punch_at 与 cam_id（不重复发卡片）。
      if (!isOutPunch || !isGateCam) {
        seenKeys.add(ackKey);
        continue;
      }
    }

    // 防误判 1：若员工当前半天/全天已在 attendance_leaves 登记休息或请假，静默拦截，禁止误触发打卡卡片
    const halfPeriod = win.punchType.startsWith("am_") ? "am" : "pm";
    const activeLeave = await env.VIDEO_DB.prepare(
      `SELECT leave_id FROM attendance_leaves
       WHERE site_id = ?1 AND person_id = ?2 AND leave_date = ?3
         AND period IN ('full_day', ?4)
       LIMIT 1`,
    )
      .bind(siteId, openId, info.dateStr, halfPeriod)
      .first<{ leave_id: string }>();
    if (activeLeave) continue;

    // 防误判 2：门禁相机高置信度（>= 0.43）单帧直通；否则需 10 分钟内累计 >= 2 次（>= 0.32）双确认
    let confirmedPunchAtUtc = item.detectedAtUtc;
    let confirmedSimilarity = item.similarity;

    if (!(isGateCam && item.similarity >= SINGLE_FRAME_HIGH_SIM_GATE)) {
      if (item.similarity < MULTI_FRAME_MIN_SIM) continue;
      const winStartIso = new Date(ms - MULTI_FRAME_WINDOW_MS).toISOString();
      const { results: recentRows } = await env.VIDEO_DB.prepare(
        `SELECT detected_at, similarity
         FROM face_sightings
         WHERE site_id = ?1 AND person_id = ?2 AND is_known = 1
           AND similarity >= ?3
           AND detected_at >= ?4 AND detected_at <= ?5
         ORDER BY detected_at ASC`,
      )
        .bind(siteId, openId, MULTI_FRAME_MIN_SIM, winStartIso, item.detectedAtUtc)
        .all<{ detected_at: string; similarity: number }>();

      const count = recentRows?.length ?? 0;
      if (count < MULTI_FRAME_MIN_COUNT) continue;
      // 2026-12-24 Bug 修复：
      // - 上班打卡（am_in / pm_in）：窗口内取最早一次有效识别时间，避免双确认延迟吃掉员工早到记录；
      // - 下班打卡（am_out / pm_out）：必须取当前触发时间（item.detectedAtUtc），
      //   绝不可往前倒推 10 分钟，否则 11:22 触发的 am_out 会被错写成 11:12（越出 11:20~11:40 窗口）。
      if (!isOutPunch && recentRows && recentRows[0]?.detected_at) {
        confirmedPunchAtUtc = recentRows[0].detected_at;
      }
      confirmedSimilarity = Math.max(
        item.similarity,
        ...(recentRows ?? []).map((r) => Number(r.similarity ?? 0)),
      );
    }

    seenKeys.add(ackKey);
    const confirmedInfo = toCstInfo(confirmedPunchAtUtc);

    if (isAlreadyAcked) {
      // 已打卡过的下班窗口，仅在门禁相机有更新的离厂记录且原记录非人工补录时静默校正
      const existing = await env.VIDEO_DB.prepare(
        `SELECT punch_at, cam_id, punch_source FROM attendance_records WHERE record_id = ?1 LIMIT 1`,
      )
        .bind(recordId)
        .first<{ punch_at: string; cam_id: string | null; punch_source: string | null }>();
      if (!existing || existing.punch_source === "manual_makeup") {
        continue;
      }
      const existingMs = Date.parse(existing.punch_at);
      const confirmedMs = Date.parse(confirmedPunchAtUtc);
      const existingIsGate = existing.cam_id ? GATE_CAMERA_IDS.has(existing.cam_id) : false;
      const shouldReplace =
        (!existingIsGate && Number.isFinite(confirmedMs)) ||
        (Number.isFinite(existingMs) && Number.isFinite(confirmedMs) && confirmedMs > existingMs);
      if (!shouldReplace) continue;

      await env.VIDEO_DB.prepare(
        `UPDATE attendance_records
         SET punch_at = ?1,
             cam_id = ?2,
             note = ?3,
             updated_at = ?4
         WHERE record_id = ?5 AND punch_source != 'manual_makeup'`,
      )
        .bind(
          confirmedPunchAtUtc,
          item.camId,
          `摄像头无感刷脸（门禁校正，相似度 ${Math.round(confirmedSimilarity * 100)}%）`,
          now,
          recordId,
        )
        .run();

      await upsertAlertState(env.VIDEO_DB, {
        alertKey: ackKey,
        siteId,
        alertType: "attendance_punch_ack",
        status: "ok",
        lastTriggeredAt: prev?.last_triggered_at ?? now,
        lastNotifiedAt: prev?.last_notified_at ?? now,
        lastResolvedAt: now,
        lastMessage: `${cfg.name} ${win.label} ${confirmedInfo.hhmm}`,
        updatedAt: now,
      });
      continue;
    }

    await env.VIDEO_DB.prepare(
      `INSERT OR IGNORE INTO attendance_records
         (record_id, site_id, person_id, person_name, work_date, punch_type, punch_at, cam_id,
          punch_source, is_makeup, note, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'video_auto', 0, ?9, ?10, ?11)`,
    )
      .bind(
        recordId,
        siteId,
        openId,
        cfg.name,
        info.dateStr,
        win.punchType,
        confirmedPunchAtUtc,
        item.camId,
        `摄像头无感刷脸（相似度 ${Math.round(confirmedSimilarity * 100)}%）`,
        now,
        now,
      )
      .run();

    await upsertAlertState(env.VIDEO_DB, {
      alertKey: ackKey,
      siteId,
      alertType: "attendance_punch_ack",
      status: "ok",
      lastTriggeredAt: now,
      lastNotifiedAt: now,
      lastResolvedAt: now,
      lastMessage: `${cfg.name} ${win.label} ${confirmedInfo.hhmm}`,
      updatedAt: now,
    });

    await sendPunchAckCardWithBalance(env, {
      siteId,
      openId,
      personName: cfg.name,
      punchType: win.punchType,
      punchAtUtc: confirmedPunchAtUtc,
      camName: item.camName || item.camId,
      joinedAt: cfg.joined_at,
      monthlyRestDays: cfg.monthly_rest_days,
    });
  }
}

/** 按 8 小时 = 1 天将小时数格式化为通俗的“X 天 Y 小时”文案 */
function formatHoursAsDaysAndHours(totalHours: number): string {
  const rounded = Math.round(totalHours * 10) / 10;
  if (rounded <= 0) return "0 小时";
  const days = Math.floor(rounded / 8);
  const rem = Math.round((rounded - days * 8) * 10) / 10;
  if (days > 0 && rem > 0) return `${days} 天 ${rem} 小时`;
  if (days > 0) return `${days} 天`;
  return `${rem} 小时`;
}

/**
 * 经验教训（合规与工人易懂原则）：
 * 1. 下班打卡卡片绝对不能出现“加班 / 加班费 / 工资 / 欠休 / 负小时”等容易引发劳动争议的词汇；
 * 2. 必须把“上月及之前已核定的可调休余额”与“本月基础 4 天月休额度”分开展示，避免月初误算或超出 4 天时出现负数；
 * 3. 统一按 8 小时 = 1 天折算（由老板与员工约定确认）。
 */
async function buildPunchRestBalanceLines(
  db: D1Database,
  siteId: string,
  personId: string,
  dateStr: string,
  monthlyRestDays: number,
): Promise<string[]> {
  try {
    const currentYm = dateStr.slice(0, 7);
    const monthStart = `${currentYm}-01`;
    const monthEnd = `${currentYm}-31`;
    const baseRestDays = Math.max(0, Number.isFinite(monthlyRestDays) ? monthlyRestDays : 4);
    const baseRestHours = Math.round(baseRestDays * 8 * 10) / 10;

    const [balRow, monthLeavesRes, compUsedRes, monthOtRes] = await Promise.all([
      db
        .prepare(
          `SELECT COALESCE(SUM(delta_hours), 0) AS total_delta,
                  MAX(year_month) AS latest_ym
           FROM attendance_monthly_balances
           WHERE site_id = ?1 AND person_id = ?2 AND year_month < ?3 AND status = 'confirmed'`,
        )
        .bind(siteId, personId, currentYm)
        .first<{ total_delta: number; latest_ym: string | null }>(),
      db
        .prepare(
          `SELECT leave_type, COALESCE(SUM(hours), 0) AS total_hours
           FROM attendance_leaves
           WHERE site_id = ?1 AND person_id = ?2
             AND leave_date >= ?3 AND leave_date <= ?4
           GROUP BY leave_type`,
        )
        .bind(siteId, personId, monthStart, monthEnd)
        .all<{ leave_type: string; total_hours: number }>(),
      db
        .prepare(
          `SELECT COALESCE(SUM(hours), 0) AS used_hours
           FROM attendance_leaves
           WHERE site_id = ?1 AND person_id = ?2
             AND leave_type = 'comp_off'
             AND leave_date >= ?3`,
        )
        .bind(siteId, personId, monthStart)
        .first<{ used_hours: number }>(),
      db
        .prepare(
          `SELECT work_date, punch_type, punch_at
           FROM attendance_records
           WHERE site_id = ?1 AND person_id = ?2
             AND work_date >= ?3 AND work_date <= ?4
             AND punch_type IN ('overtime_in', 'overtime_out')
           ORDER BY work_date ASC, punch_at ASC`,
        )
        .bind(siteId, personId, monthStart, monthEnd)
        .all<{ work_date: string; punch_type: string; punch_at: string }>(),
    ]);

    // 2026-12-29 经验备注：统计本月已登记的成对加班记录（overtime_in ~ overtime_out），
    // 不限定晚间（也可能发生在早上或中午），仅作透明展示，不提前修改往期月结可调休余额。
    let monthOvertimeMs = 0;
    const openOtByDate = new Map<string, number>();
    for (const r of monthOtRes.results ?? []) {
      const tMs = Date.parse(r.punch_at);
      if (!Number.isFinite(tMs)) continue;
      if (r.punch_type === "overtime_in") {
        openOtByDate.set(r.work_date, tMs);
      } else if (r.punch_type === "overtime_out") {
        const startMs = openOtByDate.get(r.work_date);
        if (startMs !== undefined && tMs > startMs) {
          monthOvertimeMs += tMs - startMs;
          openOtByDate.delete(r.work_date);
        }
      }
    }
    const monthOvertimeHours = Math.round((monthOvertimeMs / 3_600_000) * 10) / 10;

    const rawConfirmedDelta = Number(balRow?.total_delta ?? 0);
    const compUsedSinceCurrentMonth = Number(compUsedRes?.used_hours ?? 0);
    const remainingCompHours = Math.max(0, Math.round((rawConfirmedDelta - compUsedSinceCurrentMonth) * 10) / 10);

    let monthOtherHours = 0;
    let monthCompOffHours = 0;
    let monthLeaveHours = 0; // personal / sick / annual
    for (const r of monthLeavesRes.results ?? []) {
      const h = Number(r.total_hours ?? 0);
      if (r.leave_type === "other") monthOtherHours += h;
      else if (r.leave_type === "comp_off") monthCompOffHours += h;
      else monthLeaveHours += h;
    }

    const lines: string[] = [];
    if (remainingCompHours > 0) {
      lines.push(
        `- **可调休余额**：**${formatHoursAsDaysAndHours(remainingCompHours)}**（共 ${remainingCompHours} 小时，农忙弹性排班结余，可随时找主管安排调休）`,
      );
    } else if (compUsedSinceCurrentMonth > 0) {
      lines.push(`- **可调休余额**：当前剩余 **0 小时**（本月已抵扣 ${formatHoursAsDaysAndHours(compUsedSinceCurrentMonth)}）`);
    }

    const usedBaseHours = Math.min(baseRestHours, monthOtherHours);
    const overflowOtherHours = Math.max(0, Math.round((monthOtherHours - baseRestHours) * 10) / 10);
    const extraLeaveHours = Math.round((monthLeaveHours + overflowOtherHours) * 10) / 10;
    const totalMonthOffHours = Math.round((monthOtherHours + monthCompOffHours + monthLeaveHours) * 10) / 10;

    if (extraLeaveHours > 0) {
      const compPart = monthCompOffHours > 0 ? `，另使用调休 ${formatHoursAsDaysAndHours(monthCompOffHours)}` : "";
      lines.push(
        `- **本月休息与请假**：本月基础 ${baseRestDays} 天已休完${compPart}；另登记请假 **${formatHoursAsDaysAndHours(extraLeaveHours)}**（本月累计休假 ${formatHoursAsDaysAndHours(totalMonthOffHours)}，超出基础休息部分按请假记录核算）`,
      );
    } else if (monthCompOffHours > 0) {
      if (usedBaseHours >= baseRestHours) {
        lines.push(
          `- **本月休息与请假**：本月基础 ${baseRestDays} 天已休完；另使用调休 **${formatHoursAsDaysAndHours(monthCompOffHours)}**（本月累计休息 ${formatHoursAsDaysAndHours(totalMonthOffHours)}）`,
        );
      } else {
        const remainBase = Math.round((baseRestHours - usedBaseHours) * 10) / 10;
        lines.push(
          `- **本月休息额度**：本月基础可休 ${baseRestDays} 天，已休 **${formatHoursAsDaysAndHours(usedBaseHours)}**，还剩 **${formatHoursAsDaysAndHours(remainBase)}**（另已使用调休 ${formatHoursAsDaysAndHours(monthCompOffHours)}）`,
        );
      }
    } else if (usedBaseHours >= baseRestHours) {
      lines.push(`- **本月休息额度**：本月基础可休 ${baseRestDays} 天，已休满 **${baseRestDays} 天**`);
    } else {
      const remainBase = Math.round((baseRestHours - usedBaseHours) * 10) / 10;
      lines.push(
        `- **本月休息额度**：本月基础可休 ${baseRestDays} 天，已休 **${formatHoursAsDaysAndHours(usedBaseHours)}**，还剩 **${formatHoursAsDaysAndHours(remainBase)}**`,
      );
    }

    if (monthOvertimeHours > 0) {
      const otDisplay =
        monthOvertimeHours >= 8
          ? `**${formatHoursAsDaysAndHours(monthOvertimeHours)}**（共 ${monthOvertimeHours} 小时，月底统一并入可调休余额）`
          : `**${monthOvertimeHours} 小时**（月底统一并入可调休余额）`;
      lines.push(`- **本月累计加班**：${otDisplay}`);
    }

    return lines;
  } catch (err) {
    console.warn("buildPunchRestBalanceLines failed:", err);
    return [];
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
  punch_type?: string;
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
  dayPresentHours: number;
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

  // 经验教训：人工补录的 overtime_in ~ overtime_out 之间通常无摄像头抓拍（间隔 > 60 分钟），
  // 若仅按 60 分钟空档合并会被拆成孤立点导致工时算成 0；因此必须将成对的 overtime_in/overtime_out 直接合并为连续区间。
  let openOtInMs: number | null = null;
  for (const r of sorted) {
    if (r.punch_type === "overtime_in") {
      openOtInMs = r.info.ms;
    } else if (r.punch_type === "overtime_out" && openOtInMs !== null && r.info.ms > openOtInMs) {
      sessions.push({ startMs: openOtInMs, endMs: r.info.ms });
      openOtInMs = null;
    }
  }
  sessions.sort((a, b) => a.startMs - b.startMs);
  const mergedSessions: Array<{ startMs: number; endMs: number }> = [];
  for (const s of sessions) {
    const prev = mergedSessions[mergedSessions.length - 1];
    if (!prev || s.startMs > prev.endMs) {
      mergedSessions.push({ startMs: s.startMs, endMs: s.endMs });
    } else {
      prev.endMs = Math.max(prev.endMs, s.endMs);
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

    // 计算当天在「00:00~04:30 凌晨段」与「17:30~24:00 晚间段」的在厂切片，并统计当天总在厂时长
    let overtimeMs = 0;
    let totalPresentMs = 0;
    const overtimeRanges: string[] = [];
    for (const sess of mergedSessions) {
      if (sess.endMs <= dayStartMs || sess.startMs >= dayEndMs) continue;
      const clippedStart = Math.max(sess.startMs, dayStartMs);
      const clippedEnd = Math.min(sess.endMs, dayEndMs);
      if (clippedEnd > clippedStart) {
        totalPresentMs += clippedEnd - clippedStart;
      }
      // 孤立短时路过（整段会话 <15 分钟且未跨夜）不计入晚间在厂统计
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
    const dayPresentHours = Math.round((totalPresentMs / 3600_000) * 10) / 10;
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
      dayPresentHours,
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
  // 2026-12-12 经验教训：21:00 日报不能直接把低置信度单帧 face_sightings（如 0.41~0.44）当成到厂迟到；
  // 必须以 attendance_records（全部已确认打卡）为主，face_sightings 仅纳入高置信度（>= 0.55）用于补充最晚轨迹，
  // 且对当日已登记 full_day 休息/请假且无确认打卡的员工直接标为“休息/请假”。
  const [{ results: sightingRows }, { results: camRows }, { results: leaveRows }, { results: confirmedAttRows }] = await Promise.all([
    env.VIDEO_DB.prepare(
      `SELECT person_id, person_name, cam_id, detected_at, 'sighting' AS punch_type
       FROM face_sightings
       WHERE site_id = ?1 AND is_known = 1 AND person_id IS NOT NULL
         AND similarity >= 0.55 AND detected_at >= ?2
       UNION ALL
       SELECT person_id, person_name, COALESCE(cam_id, '人工补卡') AS cam_id, punch_at AS detected_at, punch_type
       FROM attendance_records
       WHERE site_id = ?1 AND punch_at >= ?2
       ORDER BY detected_at ASC`,
    )
      .bind(siteId, queryStartIso)
      .all<SightingRow>(),
    env.VIDEO_DB.prepare(`SELECT cam_id, name FROM cameras WHERE site_id = ?1`)
      .bind(siteId)
      .all<{ cam_id: string; name: string }>(),
    env.VIDEO_DB.prepare(
      `SELECT person_id, period, reason FROM attendance_leaves
       WHERE site_id = ?1 AND leave_date = ?2 AND period = 'full_day'`,
    )
      .bind(siteId, dateStr)
      .all<{ person_id: string; period: string; reason: string | null }>(),
    env.VIDEO_DB.prepare(
      `SELECT DISTINCT person_id FROM attendance_records
       WHERE site_id = ?1 AND work_date = ?2`,
    )
      .bind(siteId, dateStr)
      .all<{ person_id: string }>(),
  ]);

  const fullDayLeaveSet = new Set((leaveRows ?? []).map((l) => l.person_id));
  const confirmedAttSet = new Set((confirmedAttRows ?? []).map((a) => a.person_id));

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
    if (fullDayLeaveSet.has(s.open_id) && !confirmedAttSet.has(s.open_id)) {
      lines.push(`**👤 ${s.name}**：今日已登记全天休息/请假（未在厂）\n`);
      continue;
    }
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

/** 每周日 22:00 推送本周（周一至周日）全员可见在厂时长与标准排班对比周报 */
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

  const [{ results: sightingRows }, { results: camRows }, { results: leaveRows }, calDays] = await Promise.all([
    env.VIDEO_DB.prepare(
      `SELECT person_id, person_name, cam_id, detected_at, 'sighting' AS punch_type
       FROM face_sightings
       WHERE site_id = ?1 AND is_known = 1 AND person_id IS NOT NULL AND detected_at >= ?2
       UNION ALL
       SELECT person_id, person_name, COALESCE(cam_id, '人工补卡') AS cam_id, punch_at AS detected_at, punch_type
       FROM attendance_records
       WHERE site_id = ?1 AND is_makeup = 1 AND punch_at >= ?2
       ORDER BY detected_at ASC`,
    )
      .bind(siteId, queryStartIso)
      .all<SightingRow>(),
    env.VIDEO_DB.prepare(`SELECT cam_id, name FROM cameras WHERE site_id = ?1`)
      .bind(siteId)
      .all<{ cam_id: string; name: string }>(),
    env.VIDEO_DB.prepare(
      `SELECT person_id, leave_date, period, hours, leave_type, apply_mode
       FROM attendance_leaves
       WHERE site_id = ?1 AND leave_date >= ?2 AND leave_date <= ?3`,
    )
      .bind(siteId, mondayDateStr, sundayDateStr)
      .all<{
        person_id: string;
        leave_date: string;
        period: string;
        hours: number;
        leave_type: string;
        apply_mode: string;
      }>(),
    Promise.all(weekDates.map((d) => ensureFactoryCalendarDay(env.VIDEO_DB, d))),
  ]);

  const camMap = new Map((camRows ?? []).map((c) => [c.cam_id, c.name]));
  const calMap = new Map<string, FactoryCalendarDay>(calDays.map((c) => [c.cal_date, c]));
  const standardWorkDays = calDays.filter(
    (c) => c.day_type === "workday" || c.day_type === "adjusted_workday",
  ).length;
  const standardWeekHours = Math.round(standardWorkDays * 8.0 * 10) / 10;

  const byPerson = new Map<string, SightingRow[]>();
  for (const r of sightingRows ?? []) {
    const list = byPerson.get(r.person_id) ?? [];
    list.push(r);
    byPerson.set(r.person_id, list);
  }

  const leavesByPersonDate = new Map<string, Array<{ hours: number; leave_type: string; apply_mode: string }>>();
  for (const lv of leaveRows ?? []) {
    const k = `${lv.person_id}:${lv.leave_date}`;
    const arr = leavesByPersonDate.get(k) ?? [];
    arr.push(lv);
    leavesByPersonDate.set(k, arr);
  }

  const elements: Array<Record<string, unknown>> = [
    {
      tag: "markdown",
      content:
        `统计周期：**${mondayDateStr}（周一）至 ${sundayDateStr}（周日）** ｜ 本周标准工作日：**${standardWorkDays} 天（${standardWeekHours} 小时）**\n` +
        `> 注：本表仅客观统计农业工厂摄像头识别到的在厂时间与标准排班（8小时/天）对比，用于团队检讨工作负荷与安排调休，不直接作为薪资结算依据。`,
    },
  ];

  const LEAVE_LABELS: Record<string, string> = {
    comp_off: "调休",
    personal: "事假",
    sick: "病假",
    annual: "年假",
    other: "休息",
  };

  for (const s of staffRows) {
    let totalPresentHours = 0;
    let totalLeaveHours = 0;
    const rows: Array<Record<string, string>> = [];
    const daySummaries = buildDailySummaries(byPerson.get(s.open_id) ?? [], weekDates, camMap);

    for (const dStr of weekDates) {
      const sum = daySummaries.get(dStr)!;
      const cal = calMap.get(dStr)!;
      const dayLeaves = leavesByPersonDate.get(`${s.open_id}:${dStr}`) ?? [];
      const dayLeaveHours = dayLeaves.reduce((acc, item) => acc + Number(item.hours || 0), 0);

      totalPresentHours += sum.dayPresentHours;
      totalLeaveHours += dayLeaveHours;

      const amTxt = sum.amIn || sum.amOut
        ? `${sum.amIn ?? "-"}${sum.amInLate ? "(迟)" : ""} / ${sum.amOut ?? "-"}${sum.amOutEarly ? "(早)" : ""}`
        : "-";
      const pmTxt = sum.pmIn || sum.pmOut
        ? `${sum.pmIn ?? "-"}${sum.pmInLate ? "(迟)" : ""} / ${sum.pmOut ?? "-"}${sum.pmOutEarly ? "(早)" : ""}`
        : "-";

      const noteParts: string[] = [];
      if (sum.estimatedOvertimeHours > 0) {
        noteParts.push(`晚间 ${sum.estimatedOvertimeHours}h (${sum.overtimeRanges.join(",")})`);
      }
      if (dayLeaves.length > 0) {
        const leaveDesc = dayLeaves
          .map((l) => `${LEAVE_LABELS[l.leave_type] || "调休"} ${l.hours}h`)
          .join("+");
        noteParts.push(leaveDesc);
      }

      const dayTag =
        cal.day_type === "rest_sunday"
          ? "周日·休"
          : cal.day_type === "statutory_holiday"
            ? `${cal.holiday_name || "假日"}`
            : cal.day_type === "adjusted_workday"
              ? `${sum.weekdayLabel}·补班`
              : sum.weekdayLabel;

      rows.push({
        day: `${dStr.slice(5)} ${dayTag}`,
        am: amTxt,
        pm: pmTxt,
        present: sum.dayPresentHours > 0 ? `${sum.dayPresentHours}h` : "-",
        note: noteParts.length > 0 ? noteParts.join("；") : "-",
      });
    }

    totalPresentHours = Math.round(totalPresentHours * 10) / 10;
    totalLeaveHours = Math.round(totalLeaveHours * 10) / 10;
    const diffHours = Math.round((totalPresentHours + totalLeaveHours - standardWeekHours) * 10) / 10;
    const diffText =
      diffHours > 0
        ? `+${diffHours}h（负荷偏饱和，可留意调休）`
        : diffHours < 0
          ? `${diffHours}h`
          : "0h（刚好满勤）";
    const leaveSummaryTxt = totalLeaveHours > 0 ? ` ｜ 调休/请假 **${totalLeaveHours}h**` : "";

    elements.push({
      tag: "markdown",
      content:
        `**👤 ${s.name}** ｜ 应工作 **${standardWeekHours}h**（${standardWorkDays}天） · ` +
        `实际在厂 **${totalPresentHours}h**${leaveSummaryTxt} · 差额 **${diffText}**`,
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
        { name: "day", display_name: "日期", width: "100px" },
        { name: "am", display_name: "上午 (到/离)", width: "120px" },
        { name: "pm", display_name: "下午 (到/离)", width: "120px" },
        { name: "present", display_name: "当日在厂", width: "80px" },
        { name: "note", display_name: "晚间在厂 / 调休说明", width: "150px" },
      ],
      rows,
    });
  }

  const card = {
    schema: "2.0",
    header: {
      template: "indigo",
      title: { tag: "plain_text", content: `📊 农业工厂 · 每周在厂工时对比周报 (${mondayDateStr} ~ ${sundayDateStr})` },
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
const AUTO_RESOLVE_PRESENCE_MS = 30 * 60 * 1000;

/**
 * 经验教训（防忘记撤销休息的自动兜底 + 防路过误判）：
 * 若员工提前申请了当天休息，但实际人来上班且在同一半天内持续在厂 >= 30 分钟，
 * 自动撤销或缩减对应的休息记录并退回额度；若仅路过门口摄像头 < 30 分钟，绝不误销假。
 */
async function autoResolveLeavesOnPresence(
  env: Env,
  siteId: string,
  dateStr: string,
  nowIso: string,
): Promise<void> {
  const { results: leaves } = await env.VIDEO_DB.prepare(
    `SELECT leave_id, person_id, person_name, period, hours
     FROM attendance_leaves
     WHERE site_id = ?1 AND leave_date = ?2 AND period IN ('full_day', 'am', 'pm')`,
  )
    .bind(siteId, dateStr)
    .all<{ leave_id: string; person_id: string; person_name: string; period: string; hours: number }>();

  if (!leaves || leaves.length === 0) return;

  const dayStartMs = Date.parse(`${dateStr}T00:00:00.000+08:00`);
  const amStartMs = dayStartMs + 4.5 * 3600_000;
  const amEndMs = dayStartMs + 12.5 * 3600_000;
  const pmStartMs = dayStartMs + 13 * 3600_000;
  const pmEndMs = dayStartMs + 20 * 3600_000;
  const startIso = new Date(amStartMs).toISOString();
  const endIso = new Date(pmEndMs).toISOString();

  const personIds = Array.from(new Set(leaves.map((l) => l.person_id)));
  for (const personId of personIds) {
    // 过滤低相似度（< 0.45）误判抓拍，避免休息日连续两次低分误判误删正常请假/休息记录
    const { results: sightings } = await env.VIDEO_DB.prepare(
      `SELECT detected_at
       FROM face_sightings
       WHERE site_id = ?1 AND person_id = ?2 AND is_known = 1
         AND similarity >= ?3
         AND detected_at >= ?4 AND detected_at <= ?5
       ORDER BY detected_at ASC`,
    )
      .bind(siteId, personId, AUTO_RESOLVE_MIN_SIMILARITY, startIso, endIso)
      .all<{ detected_at: string }>();

    if (!sightings || sightings.length < 2) continue;

    const amTimes: number[] = [];
    const pmTimes: number[] = [];
    for (const s of sightings) {
      const ms = Date.parse(s.detected_at);
      if (!Number.isFinite(ms)) continue;
      if (ms >= amStartMs && ms <= amEndMs) amTimes.push(ms);
      if (ms >= pmStartMs && ms <= pmEndMs) pmTimes.push(ms);
    }

    const amPresent = amTimes.length >= 2 && amTimes[amTimes.length - 1]! - amTimes[0]! >= AUTO_RESOLVE_PRESENCE_MS;
    const pmPresent = pmTimes.length >= 2 && pmTimes[pmTimes.length - 1]! - pmTimes[0]! >= AUTO_RESOLVE_PRESENCE_MS;
    if (!amPresent && !pmPresent) continue;

    for (const lv of leaves.filter((l) => l.person_id === personId)) {
      if (lv.period === "am" && amPresent) {
        await env.VIDEO_DB.prepare(`DELETE FROM attendance_leaves WHERE leave_id = ?1`).bind(lv.leave_id).run();
        await sendAttendanceAlertBot(
          env,
          `✅ 自动恢复出勤：${lv.person_name}（${dateStr} 上午）`,
          [
            `**${lv.person_name}** 今日上午已到厂工作超过 30 分钟，原登记的 **上午休息 (${lv.hours}h)** 已自动取消并退回额度。`,
          ],
          "green",
        );
      } else if (lv.period === "pm" && pmPresent) {
        await env.VIDEO_DB.prepare(`DELETE FROM attendance_leaves WHERE leave_id = ?1`).bind(lv.leave_id).run();
        await sendAttendanceAlertBot(
          env,
          `✅ 自动恢复出勤：${lv.person_name}（${dateStr} 下午）`,
          [
            `**${lv.person_name}** 今日下午已到厂工作超过 30 分钟，原登记的 **下午休息 (${lv.hours}h)** 已自动取消并退回额度。`,
          ],
          "green",
        );
      } else if (lv.period === "full_day") {
        if (amPresent && pmPresent) {
          await env.VIDEO_DB.prepare(`DELETE FROM attendance_leaves WHERE leave_id = ?1`).bind(lv.leave_id).run();
          await sendAttendanceAlertBot(
            env,
            `✅ 自动恢复出勤：${lv.person_name}（${dateStr} 全天）`,
            [
              `**${lv.person_name}** 今日全天均已到厂工作，原登记的 **全天休息 (8h)** 已自动取消并退回额度。`,
            ],
            "green",
          );
        } else if (amPresent) {
          await env.VIDEO_DB.prepare(
            `UPDATE attendance_leaves SET period = 'pm', hours = 3.5, reason = COALESCE(reason, '') || '（上午已到厂，自动保留下午休）', updated_at = ?1 WHERE leave_id = ?2`,
          )
            .bind(nowIso, lv.leave_id)
            .run();
          await sendAttendanceAlertBot(
            env,
            `✅ 自动调整出勤：${lv.person_name}（${dateStr} 上午）`,
            [
              `**${lv.person_name}** 今日上午已到厂工作超过 30 分钟，原登记的 **全天休息 (8h)** 已自动调整为 **仅下午休息 (3.5h)**，退回上午 4.5 小时额度。`,
            ],
            "green",
          );
        } else if (pmPresent) {
          await env.VIDEO_DB.prepare(
            `UPDATE attendance_leaves SET period = 'am', hours = 4.5, reason = COALESCE(reason, '') || '（下午已到厂，自动保留上午休）', updated_at = ?1 WHERE leave_id = ?2`,
          )
            .bind(nowIso, lv.leave_id)
            .run();
          await sendAttendanceAlertBot(
            env,
            `✅ 自动调整出勤：${lv.person_name}（${dateStr} 下午）`,
            [
              `**${lv.person_name}** 今日下午已到厂工作超过 30 分钟，原登记的 **全天休息 (8h)** 已自动调整为 **仅上午休息 (4.5h)**，退回下午 3.5 小时额度。`,
            ],
            "green",
          );
        }
      }
    }
  }
}

export async function runAttendanceGuardCheck(env: Env): Promise<void> {
  const siteId = env.DEFAULT_SITE_ID || "guangming-01";
  const { results: staffRows } = await env.VIDEO_DB.prepare(
    `SELECT f.person_id AS open_id, u.name, f.joined_at
     FROM staff_faces f
     INNER JOIN org_users u ON u.open_id = f.person_id
     WHERE f.site_id = ?1
       AND f.attendance_enabled = 1
       AND COALESCE(f.status, 'active') = 'active'
       AND u.is_active = 1
       AND u.is_resigned = 0`,
  )
    .bind(siteId)
    .all<{ open_id: string; name: string; joined_at: string | null }>();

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

  // 先根据当天实际在厂 (>=30分钟) 自动撤销/缩减未手动取消的休息申请
  await autoResolveLeavesOnPresence(env, siteId, dateStr, nowIso);

  // 4 个关键上下班检查窗口（07:15 上午上班、11:45 上午下班、14:15 下午上班、17:45 下午下班）：
  // 仅在普通工作日/调休补班日触发，并自动跳过已登记调休/请假（full_day 或对应 am/pm）的员工。
  const shiftCheck: { tag: "am_in" | "am_out" | "pm_in" | "pm_out"; half: "am" | "pm"; label: string; sinceIso: string } | null =
    minsOfDay >= 7 * 60 + 15 && minsOfDay <= 7 * 60 + 25
      ? {
          tag: "am_in",
          half: "am",
          label: "上午上班 (07:00)",
          sinceIso: new Date(Date.parse(`${dateStr}T04:30:00.000+08:00`)).toISOString(),
        }
      : minsOfDay >= 11 * 60 + 45 && minsOfDay <= 11 * 60 + 55
        ? {
            tag: "am_out",
            half: "am",
            label: "上午下班 (11:30)",
            sinceIso: new Date(Date.parse(`${dateStr}T11:20:00.000+08:00`)).toISOString(),
          }
        : minsOfDay >= 14 * 60 + 15 && minsOfDay <= 14 * 60 + 25
          ? {
              tag: "pm_in",
              half: "pm",
              label: "下午上班 (14:00)",
              sinceIso: new Date(Date.parse(`${dateStr}T13:00:00.000+08:00`)).toISOString(),
            }
          : minsOfDay >= 17 * 60 + 45 && minsOfDay <= 17 * 60 + 55
            ? {
                tag: "pm_out",
                half: "pm",
                label: "下午下班 (17:30)",
                sinceIso: new Date(Date.parse(`${dateStr}T17:20:00.000+08:00`)).toISOString(),
              }
            : null;

  if (shiftCheck) {
    const todayCal = await ensureFactoryCalendarDay(env.VIDEO_DB, dateStr);
    // 经验教训：厂区实行“月休 4 天灵活排班”（周日正常上班，不固定周日休），
    // 因此只要不是法定节假日或厂休，且员工未登记当天休息/请假，周日也正常纳入漏打卡检查，防止漏记出勤。
    const isWorkingDay = todayCal.day_type !== "statutory_holiday" && todayCal.day_type !== "company_holiday";
    if (isWorkingDay) {
      const missingStaff: Array<{ open_id: string; name: string }> = [];
      for (const s of staffRows) {
        // 仅对已设置入职日期（正式纳入考勤排班）的员工做未到岗提醒
        if (!s.joined_at) continue;

        // 1) 若员工今天已报备全天、对应半天或覆盖当前检查时段的按小时请假，免发漏打卡提醒
        const hourlyKeyword =
          shiftCheck.tag === "am_in"
            ? "%上午晚来%"
            : shiftCheck.tag === "am_out"
              ? "%上午早走%"
              : shiftCheck.tag === "pm_in"
                ? "%下午晚来%"
                : "%下午早走%";
        const onLeave = await env.VIDEO_DB.prepare(
          `SELECT leave_id FROM attendance_leaves
           WHERE site_id = ?1 AND person_id = ?2 AND leave_date = ?3
             AND (period = 'full_day' OR period = ?4 OR (period = 'hours' AND COALESCE(reason, '') LIKE ?5))
           LIMIT 1`,
        )
          .bind(siteId, s.open_id, dateStr, shiftCheck.half, hourlyKeyword)
          .first<{ leave_id: string }>();
        if (onLeave) continue;

        // 若上午已触发过“今日暂未到岗，请主管联系”，且全天仍未检测到任何到厂记录，避免一天内反复轰炸 4 次
        if (shiftCheck.tag !== "am_in") {
          const amAlert = await getAlertState(
            env.VIDEO_DB,
            `attendance_missing:${siteId}:am_in:${dateStr}:${s.open_id}`,
          );
          if (amAlert?.status === "firing") continue;
        }

        // 2) 检查摄像头刷脸或自有库人工补卡
        const [seen, manualRec] = await Promise.all([
          env.VIDEO_DB.prepare(
            `SELECT sighting_id FROM face_sightings
             WHERE site_id = ?1 AND person_id = ?2 AND detected_at >= ?3
             LIMIT 1`,
          )
            .bind(siteId, s.open_id, shiftCheck.sinceIso)
            .first<{ sighting_id: string }>(),
          env.VIDEO_DB.prepare(
            `SELECT record_id FROM attendance_records
             WHERE site_id = ?1 AND person_id = ?2 AND work_date = ?3 AND punch_type = ?4
             LIMIT 1`,
          )
            .bind(siteId, s.open_id, dateStr, shiftCheck.tag)
            .first<{ record_id: string }>(),
        ]);

        if (seen || manualRec) continue;

        // 3) 经验教训（早退落库兜底）：
        // 若为下班检查 (am_out / pm_out)，员工可能提前早退（<11:20 或 <17:20），导致正负 10 分钟下班窗口内无刷脸。
        // 若该半天已有上班记录且半天内有末次现身轨迹（晚于上班 >=10 分钟），自动写入 am_out / pm_out 以便台账与日历准确记录早退。
        if (shiftCheck.tag === "am_out" || shiftCheck.tag === "pm_out") {
          const halfStartIso =
            shiftCheck.tag === "am_out"
              ? new Date(Date.parse(`${dateStr}T04:30:00.000+08:00`)).toISOString()
              : new Date(Date.parse(`${dateStr}T13:00:00.000+08:00`)).toISOString();
          const inTag = shiftCheck.tag === "am_out" ? "am_in" : "pm_in";
          const [inRec, lastHalfSeen] = await Promise.all([
            env.VIDEO_DB.prepare(
              `SELECT punch_at FROM attendance_records
               WHERE site_id = ?1 AND person_id = ?2 AND work_date = ?3 AND punch_type = ?4
               LIMIT 1`,
            )
              .bind(siteId, s.open_id, dateStr, inTag)
              .first<{ punch_at: string }>(),
            env.VIDEO_DB.prepare(
              `SELECT sighting_id, cam_id, detected_at
               FROM face_sightings
               WHERE site_id = ?1 AND person_id = ?2 AND detected_at >= ?3 AND detected_at < ?4
               ORDER BY detected_at DESC
               LIMIT 1`,
            )
              .bind(siteId, s.open_id, halfStartIso, shiftCheck.sinceIso)
              .first<{ sighting_id: string; cam_id: string; detected_at: string }>(),
          ]);

          if (inRec && lastHalfSeen && Date.parse(lastHalfSeen.detected_at) - Date.parse(inRec.punch_at) >= 10 * 60_000) {
            const recordId = `att_${dateStr.replace(/-/g, "")}_${s.open_id.slice(-8)}_${shiftCheck.tag}`;
            const earlyInfo = toCstInfo(lastHalfSeen.detected_at);
            await env.VIDEO_DB.prepare(
              `INSERT OR IGNORE INTO attendance_records
                 (record_id, site_id, person_id, person_name, work_date, punch_type, punch_at, cam_id, sighting_id,
                  punch_source, is_makeup, note, created_at, updated_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'video_auto', 0, ?10, ?11, ?12)`,
            )
              .bind(
                recordId,
                siteId,
                s.open_id,
                s.name,
                dateStr,
                shiftCheck.tag,
                lastHalfSeen.detected_at,
                lastHalfSeen.cam_id,
                lastHalfSeen.sighting_id,
                `未在下班窗口刷脸，按该半天末次现身 (${earlyInfo.hhmm}) 自动记为早退`,
                nowIso,
                nowIso,
              )
              .run();
            continue;
          }
        }

        const missKey = `attendance_missing:${siteId}:${shiftCheck.tag}:${dateStr}:${s.open_id}`;
        const prev = await getAlertState(env.VIDEO_DB, missKey);
        if (prev?.status === "firing") continue;
        missingStaff.push({ open_id: s.open_id, name: s.name });
        await upsertAlertState(env.VIDEO_DB, {
          alertKey: missKey,
          siteId,
          alertType: "attendance_missing",
          status: "firing",
          lastTriggeredAt: nowIso,
          lastNotifiedAt: nowIso,
          lastResolvedAt: null,
          lastMessage: "no punch or leave record yet",
          updatedAt: nowIso,
        });
      }

      if (missingStaff.length > 0) {
        const isMorningArrival = shiftCheck.tag === "am_in";
        const namesText = missingStaff.map((m) => m.name).join("、");
        const actions: CardActionLink[] = missingStaff.map((m) => ({
          text: `👉 去登记 ${m.name}（休息/请假）`,
          url: `https://ops.guoshu.dev/rest?personId=${encodeURIComponent(m.open_id)}&date=${dateStr}&period=${isMorningArrival ? "full_day" : shiftCheck.half}`,
          type: "primary",
        }));
        await sendAttendanceAlertBot(
          env,
          isMorningArrival
            ? `⚠️ 今日应上班人员暂未到岗 (${dateStr})`
            : `⏰ ${shiftCheck.label} 暂未检测到打卡记录`,
          isMorningArrival
            ? [
                `**${namesText}** 今日应该上班，但截至目前暂未检测到到厂记录，请主管联系确认。`,
                `- 如系临时有事、家里急事或调休，请点击下方按钮直接登记，免除后续重复提醒。`,
              ]
            : [
                `截至目前，未检测到 **${namesText}** 的视频打卡或调休记录。`,
                `- 如果已在厂内工作，请在门口正视摄像头补刷一次，或点击下方按钮登记休息/请假。`,
              ],
          "orange",
          actions,
        );
      }
    }
  }

  await maybeSendDailyAttendanceReport(env, siteId, staffRows, dateStr, minsOfDay, nowIso);
  await maybeSendWeeklyAttendanceReport(env, siteId, staffRows, dateStr, cstWeekday, minsOfDay, nowIso);
  await maybeNightlyCalendarSync(env, siteId, dateStr, minsOfDay, nowMs);
  await maybeSendFinanceMonthlyReport(env, siteId, dateStr, minsOfDay, nowIso);
  await processPendingResendPunchCards(env, siteId, nowIso);
  await flushPendingLeaveAlerts(env);
}

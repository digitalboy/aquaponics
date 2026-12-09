import type { AuthUser, Env } from "./types";
import { nowIsoUtc } from "./types";

export interface FootprintEvent {
  sightingId: string;
  camId: string;
  detectedAtUtc: string;
  r2Key: string | null;
}

export interface FootprintSegment {
  camId: string;
  startUtc: string;
  endUtc: string;
  hitCount: number;
  sampleR2Key: string | null;
}

export interface EmployeeDailyFootprint {
  personId: string | null;
  personName: string;
  role: string | null;
  firstSeenUtc: string | null;
  lastSeenUtc: string | null;
  workMinutes: number;
  totalHits: number;
  amIn: string | null;
  amOut: string | null;
  pmIn: string | null;
  pmOut: string | null;
  latestTime: string | null;
  overtimeRanges: string[];
  estimatedOvertimeHours: number;
  segments: FootprintSegment[];
  events: FootprintEvent[];
}

interface StaffFaceRow {
  person_id: string;
  name: string;
  role: string | null;
}

interface SightingRow {
  sighting_id: string;
  cam_id: string;
  person_id: string | null;
  person_name: string | null;
  r2_key: string | null;
  detected_at: string;
}

const DEFAULT_VIDEO_SITE_ID = "guangming-01";
const SESSION_GAP_MS = 45 * 60 * 1000;
const MIN_OVERTIME_SESSION_MS = 15 * 60 * 1000;

function toBeijingParts(utcMs: number): { dateStr: string; hhmm: string; minsOfDay: number } {
  const cst = new Date(utcMs + 8 * 3600_000);
  const y = cst.getUTCFullYear();
  const m = String(cst.getUTCMonth() + 1).padStart(2, "0");
  const d = String(cst.getUTCDate()).padStart(2, "0");
  const hh = cst.getUTCHours();
  const mm = cst.getUTCMinutes();
  return {
    dateStr: `${y}-${m}-${d}`,
    hhmm: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`,
    minsOfDay: hh * 60 + mm,
  };
}

function formatCstHhmm(utcMs: number, allow24 = false, dayEndMs = 0): string {
  if (allow24 && dayEndMs > 0 && utcMs >= dayEndMs) return "24:00";
  return toBeijingParts(utcMs).hhmm;
}

/**
 * 将北京时间日期 (YYYY-MM-DD) 转换为严格的 ISO 8601 UTC 起止时间区间
 */
export function beijingDateToUtcRange(dateStr: string): { startUtc: string; endUtc: string } {
  const startMs = Date.parse(`${dateStr}T00:00:00.000+08:00`);
  const endMs = Date.parse(`${dateStr}T23:59:59.999+08:00`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    throw new Error(`无效的日期格式: ${dateStr}，请使用 YYYY-MM-DD`);
  }
  return {
    startUtc: new Date(startMs).toISOString(),
    endUtc: new Date(endMs).toISOString(),
  };
}

/**
 * 查询指定北京时间日期内所有员工的摄像头识别轨迹、R2 抓拍索引与上下班/加班统计
 * （上下班与加班规则与飞书日报保持一致：00:00~04:30 计凌晨加班，17:30~24:00 计晚间加班，跨午夜切分，过滤 <15 分钟路过）
 */
export async function queryDailyFootprints(
  env: Env,
  dateStr: string,
): Promise<{ date: string; startUtc: string; endUtc: string; employees: EmployeeDailyFootprint[] }> {
  const { startUtc, endUtc } = beijingDateToUtcRange(dateStr);
  const dayStartMs = Date.parse(startUtc);
  const dayEndMs = dayStartMs + 86_400_000;
  // 多拉取前一天最后 2 小时，以便准确合并跨午夜的加班会话
  const queryStartUtc = new Date(dayStartMs - 2 * 3600_000).toISOString();
  const queryEndUtc = new Date(dayEndMs + 2 * 3600_000).toISOString();

  const [staffRes, sightingsRes] = await Promise.all([
    env.CORE_DB.prepare(
      `SELECT person_id, name, role
       FROM staff_faces
       WHERE site_id = ? AND status = 'active'
       ORDER BY name ASC`,
    )
      .bind(DEFAULT_VIDEO_SITE_ID)
      .all<StaffFaceRow>(),
    env.CORE_DB.prepare(
      `SELECT sighting_id, cam_id, person_id, person_name, r2_key, detected_at
       FROM face_sightings
       WHERE site_id = ?
         AND is_known = 1
         AND person_name IS NOT NULL
         AND detected_at >= ?
         AND detected_at <= ?
       ORDER BY detected_at ASC`,
    )
      .bind(DEFAULT_VIDEO_SITE_ID, queryStartUtc, queryEndUtc)
      .all<SightingRow>(),
  ]);

  const byKey = new Map<
    string,
    {
      personId: string | null;
      personName: string;
      role: string | null;
      allRows: Array<SightingRow & { utcMs: number }>;
    }
  >();

  for (const staff of staffRes.results ?? []) {
    byKey.set(staff.name, {
      personId: staff.person_id,
      personName: staff.name,
      role: staff.role,
      allRows: [],
    });
  }

  for (const row of sightingsRes.results ?? []) {
    const name = (row.person_name || "").trim();
    if (!name) continue;
    const utcMs = Date.parse(row.detected_at);
    if (Number.isNaN(utcMs)) continue;

    let bucket = byKey.get(name);
    if (!bucket) {
      bucket = {
        personId: row.person_id,
        personName: name,
        role: null,
        allRows: [],
      };
      byKey.set(name, bucket);
    } else if (!bucket.personId && row.person_id) {
      bucket.personId = row.person_id;
    }
    bucket.allRows.push({ ...row, utcMs });
  }

  const earlyEndMs = dayStartMs + 4.5 * 3600_000; // 04:30
  const workEndMs = dayStartMs + 17.5 * 3600_000; // 17:30
  const eveningThresholdMs = dayStartMs + 17.75 * 3600_000; // 17:45

  const employees: EmployeeDailyFootprint[] = [];

  for (const bucket of byKey.values()) {
    const sorted = bucket.allRows.sort((a, b) => a.utcMs - b.utcMs);

    // 1) 构建连续工作会话（用于跨午夜加班切分）
    const sessions: Array<{ startMs: number; endMs: number }> = [];
    for (const r of sorted) {
      const last = sessions[sessions.length - 1];
      if (!last || r.utcMs - last.endMs > SESSION_GAP_MS) {
        sessions.push({ startMs: r.utcMs, endMs: r.utcMs });
      } else {
        last.endMs = r.utcMs;
      }
    }

    // 2) 过滤当日自然日 (00:00~23:59 UTC+8) 内的抓拍记录用于轨迹与打卡
    const dayRows = sorted.filter((r) => r.utcMs >= dayStartMs && r.utcMs < dayEndMs);

    let amIn: { hhmm: string; mins: number } | null = null;
    let amOutWin: { hhmm: string; mins: number } | null = null;
    let amOutAfter: { hhmm: string; mins: number } | null = null;
    let amOutEarlyCand: { hhmm: string; mins: number } | null = null;
    let pmIn: { hhmm: string; mins: number } | null = null;
    let pmOutWin: { hhmm: string; mins: number } | null = null;
    let pmOutAfter: { hhmm: string; mins: number } | null = null;
    let pmOutEarlyCand: { hhmm: string; mins: number } | null = null;
    let latest: { hhmm: string; mins: number } | null = null;

    const segments: FootprintSegment[] = [];
    const events: FootprintEvent[] = [];

    for (const r of dayRows) {
      const info = toBeijingParts(r.utcMs);
      const m = info.minsOfDay;

      if (m >= 4 * 60 + 30 && m <= 11 * 60 + 20) {
        if (!amIn || m < amIn.mins) amIn = { hhmm: info.hhmm, mins: m };
      }
      // 优先锁定标准下班窗口（11:30±10m / 17:30±10m），避免被晚间返厂记录覆盖
      if (m >= 11 * 60 + 20 && m <= 11 * 60 + 40) {
        if (!amOutWin || m > amOutWin.mins) amOutWin = { hhmm: info.hhmm, mins: m };
      } else if (m > 11 * 60 + 40 && m <= 13 * 60) {
        if (!amOutAfter || m < amOutAfter.mins) amOutAfter = { hhmm: info.hhmm, mins: m };
      } else if (m >= 11 * 60 && m < 11 * 60 + 20) {
        if (!amOutEarlyCand || m > amOutEarlyCand.mins) amOutEarlyCand = { hhmm: info.hhmm, mins: m };
      }
      if (m >= 13 * 60 && m <= 17 * 60 + 20) {
        if (!pmIn || m < pmIn.mins) pmIn = { hhmm: info.hhmm, mins: m };
      }
      if (m >= 17 * 60 + 20 && m <= 17 * 60 + 40) {
        if (!pmOutWin || m > pmOutWin.mins) pmOutWin = { hhmm: info.hhmm, mins: m };
      } else if (m > 17 * 60 + 40 && m <= 19 * 60) {
        if (!pmOutAfter || m < pmOutAfter.mins) pmOutAfter = { hhmm: info.hhmm, mins: m };
      } else if (m >= 17 * 60 && m < 17 * 60 + 20) {
        if (!pmOutEarlyCand || m > pmOutEarlyCand.mins) pmOutEarlyCand = { hhmm: info.hhmm, mins: m };
      }
      if (!latest || m >= latest.mins) {
        latest = { hhmm: info.hhmm, mins: m };
      }

      events.push({
        sightingId: r.sighting_id,
        camId: r.cam_id,
        detectedAtUtc: r.detected_at,
        r2Key: r.r2_key ?? null,
      });

      const lastSeg = segments[segments.length - 1];
      if (lastSeg && lastSeg.camId === r.cam_id) {
        lastSeg.endUtc = r.detected_at;
        lastSeg.hitCount += 1;
        if (r.r2_key) lastSeg.sampleR2Key = r.r2_key;
      } else {
        segments.push({
          camId: r.cam_id,
          startUtc: r.detected_at,
          endUtc: r.detected_at,
          hitCount: 1,
          sampleR2Key: r.r2_key ?? null,
        });
      }
    }

    const amOut = amOutWin ?? amOutAfter ?? amOutEarlyCand;
    let pmOut = pmOutWin ?? pmOutAfter ?? pmOutEarlyCand;

    // 3) 计算当日加班切片
    let overtimeMs = 0;
    const overtimeRanges: string[] = [];
    for (const sess of sessions) {
      if (sess.endMs <= dayStartMs || sess.startMs >= dayEndMs) continue;
      const rawSessMs = sess.endMs - sess.startMs;
      if (rawSessMs < MIN_OVERTIME_SESSION_MS && sess.startMs >= dayStartMs && sess.endMs <= dayEndMs) {
        continue;
      }

      const eStart = Math.max(sess.startMs, dayStartMs);
      const eEnd = Math.min(sess.endMs, earlyEndMs);
      if (eEnd > eStart && (eEnd - eStart >= MIN_OVERTIME_SESSION_MS || sess.startMs < dayStartMs)) {
        overtimeMs += eEnd - eStart;
        overtimeRanges.push(`${formatCstHhmm(eStart)}~${formatCstHhmm(eEnd)}`);
      }

      const nStart = Math.max(sess.startMs, workEndMs);
      const nEnd = Math.min(sess.endMs, dayEndMs);
      if (nEnd > nStart && nEnd > eveningThresholdMs && (nEnd - nStart >= MIN_OVERTIME_SESSION_MS || sess.endMs > dayEndMs)) {
        overtimeMs += nEnd - nStart;
        overtimeRanges.push(`${formatCstHhmm(nStart)}~${formatCstHhmm(nEnd, true, dayEndMs)}`);
        if (!pmOut && sess.startMs <= workEndMs) {
          pmOut = { hhmm: "17:30+", mins: 17 * 60 + 30 };
        }
      }
    }

    const firstSeenUtc = dayRows[0]?.detected_at ?? null;
    const lastSeenUtc = dayRows[dayRows.length - 1]?.detected_at ?? null;
    const workMinutes =
      firstSeenUtc && lastSeenUtc
        ? Math.max(0, Math.round((Date.parse(lastSeenUtc) - Date.parse(firstSeenUtc)) / 60000))
        : 0;

    employees.push({
      personId: bucket.personId,
      personName: bucket.personName,
      role: bucket.role,
      firstSeenUtc,
      lastSeenUtc,
      workMinutes,
      totalHits: dayRows.length,
      amIn: amIn?.hhmm ?? null,
      amOut: amOut?.hhmm ?? null,
      pmIn: pmIn?.hhmm ?? null,
      pmOut: pmOut?.hhmm ?? null,
      latestTime: latest?.hhmm ?? (overtimeMs > 0 ? "24:00" : null),
      overtimeRanges,
      estimatedOvertimeHours: Math.round((overtimeMs / 3600_000) * 10) / 10,
      segments,
      events,
    });
  }

  employees.sort((a, b) => {
    if (a.totalHits > 0 && b.totalHits === 0) return -1;
    if (a.totalHits === 0 && b.totalHits > 0) return 1;
    return a.personName.localeCompare(b.personName, "zh-CN");
  });

  return { date: dateStr, startUtc, endUtc, employees };
}

export interface EmployeeCalendarDayMark {
  date: string; // YYYY-MM-DD
  kind: "overtime" | "late_early" | "leave" | "mixed";
  badges: string[]; // 简短标签，如 ["加班 3.5h", "迟到"]
  lateDetails: string[];
  earlyDetails: string[];
  overtimeHours: number;
  overtimeRanges: string[];
  overtimeNotes: string[];
  leaveDetails: string[];
}

interface MonthlyAttendanceRecordRow {
  work_date: string;
  punch_type: string;
  punch_at: string;
  note: string | null;
  makeup_reason: string | null;
}

interface MonthlyLeaveRow {
  leave_date: string;
  period: string;
  hours: number;
  leave_type: string;
  reason: string | null;
}

interface MonthlySightingRow {
  detected_at: string;
}

const LEAVE_TYPE_LABEL: Record<string, string> = {
  other: "休息",
  comp_off: "调休",
  personal: "事假",
  sick: "病假",
  annual: "年假",
};

/**
 * 查询指定员工在某自然月 (YYYY-MM) 的特殊考勤日历标记：
 * 仅返回有特殊情况（加班、迟到、早退、休息/请假）的日期，正常全天出勤不返回特殊标记。
 */
export async function queryEmployeeMonthlyCalendar(
  env: Env,
  personId: string,
  month: string,
  todayStr: string,
): Promise<{ personId: string; month: string; marks: Record<string, EmployeeCalendarDayMark> }> {
  if (!/^\d{4}-\d{2}$/.test(month)) {
    throw new Error(`无效的月份格式: ${month}，请使用 YYYY-MM`);
  }
  const [yStr, mStr] = month.split("-");
  const year = Number(yStr);
  const mon = Number(mStr);
  const daysInMonth = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const monthStartDate = `${month}-01`;
  const monthEndDate = `${month}-${String(daysInMonth).padStart(2, "0")}`;

  const { startUtc } = beijingDateToUtcRange(monthStartDate);
  const { endUtc } = beijingDateToUtcRange(monthEndDate);

  const [staffRow, recRes, leaveRes, sightRes] = await Promise.all([
    env.CORE_DB.prepare(
      `SELECT person_id, joined_at FROM staff_faces WHERE site_id = ?1 AND person_id = ?2 LIMIT 1`,
    )
      .bind(DEFAULT_VIDEO_SITE_ID, personId)
      .first<{ person_id: string; joined_at: string | null }>(),
    env.CORE_DB.prepare(
      `SELECT work_date, punch_type, punch_at, note, makeup_reason
       FROM attendance_records
       WHERE site_id = ?1 AND person_id = ?2 AND work_date >= ?3 AND work_date <= ?4
       ORDER BY punch_at ASC`,
    )
      .bind(DEFAULT_VIDEO_SITE_ID, personId, monthStartDate, monthEndDate)
      .all<MonthlyAttendanceRecordRow>(),
    env.CORE_DB.prepare(
      `SELECT leave_date, period, hours, leave_type, reason
       FROM attendance_leaves
       WHERE site_id = ?1 AND person_id = ?2 AND leave_date >= ?3 AND leave_date <= ?4
       ORDER BY leave_date ASC`,
    )
      .bind(DEFAULT_VIDEO_SITE_ID, personId, monthStartDate, monthEndDate)
      .all<MonthlyLeaveRow>(),
    env.CORE_DB.prepare(
      `SELECT detected_at
       FROM face_sightings
       WHERE site_id = ?1 AND person_id = ?2 AND is_known = 1 AND detected_at >= ?3 AND detected_at <= ?4
       ORDER BY detected_at ASC`,
    )
      .bind(DEFAULT_VIDEO_SITE_ID, personId, startUtc, endUtc)
      .all<MonthlySightingRow>(),
  ]);

  const joinedAt = staffRow?.joined_at ?? null;
  const recsByDate = new Map<string, MonthlyAttendanceRecordRow[]>();
  for (const r of recRes.results ?? []) {
    const arr = recsByDate.get(r.work_date) ?? [];
    arr.push(r);
    recsByDate.set(r.work_date, arr);
  }

  const leavesByDate = new Map<string, MonthlyLeaveRow[]>();
  for (const l of leaveRes.results ?? []) {
    const arr = leavesByDate.get(l.leave_date) ?? [];
    arr.push(l);
    leavesByDate.set(l.leave_date, arr);
  }

  const sightingsByDate = new Map<string, number[]>();
  for (const s of sightRes.results ?? []) {
    const ms = Date.parse(s.detected_at);
    if (!Number.isFinite(ms)) continue;
    const { dateStr } = toBeijingParts(ms);
    const arr = sightingsByDate.get(dateStr) ?? [];
    arr.push(ms);
    sightingsByDate.set(dateStr, arr);
  }

  const marks: Record<string, EmployeeCalendarDayMark> = {};

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateStr = `${month}-${String(day).padStart(2, "0")}`;
    if (dateStr > todayStr) continue;
    if (joinedAt && dateStr < joinedAt) continue;

    const dayRecs = recsByDate.get(dateStr) ?? [];
    const dayLeaves = leavesByDate.get(dateStr) ?? [];
    const daySightings = sightingsByDate.get(dateStr) ?? [];

    const hasFullDayLeave = dayLeaves.some((l) => l.period === "full_day");
    const hasAmLeave = hasFullDayLeave || dayLeaves.some((l) => l.period === "am");
    const hasPmLeave = hasFullDayLeave || dayLeaves.some((l) => l.period === "pm");

    let amInMins: number | null = null;
    let amInHhmm: string | null = null;
    let amOutMins: number | null = null;
    let amOutHhmm: string | null = null;
    let pmInMins: number | null = null;
    let pmInHhmm: string | null = null;
    let pmOutMins: number | null = null;
    let pmOutHhmm: string | null = null;

    const otIns: number[] = [];
    const otOuts: number[] = [];
    const overtimeNotesSet = new Set<string>();

    for (const r of dayRecs) {
      const ms = Date.parse(r.punch_at);
      if (!Number.isFinite(ms)) continue;
      const parts = toBeijingParts(ms);

      if (r.punch_type === "am_in" && (amInMins === null || parts.minsOfDay < amInMins)) {
        amInMins = parts.minsOfDay;
        amInHhmm = parts.hhmm;
      } else if (r.punch_type === "am_out" && (amOutMins === null || parts.minsOfDay > amOutMins)) {
        amOutMins = parts.minsOfDay;
        amOutHhmm = parts.hhmm;
      } else if (r.punch_type === "pm_in" && (pmInMins === null || parts.minsOfDay < pmInMins)) {
        pmInMins = parts.minsOfDay;
        pmInHhmm = parts.hhmm;
      } else if (r.punch_type === "pm_out" && (pmOutMins === null || parts.minsOfDay > pmOutMins)) {
        pmOutMins = parts.minsOfDay;
        pmOutHhmm = parts.hhmm;
      } else if (r.punch_type === "overtime_in") {
        otIns.push(ms);
        if (r.note?.trim()) overtimeNotesSet.add(r.note.trim());
      } else if (r.punch_type === "overtime_out") {
        otOuts.push(ms);
        if (r.note?.trim()) overtimeNotesSet.add(r.note.trim());
      }
    }

    let overtimeMs = 0;
    const overtimeRanges: string[] = [];
    const otPairs = Math.min(otIns.length, otOuts.length);
    if (otPairs > 0) {
      for (let i = 0; i < otPairs; i += 1) {
        const sMs = otIns[i]!;
        const eMs = otOuts[i]!;
        if (eMs > sMs) {
          overtimeMs += eMs - sMs;
          overtimeRanges.push(`${toBeijingParts(sMs).hhmm}~${toBeijingParts(eMs).hhmm}`);
        }
      }
    } else if (daySightings.length >= 2) {
      const dayStartMs = Date.parse(`${dateStr}T00:00:00.000+08:00`);
      const workEndMs = dayStartMs + 17.5 * 3600_000;
      const eveningThresholdMs = dayStartMs + 17.75 * 3600_000;
      const eveningPoints = daySightings.filter((ms) => ms >= workEndMs);
      if (eveningPoints.length >= 2) {
        const firstEv = eveningPoints[0]!;
        const lastEv = eveningPoints[eveningPoints.length - 1]!;
        if (lastEv > eveningThresholdMs && lastEv - firstEv >= MIN_OVERTIME_SESSION_MS) {
          overtimeMs += lastEv - firstEv;
          overtimeRanges.push(`${toBeijingParts(firstEv).hhmm}~${toBeijingParts(lastEv).hhmm}`);
        }
      }
    }

    const lateDetails: string[] = [];
    const earlyDetails: string[] = [];
    const nowCst = toBeijingParts(Date.now());
    const canCheckAmEarly = dateStr < todayStr || nowCst.minsOfDay > 11 * 60 + 40;
    const canCheckPmEarly = dateStr < todayStr || nowCst.minsOfDay > 17 * 60 + 40;

    // 兜底：若 attendance_records 缺少 am_out / pm_out，则取该半天 face_sightings 末次现身时间辅助判定早退
    if (amOutMins === null && !hasAmLeave && canCheckAmEarly && amInMins !== null) {
      const amSightings = daySightings
        .map((ms) => toBeijingParts(ms))
        .filter((p) => p.minsOfDay >= 4 * 60 + 30 && p.minsOfDay < 11 * 60 + 40);
      const lastAm = amSightings[amSightings.length - 1];
      if (lastAm && lastAm.minsOfDay - amInMins >= 10) {
        amOutMins = lastAm.minsOfDay;
        amOutHhmm = lastAm.hhmm;
      }
    }
    if (pmOutMins === null && !hasPmLeave && canCheckPmEarly && pmInMins !== null) {
      const pmSightings = daySightings
        .map((ms) => toBeijingParts(ms))
        .filter((p) => p.minsOfDay >= 13 * 60 && p.minsOfDay < 17 * 60 + 40);
      const lastPm = pmSightings[pmSightings.length - 1];
      if (lastPm && lastPm.minsOfDay - pmInMins >= 10) {
        pmOutMins = lastPm.minsOfDay;
        pmOutHhmm = lastPm.hhmm;
      }
    }

    const allow = parseHourlyAllowances(dayLeaves);
    if (!hasAmLeave) {
      if (amInMins !== null && amInMins > 7 * 60 + 10 + allow.amLateMins) {
        lateDetails.push(`上午迟到 (${amInHhmm})`);
      }
      if (amOutMins !== null && amOutMins < 11 * 60 + 20 - allow.amEarlyMins) {
        earlyDetails.push(`上午早退 (${amOutHhmm})`);
      }
    }
    if (!hasPmLeave) {
      if (pmInMins !== null && pmInMins > 14 * 60 + 10 + allow.pmLateMins) {
        lateDetails.push(`下午迟到 (${pmInHhmm})`);
      }
      if (pmOutMins !== null && pmOutMins < 17 * 60 + 20 - allow.pmEarlyMins) {
        earlyDetails.push(`下午早退 (${pmOutHhmm})`);
      }
    }

    const leaveDetails = dayLeaves.map((l) => {
      const typeTxt = LEAVE_TYPE_LABEL[l.leave_type] || "休息";
      const periodTxt = l.period === "full_day" ? "全天" : l.period === "am" ? "上午" : l.period === "pm" ? "下午" : "时段";
      const reasonTxt = l.reason ? `：${l.reason}` : "";
      return `${periodTxt}${typeTxt} (${l.hours}h)${reasonTxt}`;
    });

    const overtimeHours = Math.round((overtimeMs / 3600_000) * 10) / 10;
    const overtimeNotes = Array.from(overtimeNotesSet);

    const hasOvertime = overtimeHours > 0;
    const hasLateEarly = lateDetails.length > 0 || earlyDetails.length > 0;
    const hasLeave = leaveDetails.length > 0;

    // 正常上班（无任何特殊情况）则不返回特殊标记
    if (!hasOvertime && !hasLateEarly && !hasLeave) continue;

    const flagCount = [hasOvertime, hasLateEarly, hasLeave].filter(Boolean).length;
    const kind: EmployeeCalendarDayMark["kind"] =
      flagCount > 1 ? "mixed" : hasOvertime ? "overtime" : hasLateEarly ? "late_early" : "leave";

    const badges: string[] = [];
    if (hasOvertime) badges.push(`加班 ${overtimeHours}h`);
    if (lateDetails.length > 0) badges.push("迟到");
    if (earlyDetails.length > 0) badges.push("早退");
    if (hasLeave) badges.push(dayLeaves.some((l) => l.leave_type === "other" || l.leave_type === "comp_off") ? "休息/调休" : "请假");

    marks[dateStr] = {
      date: dateStr,
      kind,
      badges,
      lateDetails,
      earlyDetails,
      overtimeHours,
      overtimeRanges,
      overtimeNotes,
      leaveDetails,
    };
  }

  return { personId, month, marks };
}

export interface AttendanceQuickStatus {
  personId: string;
  personName: string;
  date: string;
  monthlyRestDays: number;
  usedBaseRestHours: number;
  remainingBaseRestHours: number;
  remainingCompHours: number;
  dayLeaves: Array<{
    leaveId: string;
    period: string;
    hours: number;
    leaveType: string;
    reason: string | null;
    createdByName: string | null;
  }>;
  dayRecords: Array<{
    recordId: string;
    punchType: string;
    punchAt: string;
    hhmm: string;
    punchSource: string;
    note: string | null;
  }>;
}

const PERIOD_HOURS: Record<"full_day" | "am" | "pm", number> = {
  full_day: 8.0,
  am: 4.5,
  pm: 3.5,
};

type HourlySlot = "am_late" | "am_early" | "pm_late" | "pm_early";

const HOURLY_SLOT_LABEL: Record<HourlySlot, string> = {
  am_late: "上午晚来",
  am_early: "上午早走",
  pm_late: "下午晚来",
  pm_early: "下午早走",
};

function formatHourlySlotTag(slot: HourlySlot, hours: number): string {
  const mins = Math.round(hours * 60);
  const toHhmm = (baseMins: number) => {
    const h = Math.floor(baseMins / 60);
    const m = baseMins % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  };
  if (slot === "am_late") return `[上午晚来 ${hours}h · ${toHhmm(7 * 60 + mins)}到]`;
  if (slot === "am_early") return `[上午早走 ${hours}h · ${toHhmm(11 * 60 + 30 - mins)}走]`;
  if (slot === "pm_late") return `[下午晚来 ${hours}h · ${toHhmm(14 * 60 + mins)}到]`;
  return `[下午早走 ${hours}h · ${toHhmm(17 * 60 + 30 - mins)}走]`;
}

function parseHourlyAllowances(leaves: Array<{ period: string; hours: number; reason: string | null }>): {
  amLateMins: number;
  amEarlyMins: number;
  pmLateMins: number;
  pmEarlyMins: number;
} {
  let amLateMins = 0;
  let amEarlyMins = 0;
  let pmLateMins = 0;
  let pmEarlyMins = 0;
  for (const l of leaves) {
    if (l.period !== "hours") continue;
    const mins = Math.round(Number(l.hours || 0) * 60);
    const r = l.reason || "";
    if (r.includes("上午晚来")) amLateMins += mins;
    else if (r.includes("上午早走")) amEarlyMins += mins;
    else if (r.includes("下午晚来")) pmLateMins += mins;
    else if (r.includes("下午早走")) pmEarlyMins += mins;
  }
  return { amLateMins, amEarlyMins, pmLateMins, pmEarlyMins };
}

function isManagerOrSelf(user: AuthUser, targetPersonId: string): boolean {
  return user.role === "admin" || user.openId === targetPersonId;
}

export async function queryAttendanceQuickStatus(
  env: Env,
  personId: string,
  dateStr: string,
): Promise<AttendanceQuickStatus> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new Error("日期格式无效");
  }
  const currentYm = dateStr.slice(0, 7);
  const monthStart = `${currentYm}-01`;
  const monthEnd = `${currentYm}-31`;

  const [staff, balRow, monthOtherRow, compUsedRow, dayLeavesRes, dayRecordsRes] = await Promise.all([
    env.CORE_DB.prepare(
      `SELECT person_id, name, monthly_rest_days
       FROM staff_faces
       WHERE site_id = ?1 AND person_id = ?2
       LIMIT 1`,
    )
      .bind(DEFAULT_VIDEO_SITE_ID, personId)
      .first<{ person_id: string; name: string; monthly_rest_days: number | null }>(),
    env.CORE_DB.prepare(
      `SELECT COALESCE(SUM(delta_hours), 0) AS total_delta
       FROM attendance_monthly_balances
       WHERE site_id = ?1 AND person_id = ?2 AND year_month < ?3 AND status = 'confirmed'`,
    )
      .bind(DEFAULT_VIDEO_SITE_ID, personId, currentYm)
      .first<{ total_delta: number }>(),
    env.CORE_DB.prepare(
      `SELECT COALESCE(SUM(hours), 0) AS total_hours
       FROM attendance_leaves
       WHERE site_id = ?1 AND person_id = ?2 AND leave_type = 'other'
         AND leave_date >= ?3 AND leave_date <= ?4`,
    )
      .bind(DEFAULT_VIDEO_SITE_ID, personId, monthStart, monthEnd)
      .first<{ total_hours: number }>(),
    env.CORE_DB.prepare(
      `SELECT COALESCE(SUM(hours), 0) AS used_hours
       FROM attendance_leaves
       WHERE site_id = ?1 AND person_id = ?2 AND leave_type = 'comp_off'
         AND leave_date >= ?3`,
    )
      .bind(DEFAULT_VIDEO_SITE_ID, personId, monthStart)
      .first<{ used_hours: number }>(),
    env.CORE_DB.prepare(
      `SELECT leave_id, period, hours, leave_type, reason, created_by_name
       FROM attendance_leaves
       WHERE site_id = ?1 AND person_id = ?2 AND leave_date = ?3
       ORDER BY created_at ASC`,
    )
      .bind(DEFAULT_VIDEO_SITE_ID, personId, dateStr)
      .all<{
        leave_id: string;
        period: string;
        hours: number;
        leave_type: string;
        reason: string | null;
        created_by_name: string | null;
      }>(),
    env.CORE_DB.prepare(
      `SELECT record_id, punch_type, punch_at, punch_source, note
       FROM attendance_records
       WHERE site_id = ?1 AND person_id = ?2 AND work_date = ?3
       ORDER BY punch_at ASC`,
    )
      .bind(DEFAULT_VIDEO_SITE_ID, personId, dateStr)
      .all<{
        record_id: string;
        punch_type: string;
        punch_at: string;
        punch_source: string;
        note: string | null;
      }>(),
  ]);

  if (!staff) {
    throw new Error("未找到该员工档案");
  }

  const monthlyRestDays = Math.max(0, Number(staff.monthly_rest_days ?? 4));
  const baseRestHours = Math.round(monthlyRestDays * 8 * 10) / 10;
  const usedBaseRestHours = Math.round(Number(monthOtherRow?.total_hours ?? 0) * 10) / 10;
  const remainingBaseRestHours = Math.max(0, Math.round((baseRestHours - usedBaseRestHours) * 10) / 10);
  const remainingCompHours = Math.max(
    0,
    Math.round((Number(balRow?.total_delta ?? 0) - Number(compUsedRow?.used_hours ?? 0)) * 10) / 10,
  );

  return {
    personId: staff.person_id,
    personName: staff.name,
    date: dateStr,
    monthlyRestDays,
    usedBaseRestHours,
    remainingBaseRestHours,
    remainingCompHours,
    dayLeaves: (dayLeavesRes.results ?? []).map((r) => ({
      leaveId: r.leave_id,
      period: r.period,
      hours: Number(r.hours),
      leaveType: r.leave_type,
      reason: r.reason,
      createdByName: r.created_by_name,
    })),
    dayRecords: (dayRecordsRes.results ?? []).map((r) => ({
      recordId: r.record_id,
      punchType: r.punch_type,
      punchAt: r.punch_at,
      hhmm: toBeijingParts(Date.parse(r.punch_at)).hhmm,
      punchSource: r.punch_source,
      note: r.note,
    })),
  };
}

async function queueAndFlushLeaveNotification(
  env: Env,
  payload: {
    action: "apply" | "cancel";
    personId: string;
    personName: string;
    date: string;
    period: string;
    hours: number;
    leaveType: string;
    reason?: string;
    operatorName: string;
  },
): Promise<void> {
  const periodLabel =
    payload.period === "full_day"
      ? "全天"
      : payload.period === "am"
        ? "上午"
        : payload.period === "pm"
          ? "下午"
          : payload.period;
  const leaveTypeLabel = LEAVE_TYPE_LABEL[payload.leaveType] || "休息";
  const now = nowIsoUtc();
  const alertKey = `attendance_leave_notify:${payload.date}:${payload.action}:${Date.now()}`;
  const msgJson = JSON.stringify({
    action: payload.action,
    personId: payload.personId,
    personName: payload.personName,
    date: payload.date,
    period: payload.period,
    periodLabel,
    hours: payload.hours,
    leaveTypeLabel,
    reason: payload.reason || "",
    operatorName: payload.operatorName,
  });

  await env.CORE_DB.prepare(
    `INSERT OR REPLACE INTO alert_states (
       alert_key, site_id, alert_type, status,
       last_triggered_at, last_notified_at, last_resolved_at, last_message, updated_at
     ) VALUES (?1, ?2, 'attendance_leave_notify', 'firing', ?3, NULL, NULL, ?4, ?5)`,
  )
    .bind(alertKey, DEFAULT_VIDEO_SITE_ID, now, msgJson, now)
    .run();

  try {
    await fetch("https://video-gw.guoshu.dev/api/internal/attendance/flush-leave-alerts", {
      method: "POST",
      signal: AbortSignal.timeout(4000),
    });
  } catch (err) {
    // 即使实时唤醒偶发超时，video-gateway 每 2 分钟定时任务也会自动兜底补发
    console.warn("flush-leave-alerts wakeup failed (cron will retry):", err);
  }
}

export async function createAttendanceLeave(
  env: Env,
  user: AuthUser,
  params: {
    personId: string;
    date: string;
    period: "full_day" | "am" | "pm" | "hours";
    hours?: number;
    hourlySlot?: HourlySlot;
    leaveType: "auto" | "other" | "comp_off" | "personal" | "sick";
    reason?: string;
  },
): Promise<{ leaveId: string; resolvedLeaveType: string; hours: number }> {
  if (!isManagerOrSelf(user, params.personId)) {
    throw new Error("仅限本人或主管操作");
  }
  const status = await queryAttendanceQuickStatus(env, params.personId, params.date);
  if (params.period !== "hours") {
    const hasConflict = status.dayLeaves.some(
      (l) => l.period === "full_day" || params.period === "full_day" || l.period === params.period,
    );
    if (hasConflict) {
      throw new Error("当天该时段已有休息或请假记录，如需调整请先撤销原记录");
    }
  } else if (status.dayLeaves.some((l) => l.period === "full_day")) {
    throw new Error("当天已有全天休息记录，如需调整请先撤销原记录");
  }

  let hours: number;
  if (params.period === "hours") {
    const rawH = Number(params.hours ?? 1);
    if (!Number.isFinite(rawH) || rawH <= 0 || rawH > 8) {
      throw new Error("请假小时数需在 0.5 ~ 8 小时之间");
    }
    hours = Math.round(rawH * 10) / 10;
  } else {
    hours = PERIOD_HOURS[params.period];
  }
  let resolvedType: "other" | "comp_off" | "personal" | "sick";
  if (params.leaveType === "auto") {
    // 优先使用本月基础月休，不够再用往期调休余额，再不够记为请假
    if (status.remainingBaseRestHours >= hours) {
      resolvedType = "other";
    } else if (status.remainingCompHours >= hours) {
      resolvedType = "comp_off";
    } else {
      resolvedType = "personal";
    }
  } else {
    resolvedType = params.leaveType;
  }

  const now = nowIsoUtc();
  const leaveId = `lv_${params.date.replace(/-/g, "")}_${params.personId.slice(-8)}_${params.period}_${Date.now().toString().slice(-4)}`;
  const applyMode = params.date >= toBeijingParts(Date.now()).dateStr ? "advance" : "makeup";

  const slotTag = params.period === "hours" && params.hourlySlot ? formatHourlySlotTag(params.hourlySlot, hours) : "";
  const userReason = (params.reason ?? "").trim();
  const finalReason = [slotTag, userReason].filter(Boolean).join(" ") || "手机/管理端快捷登记";
  await env.CORE_DB.prepare(
    `INSERT INTO attendance_leaves (
       leave_id, site_id, person_id, person_name, leave_date, period, hours,
       leave_type, apply_mode, is_makeup, reason, created_by_open_id, created_by_name, created_at, updated_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)`,
  )
    .bind(
      leaveId,
      DEFAULT_VIDEO_SITE_ID,
      status.personId,
      status.personName,
      params.date,
      params.period,
      hours,
      resolvedType,
      applyMode,
      applyMode === "makeup" ? 1 : 0,
      finalReason,
      user.openId,
      user.name,
      now,
      now,
    )
    .run();

  await queueAndFlushLeaveNotification(env, {
    action: "apply",
    personId: status.personId,
    personName: status.personName,
    date: params.date,
    period: params.period === "hours" && params.hourlySlot ? HOURLY_SLOT_LABEL[params.hourlySlot] : params.period,
    hours,
    leaveType: resolvedType,
    reason: finalReason,
    operatorName: user.name,
  });

  return { leaveId, resolvedLeaveType: resolvedType, hours };
}

export async function deleteAttendanceLeave(
  env: Env,
  user: AuthUser,
  leaveId: string,
): Promise<void> {
  const row = await env.CORE_DB.prepare(
    `SELECT leave_id, person_id, person_name, leave_date, period, hours, leave_type
     FROM attendance_leaves WHERE leave_id = ?1 LIMIT 1`,
  )
    .bind(leaveId)
    .first<{
      leave_id: string;
      person_id: string;
      person_name: string;
      leave_date: string;
      period: string;
      hours: number;
      leave_type: string;
    }>();
  if (!row) {
    throw new Error("该记录不存在或已被撤销");
  }
  if (!isManagerOrSelf(user, row.person_id)) {
    throw new Error("仅限本人或主管撤销");
  }
  await env.CORE_DB.prepare(`DELETE FROM attendance_leaves WHERE leave_id = ?1`)
    .bind(leaveId)
    .run();

  await queueAndFlushLeaveNotification(env, {
    action: "cancel",
    personId: row.person_id,
    personName: row.person_name,
    date: row.leave_date,
    period: row.period,
    hours: Number(row.hours),
    leaveType: row.leave_type,
    operatorName: user.name,
  });
}

export async function upsertAttendanceMakeup(
  env: Env,
  user: AuthUser,
  params: {
    personId: string;
    date: string;
    mode: "overtime" | "normal_day";
    startTime?: string; // HH:mm
    endTime?: string;   // HH:mm
    period?: "full_day" | "am" | "pm";
    note?: string;
  },
): Promise<{ count: number }> {
  if (user.role !== "admin") {
    throw new Error("仅限主管补录打卡记录");
  }
  const staff = await env.CORE_DB.prepare(
    `SELECT person_id, name FROM staff_faces WHERE site_id = ?1 AND person_id = ?2 LIMIT 1`,
  )
    .bind(DEFAULT_VIDEO_SITE_ID, params.personId)
    .first<{ person_id: string; name: string }>();
  if (!staff) {
    throw new Error("未找到该员工档案");
  }

  const now = nowIsoUtc();
  const suffix = staff.person_id.slice(-8);
  const dateCompact = params.date.replace(/-/g, "");

  const toUtcIso = (hhmm: string) => {
    const ms = Date.parse(`${params.date}T${hhmm}:00.000+08:00`);
    if (Number.isNaN(ms)) throw new Error(`时间格式无效: ${hhmm}`);
    return new Date(ms).toISOString();
  };

  if (params.mode === "overtime") {
    const start = (params.startTime || "17:30").trim();
    const end = (params.endTime || "20:30").trim();
    const startIso = toUtcIso(start);
    const endIso = toUtcIso(end);
    if (Date.parse(endIso) <= Date.parse(startIso)) {
      throw new Error("结束时间必须晚于开始时间");
    }
    const noteText = (params.note ?? "").trim() || `晚间加班（${start}~${end}）`;
    const items = [
      { punchType: "overtime_in", punchAt: startIso },
      { punchType: "overtime_out", punchAt: endIso },
    ];
    for (const it of items) {
      const recordId = `att_${dateCompact}_${suffix}_${it.punchType}`;
      await env.CORE_DB.prepare(
        `INSERT OR REPLACE INTO attendance_records (
           record_id, site_id, person_id, person_name, work_date, punch_type, punch_at,
           cam_id, sighting_id, punch_source, is_makeup, makeup_reason,
           makeup_by_open_id, makeup_by_name, makeup_at, note, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, NULL, 'manual_makeup', 1, '主管日历补录加班', ?8, ?9, ?10, ?11, ?12, ?13)`,
      )
        .bind(
          recordId,
          DEFAULT_VIDEO_SITE_ID,
          staff.person_id,
          staff.name,
          params.date,
          it.punchType,
          it.punchAt,
          user.openId,
          user.name,
          now,
          noteText,
          now,
          now,
        )
        .run();
    }
    return { count: 2 };
  }

  // normal_day 补录正常班次
  const period = params.period ?? "full_day";
  const punches: Array<{ punchType: string; hhmm: string }> = [];
  if (period === "full_day" || period === "am") {
    punches.push({ punchType: "am_in", hhmm: "07:00" }, { punchType: "am_out", hhmm: "11:30" });
  }
  if (period === "full_day" || period === "pm") {
    punches.push({ punchType: "pm_in", hhmm: "14:00" }, { punchType: "pm_out", hhmm: "17:30" });
  }
  const noteText = (params.note ?? "").trim() || "主管日历补录正常出勤";
  for (const p of punches) {
    const recordId = `att_${dateCompact}_${suffix}_${p.punchType}`;
    await env.CORE_DB.prepare(
      `INSERT OR REPLACE INTO attendance_records (
         record_id, site_id, person_id, person_name, work_date, punch_type, punch_at,
         cam_id, sighting_id, punch_source, is_makeup, makeup_reason,
         makeup_by_open_id, makeup_by_name, makeup_at, note, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, NULL, 'manual_makeup', 1, '主管日历补卡', ?8, ?9, ?10, ?11, ?12, ?13)`,
    )
      .bind(
        recordId,
        DEFAULT_VIDEO_SITE_ID,
        staff.person_id,
        staff.name,
        params.date,
        p.punchType,
        toUtcIso(p.hhmm),
        user.openId,
        user.name,
        now,
        noteText,
        now,
        now,
      )
      .run();
  }
  return { count: punches.length };
}

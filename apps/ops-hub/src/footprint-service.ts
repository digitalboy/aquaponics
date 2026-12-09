import type { Env } from "./types";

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
    if (!hasAmLeave) {
      if (amInMins !== null && amInMins > 7 * 60 + 10) {
        lateDetails.push(`上午迟到 (${amInHhmm})`);
      }
      if (amOutMins !== null && amOutMins < 11 * 60 + 20) {
        earlyDetails.push(`上午早退 (${amOutHhmm})`);
      }
    }
    if (!hasPmLeave) {
      if (pmInMins !== null && pmInMins > 14 * 60 + 10) {
        lateDetails.push(`下午迟到 (${pmInHhmm})`);
      }
      if (pmOutMins !== null && pmOutMins < 17 * 60 + 20) {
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

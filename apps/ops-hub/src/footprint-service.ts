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

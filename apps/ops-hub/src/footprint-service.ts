import type { Env } from "./types";

export interface FootprintSegment {
  camId: string;
  startUtc: string;
  endUtc: string;
  hitCount: number;
}

export interface EmployeeDailyFootprint {
  personId: string | null;
  personName: string;
  role: string | null;
  firstSeenUtc: string | null;
  lastSeenUtc: string | null;
  workMinutes: number;
  totalHits: number;
  segments: FootprintSegment[];
}

interface StaffFaceRow {
  person_id: string;
  name: string;
  role: string | null;
}

interface SightingRow {
  cam_id: string;
  person_id: string | null;
  person_name: string | null;
  detected_at: string;
}

const DEFAULT_VIDEO_SITE_ID = "guangming-01";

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
 * 查询指定北京时间日期内所有员工的摄像头识别轨迹与在场时间跨度
 */
export async function queryDailyFootprints(
  env: Env,
  dateStr: string,
): Promise<{ date: string; startUtc: string; endUtc: string; employees: EmployeeDailyFootprint[] }> {
  const { startUtc, endUtc } = beijingDateToUtcRange(dateStr);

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
      `SELECT cam_id, person_id, person_name, detected_at
       FROM face_sightings
       WHERE site_id = ?
         AND is_known = 1
         AND person_name IS NOT NULL
         AND detected_at >= ?
         AND detected_at <= ?
       ORDER BY detected_at ASC`,
    )
      .bind(DEFAULT_VIDEO_SITE_ID, startUtc, endUtc)
      .all<SightingRow>(),
  ]);

  const byKey = new Map<string, EmployeeDailyFootprint>();

  for (const staff of staffRes.results ?? []) {
    byKey.set(staff.name, {
      personId: staff.person_id,
      personName: staff.name,
      role: staff.role,
      firstSeenUtc: null,
      lastSeenUtc: null,
      workMinutes: 0,
      totalHits: 0,
      segments: [],
    });
  }

  for (const row of sightingsRes.results ?? []) {
    const name = (row.person_name || "").trim();
    if (!name) continue;

    let emp = byKey.get(name);
    if (!emp) {
      emp = {
        personId: row.person_id,
        personName: name,
        role: null,
        firstSeenUtc: null,
        lastSeenUtc: null,
        workMinutes: 0,
        totalHits: 0,
        segments: [],
      };
      byKey.set(name, emp);
    } else if (!emp.personId && row.person_id) {
      emp.personId = row.person_id;
    }

    if (!emp.firstSeenUtc) emp.firstSeenUtc = row.detected_at;
    emp.lastSeenUtc = row.detected_at;
    emp.totalHits += 1;

    const lastSeg = emp.segments[emp.segments.length - 1];
    // 连续在同一摄像头出现时合并为同一段停留窗口，保持路线图清晰
    if (lastSeg && lastSeg.camId === row.cam_id) {
      lastSeg.endUtc = row.detected_at;
      lastSeg.hitCount += 1;
    } else {
      emp.segments.push({
        camId: row.cam_id,
        startUtc: row.detected_at,
        endUtc: row.detected_at,
        hitCount: 1,
      });
    }
  }

  const employees = Array.from(byKey.values()).map((emp) => {
    if (emp.firstSeenUtc && emp.lastSeenUtc) {
      const diffMs = Date.parse(emp.lastSeenUtc) - Date.parse(emp.firstSeenUtc);
      emp.workMinutes = Math.max(0, Math.round(diffMs / 60000));
    }
    return emp;
  });

  // 有行动记录的员工排在前面，其次按姓名排序
  employees.sort((a, b) => {
    if (a.totalHits > 0 && b.totalHits === 0) return -1;
    if (a.totalHits === 0 && b.totalHits > 0) return 1;
    return a.personName.localeCompare(b.personName, "zh-CN");
  });

  return { date: dateStr, startUtc, endUtc, employees };
}

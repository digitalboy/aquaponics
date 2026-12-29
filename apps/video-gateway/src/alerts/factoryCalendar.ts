import { type Env, nowIsoUtc } from "../types";
import { getAlertState, upsertAlertState } from "./healthCheck";

export type CalendarDayType =
  | "workday"
  | "rest_sunday"
  | "statutory_holiday"
  | "adjusted_workday"
  | "company_holiday";

export interface FactoryCalendarDay {
  cal_date: string;
  year: number;
  weekday: number; // 1=周一 ... 7=周日
  day_type: CalendarDayType;
  is_sunday: number;
  is_public_holiday: number;
  wage_multiplier: number; // 1=正常/补班, 2=休息日/调休假, 3=法定节假日当天
  holiday_name: string | null;
  source: string;
  updated_at: string;
}

interface HolidayCnItem {
  name: string;
  date: string;
  isOffDay: boolean;
}

interface HolidayCnResponse {
  year: number;
  days: HolidayCnItem[];
}

interface TimorYearEntry {
  holiday: boolean;
  name: string;
  wage?: number;
  date: string;
}

interface TimorYearResponse {
  code: number;
  holiday?: Record<string, TimorYearEntry>;
}

/** 计算 YYYY-MM-DD（东八区自然日）对应的星期几（1=周一 ... 7=周日） */
export function computeWeekday(dateStr: string): number {
  const ms = Date.parse(`${dateStr}T12:00:00.000+08:00`);
  const day = new Date(ms).getUTCDay(); // 0=周日, 1=周一 ... 6=周六
  return day === 0 ? 7 : day;
}

/** 根据日期字符串生成纯星期规则默认日历（周一~周六工作日，周日休息日） */
export function buildDefaultCalendarDay(dateStr: string, nowIso: string): FactoryCalendarDay {
  const year = Number(dateStr.slice(0, 4));
  const weekday = computeWeekday(dateStr);
  const isSunday = weekday === 7 ? 1 : 0;
  return {
    cal_date: dateStr,
    year,
    weekday,
    day_type: isSunday ? "rest_sunday" : "workday",
    is_sunday: isSunday,
    is_public_holiday: 0,
    wage_multiplier: isSunday ? 2 : 1,
    holiday_name: null,
    source: "auto_rule",
    updated_at: nowIso,
  };
}

/** 读取指定日期的厂区日历属性；若尚未记录则按东八区星期自动补齐落库 */
export async function ensureFactoryCalendarDay(
  db: D1Database,
  dateStr: string,
): Promise<FactoryCalendarDay> {
  const existing = await db
    .prepare(`SELECT * FROM factory_calendar_days WHERE cal_date = ?1`)
    .bind(dateStr)
    .first<FactoryCalendarDay>();
  if (existing) return existing;

  const fallback = buildDefaultCalendarDay(dateStr, nowIsoUtc());
  await db
    .prepare(
      `INSERT OR IGNORE INTO factory_calendar_days
        (cal_date, year, weekday, day_type, is_sunday, is_public_holiday, wage_multiplier, holiday_name, source, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    )
    .bind(
      fallback.cal_date,
      fallback.year,
      fallback.weekday,
      fallback.day_type,
      fallback.is_sunday,
      fallback.is_public_holiday,
      fallback.wage_multiplier,
      fallback.holiday_name,
      fallback.source,
      fallback.updated_at,
    )
    .run();
  return fallback;
}

/** 返回给日报/周报/UI 的易读日期类型标签（严格使用“厂”术语） */
export function formatCalendarDayBadge(day: FactoryCalendarDay): string {
  switch (day.day_type) {
    case "statutory_holiday":
      // 2026-12-29 合规口径：厂区晚间/节假日弹性出勤统一按调休结余管理，界面文案不显示“3倍/2倍”等容易引发加班费误解的字样
      return day.wage_multiplier === 3
        ? `法定假期·${day.holiday_name || "公众假日"}`
        : `假期调休·${day.holiday_name || "公众假日"}`;
    case "adjusted_workday":
      return `调休补班(${day.holiday_name || "工作日"})`;
    case "rest_sunday":
      return "周日(厂区休息日)";
    case "company_holiday":
      return `厂区放假·${day.holiday_name || "调休"}`;
    default:
      return day.weekday === 6 ? "周六(正常工作日)" : "工作日";
  }
}

/** 从 holiday-cn（静态 CDN 主源）+ timor.tech（可选 wage 倍数补充源）同步整年法定节假日与调休数据 */
export async function syncYearHolidaysFromRemote(
  db: D1Database,
  year: number,
): Promise<{ ok: boolean; count: number; detail: string }> {
  const cdnUrls = [
    `https://fastly.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${year}.json`,
    `https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${year}.json`,
  ];

  let holidayDays: HolidayCnItem[] | null = null;
  for (const url of cdnUrls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (res.status === 404) {
        return { ok: false, count: 0, detail: `${year}.json not published yet` };
      }
      if (!res.ok) continue;
      const parsed = (await res.json()) as HolidayCnResponse;
      if (Array.isArray(parsed.days)) {
        holidayDays = parsed.days;
        break;
      }
    } catch {
      // 尝试下一个 CDN 源
    }
  }

  // 辅助读取 timor.tech 的 wage 倍数（区分 3 倍法定假与 2 倍调休假），失败不影响主流程
  const timorWageMap = new Map<string, number>();
  try {
    const tRes = await fetch(`https://timor.tech/api/holiday/year/${year}/`, {
      signal: AbortSignal.timeout(5000),
    });
    if (tRes.ok) {
      const tJson = (await tRes.json()) as TimorYearResponse;
      if (tJson.code === 0 && tJson.holiday) {
        for (const entry of Object.values(tJson.holiday)) {
          if (entry?.date && typeof entry.wage === "number") {
            timorWageMap.set(entry.date, entry.wage);
          }
        }
      }
    }
  } catch {
    // ignore optional timor lookup failure
  }

  if (!holidayDays || holidayDays.length === 0) {
    return { ok: false, count: 0, detail: `no holiday data for ${year}` };
  }

  const nowIso = nowIsoUtc();
  const stmts: D1PreparedStatement[] = [];
  for (const item of holidayDays) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(item.date)) continue;
    const weekday = computeWeekday(item.date);
    const isSunday = weekday === 7 ? 1 : 0;
    const isOff = Boolean(item.isOffDay);
    const dayType: CalendarDayType = isOff ? "statutory_holiday" : "adjusted_workday";
    const isPublicHoliday = isOff ? 1 : 0;
    const wageFromTimor = timorWageMap.get(item.date);
    const wageMultiplier = isOff
      ? wageFromTimor === 2 || wageFromTimor === 3
        ? wageFromTimor
        : 3
      : 1;
    const label = isOff ? item.name : `${item.name}补班`;

    // 若人工已手动覆写过该日 (source='manual_override')，不覆盖
    stmts.push(
      db
        .prepare(
          `INSERT INTO factory_calendar_days
            (cal_date, year, weekday, day_type, is_sunday, is_public_holiday, wage_multiplier, holiday_name, source, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'holiday_cn', ?9)
           ON CONFLICT(cal_date) DO UPDATE SET
             weekday = excluded.weekday,
             day_type = excluded.day_type,
             is_sunday = excluded.is_sunday,
             is_public_holiday = excluded.is_public_holiday,
             wage_multiplier = excluded.wage_multiplier,
             holiday_name = excluded.holiday_name,
             source = excluded.source,
             updated_at = excluded.updated_at
           WHERE factory_calendar_days.source != 'manual_override'`,
        )
        .bind(
          item.date,
          Number(item.date.slice(0, 4)),
          weekday,
          dayType,
          isSunday,
          isPublicHoliday,
          wageMultiplier,
          label,
          nowIso,
        ),
    );
  }

  if (stmts.length > 0) {
    await db.batch(stmts);
  }
  return { ok: true, count: stmts.length, detail: `synced ${stmts.length} days for ${year}` };
}

/**
 * 每日 23:00~23:10（北京时间）执行的兜底日历复核任务：
 * 1. 确保“明天”在 factory_calendar_days 中已有明确日历记录；
 * 2. 尝试同步当年与明年的最新官方节假日 JSON（捕捉年中临时假期变更或年末新发布放假安排）。
 */
export async function maybeNightlyCalendarSync(
  env: Env,
  siteId: string,
  todayStr: string,
  minsOfDay: number,
  nowMs: number,
): Promise<void> {
  if (minsOfDay < 23 * 60 || minsOfDay > 23 * 60 + 10) return;

  const stateKey = `factory_calendar_nightly_sync:${siteId}:${todayStr}`;
  const prev = await getAlertState(env.VIDEO_DB, stateKey);
  if (prev?.status === "ok") return;

  const tomorrowMs = Date.parse(`${todayStr}T12:00:00.000+08:00`) + 86_400_000;
  const tomorrowStr = new Date(tomorrowMs + 8 * 3600_000).toISOString().slice(0, 10);
  const currentYear = Number(todayStr.slice(0, 4));
  const nextYear = currentYear + 1;

  const syncCur = await syncYearHolidaysFromRemote(env.VIDEO_DB, currentYear);
  const syncNext = await syncYearHolidaysFromRemote(env.VIDEO_DB, nextYear);
  await ensureFactoryCalendarDay(env.VIDEO_DB, tomorrowStr);

  await upsertAlertState(env.VIDEO_DB, {
    alertKey: stateKey,
    siteId,
    alertType: "factory_calendar_sync",
    status: "ok",
    lastTriggeredAt: nowIsoUtc(),
    lastNotifiedAt: null,
    lastResolvedAt: nowIsoUtc(),
    lastMessage: `${syncCur.detail}; ${syncNext.detail}`,
    updatedAt: new Date(nowMs).toISOString(),
  });
}

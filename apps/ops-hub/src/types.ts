export interface SecretsStoreSecretBinding {
  get(): Promise<string>;
}

export interface Env {
  ASSETS: Fetcher;
  CLOUDFLARE_ACCOUNT_ID: string;
  AI_GATEWAY_NAME: string;
  DEFAULT_SITE_CODE: string;
  CORE_DB: D1Database;
  VIDEO_R2?: R2Bucket;
  GEMINI_API_KEY_SECRET: SecretsStoreSecretBinding;
  VEG_FEISHU_WEBHOOK_SECRET?: SecretsStoreSecretBinding;
}

export type UserRole = "admin" | "leader" | "member";

export interface AuthUser {
  openId: string;
  name: string;
  role: UserRole;
  departmentNames: string[];
}

export type DurationMode = "full_day" | "half_day" | "hourly";

export type OpsDomain = "labor" | "fish" | "veg";

export type DraftStatus = "none" | "clarifying" | "ready" | "submitted";

export interface LaborWorkerRow {
  id: string;
  siteCode: string;
  name: string;
  skillTag: string;
  phone: string | null;
  idCard: string | null;
  defaultDailyRateFen: number | null;
  status: "active" | "inactive";
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface LaborWorkLogRow {
  id: string;
  siteCode: string;
  workDate: string;
  workerId: string;
  workerName: string;
  zone: string;
  taskDesc: string;
  durationMode: DurationMode;
  hours: number;
  workUnits: number;
  recorderOpenId: string;
  recorderName: string;
  status: "active" | "deleted";
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface LaborDailyPlanRow {
  id: string;
  siteCode: string;
  planDate: string;
  plannedHeadcount: number;
  planNote: string;
  plannedWorkers: string[];
  recorderOpenId: string;
  recorderName: string;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface DraftLaborEntry {
  tempId: string;
  workerName: string;
  matchedWorkerId: string | null;
  isNewWorker: boolean;
  newWorkerPhone?: string | null;
  newWorkerIdCard?: string | null;
  zone: string;
  taskDesc: string;
  durationMode: DurationMode;
  hours: number;
  workUnits: number;
}

export interface DraftTomorrowPlan {
  planDate: string;
  plannedHeadcount: number;
  planNote: string;
  plannedWorkers: string[];
}

export interface DraftLaborPayload {
  workDate: string;
  entries: DraftLaborEntry[];
  tomorrowPlan: DraftTomorrowPlan | null;
  missingItems: string[];
  notes: string;
}

export interface OpsSessionSummary {
  id: string;
  siteCode: string;
  domain: OpsDomain;
  operatorOpenId: string;
  operatorName: string;
  title: string;
  status: "clarifying" | "ready" | "submitted" | "query_only";
  lastInteractionId: string | null;
  draftPayload: DraftLaborPayload | null;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface OpsMessageRecord {
  id: string;
  sessionId: string;
  role: "user" | "assistant";
  content: string;
  draftSnapshot: DraftLaborPayload | null;
  interactionId: string | null;
  createdAtUtc: string;
}

export interface OpsRetryItem {
  id: string;
  sessionId: string;
  content: string;
  status: "pending" | "processing" | "succeeded" | "failed";
  attemptCount: number;
  maxAttempts: number;
  nextRetryAtUtc: string;
  lastError: string | null;
}

export function nowIsoUtc(): string {
  return new Date().toISOString();
}

/**
 * 返回北京时间 (UTC+8) 的 YYYY-MM-DD 日期字符串。
 * 经验备注：基地用工业务按北京时间零点切分“今天 / 昨天”，
 * 必须显式偏移 +8 小时，不能直接使用 Worker 默认的 UTC 日期。
 */
export function getBeijingDateStr(offsetDays = 0): string {
  const now = new Date();
  const beijingMs = now.getTime() + 8 * 3600 * 1000 + offsetDays * 86400 * 1000;
  return new Date(beijingMs).toISOString().slice(0, 10);
}

export function addDaysToDateStr(dateStr: string, days: number): string {
  const ms = Date.parse(`${dateStr}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) return dateStr;
  return new Date(ms + days * 86400 * 1000).toISOString().slice(0, 10);
}

const WEEKDAY_NAMES_ZH = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"] as const;

export interface BeijingTimeContext {
  timezoneLabel: string;
  nowDateTimeStr: string;
  today: string;
  yesterday: string;
  weekdayName: string;
  thisWeekStart: string;
  thisWeekEnd: string;
  lastWeekStart: string;
  lastWeekEnd: string;
  twoWeeksAgoStart: string;
  twoWeeksAgoEnd: string;
}

/**
 * 计算基地所在北京时间 (UTC+8, Asia/Shanghai) 的精确当前时间与自然周边界（每周从周一开始、周日结束）。
 */
export function getBeijingTimeContext(): BeijingTimeContext {
  const bjtDate = new Date(Date.now() + 8 * 3600 * 1000);
  const iso = bjtDate.toISOString();
  const today = iso.slice(0, 10);
  const nowDateTimeStr = `${today} ${iso.slice(11, 19)}`;
  const yesterday = addDaysToDateStr(today, -1);
  const dow = bjtDate.getUTCDay(); // 0=周日, 1=周一, ..., 6=周六
  const daysSinceMonday = (dow + 6) % 7;
  const thisWeekStart = addDaysToDateStr(today, -daysSinceMonday);
  const thisWeekEnd = addDaysToDateStr(thisWeekStart, 6);
  const lastWeekStart = addDaysToDateStr(thisWeekStart, -7);
  const lastWeekEnd = addDaysToDateStr(thisWeekStart, -1);
  const twoWeeksAgoStart = addDaysToDateStr(thisWeekStart, -14);
  const twoWeeksAgoEnd = addDaysToDateStr(thisWeekStart, -8);

  return {
    timezoneLabel: "北京时间 (Asia/Shanghai, UTC+8)",
    nowDateTimeStr,
    today,
    yesterday,
    weekdayName: WEEKDAY_NAMES_ZH[dow],
    thisWeekStart,
    thisWeekEnd,
    lastWeekStart,
    lastWeekEnd,
    twoWeeksAgoStart,
    twoWeeksAgoEnd,
  };
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

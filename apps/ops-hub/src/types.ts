export interface SecretsStoreSecretBinding {
  get(): Promise<string>;
}

export interface Env {
  ASSETS: Fetcher;
  CLOUDFLARE_ACCOUNT_ID: string;
  AI_GATEWAY_NAME: string;
  DEFAULT_SITE_CODE: string;
  CORE_DB: D1Database;
  GEMINI_API_KEY_SECRET: SecretsStoreSecretBinding;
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

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

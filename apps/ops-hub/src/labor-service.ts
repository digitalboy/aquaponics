import {
  type AuthUser,
  type DraftLaborPayload,
  type DurationMode,
  type Env,
  type LaborDailyPlanRow,
  type LaborWorkLogRow,
  type LaborWorkerRow,
  addDaysToDateStr,
  getBeijingDateStr,
  nowIsoUtc,
} from "./types";

export class BusinessError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function isValidDateStr(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

export function checkWritableDate(
  workDate: string,
  user: AuthUser,
): { ok: true } | { ok: false; message: string } {
  if (!isValidDateStr(workDate)) {
    return { ok: false, message: `日期格式无效（${workDate}），请提供正确的年月日。` };
  }
  if (user.role === "admin") {
    return { ok: true };
  }
  const today = getBeijingDateStr(0);
  const yesterday = getBeijingDateStr(-1);
  if (workDate !== today && workDate !== yesterday) {
    return {
      ok: false,
      message: `超过补录与修改期限：普通带班同事仅允许填报或修改今天（${today}）和昨天（${yesterday}）的数据，${workDate} 的记录请联系管理员修改。`,
    };
  }
  return { ok: true };
}

export function normalizeDuration(
  mode: DurationMode,
  rawHours?: number | null,
): { durationMode: DurationMode; hours: number; workUnits: number } {
  if (mode === "full_day") {
    return { durationMode: "full_day", hours: 8, workUnits: 1 };
  }
  if (mode === "half_day") {
    return { durationMode: "half_day", hours: 4, workUnits: 0.5 };
  }
  const h = Number.isFinite(rawHours) && (rawHours ?? 0) > 0 ? Number(rawHours) : 8;
  const clampedHours = Math.round(Math.min(24, Math.max(0.5, h)) * 10) / 10;
  const workUnits = Math.round((clampedHours / 8) * 1000) / 1000;
  return { durationMode: "hourly", hours: clampedHours, workUnits };
}

function mapWorkerRow(row: Record<string, unknown>): LaborWorkerRow {
  return {
    id: String(row.id),
    siteCode: String(row.site_code),
    name: String(row.name),
    skillTag: String(row.skill_tag ?? "普通"),
    phone: row.phone ? String(row.phone) : null,
    idCard: row.id_card ? String(row.id_card) : null,
    defaultDailyRateFen:
      row.default_daily_rate_fen === null || row.default_daily_rate_fen === undefined
        ? null
        : Number(row.default_daily_rate_fen),
    status: String(row.status) === "inactive" ? "inactive" : "active",
    createdAtUtc: String(row.created_at_utc),
    updatedAtUtc: String(row.updated_at_utc),
  };
}

function mapWorkLogRow(row: Record<string, unknown>): LaborWorkLogRow {
  return {
    id: String(row.id),
    siteCode: String(row.site_code),
    workDate: String(row.work_date),
    workerId: String(row.worker_id),
    workerName: String(row.worker_name),
    zone: String(row.zone),
    taskDesc: String(row.task_desc),
    durationMode: (String(row.duration_mode) || "full_day") as DurationMode,
    hours: Number(row.hours ?? 8),
    workUnits: Number(row.work_units ?? 1),
    recorderOpenId: String(row.recorder_open_id),
    recorderName: String(row.recorder_name),
    status: String(row.status) === "deleted" ? "deleted" : "active",
    createdAtUtc: String(row.created_at_utc),
    updatedAtUtc: String(row.updated_at_utc),
  };
}

function mapPlanRow(row: Record<string, unknown>): LaborDailyPlanRow {
  let plannedWorkers: string[] = [];
  if (typeof row.planned_workers_json === "string" && row.planned_workers_json.trim()) {
    try {
      const parsed = JSON.parse(row.planned_workers_json) as unknown;
      if (Array.isArray(parsed)) {
        plannedWorkers = parsed.map((x) => String(x).trim()).filter(Boolean);
      }
    } catch {
      plannedWorkers = [];
    }
  }
  return {
    id: String(row.id),
    siteCode: String(row.site_code),
    planDate: String(row.plan_date),
    plannedHeadcount: Number(row.planned_headcount ?? 0),
    planNote: String(row.plan_note ?? ""),
    plannedWorkers,
    recorderOpenId: String(row.recorder_open_id),
    recorderName: String(row.recorder_name),
    createdAtUtc: String(row.created_at_utc),
    updatedAtUtc: String(row.updated_at_utc),
  };
}

export async function listActiveWorkers(
  env: Env,
  siteCode = env.DEFAULT_SITE_CODE || "GM01",
): Promise<LaborWorkerRow[]> {
  const res = await env.CORE_DB.prepare(
    `SELECT * FROM labor_workers WHERE site_code = ? AND status = 'active' ORDER BY name ASC`,
  )
    .bind(siteCode)
    .all<Record<string, unknown>>();
  return (res.results ?? []).map(mapWorkerRow);
}

async function resolveOrCreateWorker(
  env: Env,
  siteCode: string,
  rawName: string,
  identity?: { phone?: string | null; idCard?: string | null },
): Promise<{ worker: LaborWorkerRow; created: boolean }> {
  const name = rawName.trim();
  if (!name) {
    throw new BusinessError("临时工姓名不能为空");
  }
  const existing = await env.CORE_DB.prepare(
    `SELECT * FROM labor_workers WHERE site_code = ? AND name = ? LIMIT 1`,
  )
    .bind(siteCode, name)
    .first<Record<string, unknown>>();

  if (existing) {
    if (String(existing.status) !== "active") {
      const now = nowIsoUtc();
      await env.CORE_DB.prepare(
        `UPDATE labor_workers SET status = 'active', updated_at_utc = ? WHERE id = ?`,
      )
        .bind(now, String(existing.id))
        .run();
    }
    return { worker: mapWorkerRow(existing), created: false };
  }

  // 经验备注：新建临时工档案必须提供手机号或身份证号（至少一项），防止同名人员混淆算错工资
  const phone = identity?.phone?.trim() || null;
  const idCard = identity?.idCard?.trim() || null;
  if (!phone && !idCard) {
    throw new BusinessError(
      `新临时工【${name}】尚未建档，必须提供手机号码或身份证号（至少一项）才能建档，防止同名混淆。`,
    );
  }
  if (phone && !/^1\d{10}$/.test(phone)) {
    throw new BusinessError(`新临时工【${name}】的手机号格式不正确（应为11位数字）。`);
  }
  if (idCard && !/^[0-9Xx]{15,18}$/.test(idCard)) {
    throw new BusinessError(`新临时工【${name}】的身份证号格式不正确（应为15至18位）。`);
  }

  const now = nowIsoUtc();
  const id = `lw_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  await env.CORE_DB.prepare(
    `INSERT INTO labor_workers (id, site_code, name, skill_tag, phone, id_card, status, created_at_utc, updated_at_utc)
     VALUES (?, ?, ?, '普通', ?, ?, 'active', ?, ?)`,
  )
    .bind(id, siteCode, name, phone, idCard, now, now)
    .run();

  return {
    worker: {
      id,
      siteCode,
      name,
      skillTag: "普通",
      phone,
      idCard,
      defaultDailyRateFen: null,
      status: "active",
      createdAtUtc: now,
      updatedAtUtc: now,
    },
    created: true,
  };
}

async function writeAuditLog(
  env: Env,
  params: {
    siteCode: string;
    targetTable: string;
    targetId: string;
    action: "create" | "update" | "delete";
    before: unknown;
    after: unknown;
    reason: string;
    user: AuthUser;
  },
): Promise<void> {
  const id = `la_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  await env.CORE_DB.prepare(
    `INSERT INTO labor_audit_logs
      (id, site_code, target_table, target_id, action, before_json, after_json, reason, operator_open_id, operator_name, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      params.siteCode,
      params.targetTable,
      params.targetId,
      params.action,
      params.before ? JSON.stringify(params.before) : null,
      params.after ? JSON.stringify(params.after) : null,
      params.reason,
      params.user.openId,
      params.user.name,
      nowIsoUtc(),
    )
    .run();
}

export async function submitLaborDraft(
  env: Env,
  user: AuthUser,
  draft: DraftLaborPayload,
  reason = "问答确认提交",
): Promise<{
  savedLogs: LaborWorkLogRow[];
  savedPlan: LaborDailyPlanRow | null;
  newlyCreatedWorkers: string[];
}> {
  const siteCode = env.DEFAULT_SITE_CODE || "GM01";
  const dateCheck = checkWritableDate(draft.workDate, user);
  if (!dateCheck.ok) {
    throw new BusinessError(dateCheck.message, 403);
  }
  if (!draft.entries || draft.entries.length === 0) {
    throw new BusinessError("至少需要一条有效的临时工用工明细才能提交。");
  }

  const now = nowIsoUtc();
  const savedLogs: LaborWorkLogRow[] = [];
  const newlyCreatedWorkers: string[] = [];

  for (const entry of draft.entries) {
    const zone = entry.zone.trim();
    const taskDesc = entry.taskDesc.trim();
    if (!entry.workerName.trim() || !zone || !taskDesc) {
      throw new BusinessError("每条用工记录都必须包含工人姓名、工作区域和工作内容。");
    }

    const { worker, created } = await resolveOrCreateWorker(env, siteCode, entry.workerName, {
      phone: entry.newWorkerPhone,
      idCard: entry.newWorkerIdCard,
    });
    if (created) newlyCreatedWorkers.push(worker.name);

    const norm = normalizeDuration(entry.durationMode, entry.hours);
    const id = `ll_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

    await env.CORE_DB.prepare(
      `INSERT INTO labor_work_logs
        (id, site_code, work_date, worker_id, worker_name, zone, task_desc, duration_mode, hours, work_units, recorder_open_id, recorder_name, status, created_at_utc, updated_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
    )
      .bind(
        id,
        siteCode,
        draft.workDate,
        worker.id,
        worker.name,
        zone,
        taskDesc,
        norm.durationMode,
        norm.hours,
        norm.workUnits,
        user.openId,
        user.name,
        now,
        now,
      )
      .run();

    const row: LaborWorkLogRow = {
      id,
      siteCode,
      workDate: draft.workDate,
      workerId: worker.id,
      workerName: worker.name,
      zone,
      taskDesc,
      durationMode: norm.durationMode,
      hours: norm.hours,
      workUnits: norm.workUnits,
      recorderOpenId: user.openId,
      recorderName: user.name,
      status: "active",
      createdAtUtc: now,
      updatedAtUtc: now,
    };
    savedLogs.push(row);

    await writeAuditLog(env, {
      siteCode,
      targetTable: "labor_work_logs",
      targetId: id,
      action: "create",
      before: null,
      after: row,
      reason,
      user,
    });
  }

  let savedPlan: LaborDailyPlanRow | null = null;
  if (draft.tomorrowPlan && Number.isFinite(draft.tomorrowPlan.plannedHeadcount)) {
    const planDate = isValidDateStr(draft.tomorrowPlan.planDate)
      ? draft.tomorrowPlan.planDate
      : addDaysToDateStr(draft.workDate, 1);
    const planId = `lp_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const headcount = Math.max(0, Math.round(draft.tomorrowPlan.plannedHeadcount));
    const planNote = draft.tomorrowPlan.planNote?.trim() || "";
    const plannedWorkers = (draft.tomorrowPlan.plannedWorkers ?? [])
      .map((w) => w.trim())
      .filter(Boolean);

    await env.CORE_DB.prepare(
      `INSERT INTO labor_daily_plans
        (id, site_code, plan_date, planned_headcount, plan_note, planned_workers_json, recorder_open_id, recorder_name, created_at_utc, updated_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (site_code, plan_date, recorder_open_id) DO UPDATE SET
         planned_headcount = excluded.planned_headcount,
         plan_note = excluded.plan_note,
         planned_workers_json = excluded.planned_workers_json,
         recorder_name = excluded.recorder_name,
         updated_at_utc = excluded.updated_at_utc`,
    )
      .bind(
        planId,
        siteCode,
        planDate,
        headcount,
        planNote,
        JSON.stringify(plannedWorkers),
        user.openId,
        user.name,
        now,
        now,
      )
      .run();

    savedPlan = {
      id: planId,
      siteCode,
      planDate,
      plannedHeadcount: headcount,
      planNote,
      plannedWorkers,
      recorderOpenId: user.openId,
      recorderName: user.name,
      createdAtUtc: now,
      updatedAtUtc: now,
    };
  }

  return { savedLogs, savedPlan, newlyCreatedWorkers };
}

export async function updateLaborLog(
  env: Env,
  user: AuthUser,
  logId: string,
  patch: {
    workDate?: string;
    workerName?: string;
    zone?: string;
    taskDesc?: string;
    durationMode?: DurationMode;
    hours?: number;
    reason?: string;
  },
): Promise<LaborWorkLogRow> {
  const existingRow = await env.CORE_DB.prepare(
    `SELECT * FROM labor_work_logs WHERE id = ? AND status = 'active' LIMIT 1`,
  )
    .bind(logId)
    .first<Record<string, unknown>>();
  if (!existingRow) {
    throw new BusinessError("未找到对应的用工记录，可能已被删除。", 404);
  }
  const existing = mapWorkLogRow(existingRow);

  const origDateCheck = checkWritableDate(existing.workDate, user);
  if (!origDateCheck.ok) {
    throw new BusinessError(origDateCheck.message, 403);
  }
  const nextDate = patch.workDate?.trim() || existing.workDate;
  const nextDateCheck = checkWritableDate(nextDate, user);
  if (!nextDateCheck.ok) {
    throw new BusinessError(nextDateCheck.message, 403);
  }

  let nextWorkerId = existing.workerId;
  let nextWorkerName = existing.workerName;
  if (patch.workerName && patch.workerName.trim() !== existing.workerName) {
    const resolved = await resolveOrCreateWorker(env, existing.siteCode, patch.workerName);
    nextWorkerId = resolved.worker.id;
    nextWorkerName = resolved.worker.name;
  }

  const nextZone = patch.zone?.trim() || existing.zone;
  const nextTask = patch.taskDesc?.trim() || existing.taskDesc;
  const nextMode = patch.durationMode ?? existing.durationMode;
  const norm = normalizeDuration(nextMode, patch.hours ?? existing.hours);
  const now = nowIsoUtc();

  await env.CORE_DB.prepare(
    `UPDATE labor_work_logs
     SET work_date = ?, worker_id = ?, worker_name = ?, zone = ?, task_desc = ?,
         duration_mode = ?, hours = ?, work_units = ?, updated_at_utc = ?
     WHERE id = ?`,
  )
    .bind(
      nextDate,
      nextWorkerId,
      nextWorkerName,
      nextZone,
      nextTask,
      norm.durationMode,
      norm.hours,
      norm.workUnits,
      now,
      logId,
    )
    .run();

  const updated: LaborWorkLogRow = {
    ...existing,
    workDate: nextDate,
    workerId: nextWorkerId,
    workerName: nextWorkerName,
    zone: nextZone,
    taskDesc: nextTask,
    durationMode: norm.durationMode,
    hours: norm.hours,
    workUnits: norm.workUnits,
    updatedAtUtc: now,
  };

  await writeAuditLog(env, {
    siteCode: existing.siteCode,
    targetTable: "labor_work_logs",
    targetId: logId,
    action: "update",
    before: existing,
    after: updated,
    reason: patch.reason?.trim() || "手动修改记录",
    user,
  });

  return updated;
}

export async function softDeleteLaborLog(
  env: Env,
  user: AuthUser,
  logId: string,
  confirmWorkerName: string,
  reason = "删除误填记录",
): Promise<void> {
  const existingRow = await env.CORE_DB.prepare(
    `SELECT * FROM labor_work_logs WHERE id = ? AND status = 'active' LIMIT 1`,
  )
    .bind(logId)
    .first<Record<string, unknown>>();
  if (!existingRow) {
    throw new BusinessError("未找到对应的用工记录。", 404);
  }
  const existing = mapWorkLogRow(existingRow);

  if (confirmWorkerName.trim() !== existing.workerName) {
    throw new BusinessError(
      `删除失败：必须手工输入员工姓名「${existing.workerName}」，一字不能错。`,
      400,
    );
  }

  const dateCheck = checkWritableDate(existing.workDate, user);
  if (!dateCheck.ok) {
    throw new BusinessError(dateCheck.message, 403);
  }

  const now = nowIsoUtc();
  await env.CORE_DB.prepare(
    `UPDATE labor_work_logs SET status = 'deleted', updated_at_utc = ? WHERE id = ?`,
  )
    .bind(now, logId)
    .run();

  await writeAuditLog(env, {
    siteCode: existing.siteCode,
    targetTable: "labor_work_logs",
    targetId: logId,
    action: "delete",
    before: existing,
    after: { ...existing, status: "deleted", updatedAtUtc: now },
    reason,
    user,
  });
}

export async function queryLaborLogs(
  env: Env,
  filters: {
    siteCode?: string;
    startDate?: string;
    endDate?: string;
    workerName?: string;
    zone?: string;
    limit?: number;
  },
): Promise<LaborWorkLogRow[]> {
  const siteCode = filters.siteCode || env.DEFAULT_SITE_CODE || "GM01";
  const clauses = ["site_code = ?", "status = 'active'"];
  const binds: unknown[] = [siteCode];

  if (filters.startDate && isValidDateStr(filters.startDate)) {
    clauses.push("work_date >= ?");
    binds.push(filters.startDate);
  }
  if (filters.endDate && isValidDateStr(filters.endDate)) {
    clauses.push("work_date <= ?");
    binds.push(filters.endDate);
  }
  if (filters.workerName?.trim()) {
    clauses.push("worker_name LIKE ?");
    binds.push(`%${filters.workerName.trim()}%`);
  }
  if (filters.zone?.trim()) {
    clauses.push("zone LIKE ?");
    binds.push(`%${filters.zone.trim()}%`);
  }

  const limit = Math.min(200, Math.max(1, filters.limit ?? 100));
  binds.push(limit);

  const res = await env.CORE_DB.prepare(
    `SELECT * FROM labor_work_logs WHERE ${clauses.join(" AND ")} ORDER BY work_date DESC, created_at_utc DESC LIMIT ?`,
  )
    .bind(...binds)
    .all<Record<string, unknown>>();
  return (res.results ?? []).map(mapWorkLogRow);
}

export async function queryLaborSummary(
  env: Env,
  filters: {
    siteCode?: string;
    startDate: string;
    endDate: string;
    workerName?: string;
    zone?: string;
  },
): Promise<{
  startDate: string;
  endDate: string;
  totalEntries: number;
  distinctWorkers: number;
  totalHours: number;
  totalWorkUnits: number;
  byWorker: Array<{
    workerName: string;
    entries: number;
    totalHours: number;
    totalWorkUnits: number;
    zones: string[];
  }>;
  byDate: Array<{
    workDate: string;
    distinctWorkers: number;
    totalWorkUnits: number;
  }>;
}> {
  const logs = await queryLaborLogs(env, {
    siteCode: filters.siteCode,
    startDate: filters.startDate,
    endDate: filters.endDate,
    workerName: filters.workerName,
    zone: filters.zone,
    limit: 200,
  });

  const workerMap = new Map<
    string,
    { workerName: string; entries: number; totalHours: number; totalWorkUnits: number; zones: Set<string> }
  >();
  const dateMap = new Map<string, { workers: Set<string>; totalWorkUnits: number }>();

  let totalHours = 0;
  let totalWorkUnits = 0;

  for (const log of logs) {
    totalHours += log.hours;
    totalWorkUnits += log.workUnits;

    const w = workerMap.get(log.workerName) ?? {
      workerName: log.workerName,
      entries: 0,
      totalHours: 0,
      totalWorkUnits: 0,
      zones: new Set<string>(),
    };
    w.entries += 1;
    w.totalHours += log.hours;
    w.totalWorkUnits += log.workUnits;
    w.zones.add(log.zone);
    workerMap.set(log.workerName, w);

    const d = dateMap.get(log.workDate) ?? { workers: new Set<string>(), totalWorkUnits: 0 };
    d.workers.add(log.workerName);
    d.totalWorkUnits += log.workUnits;
    dateMap.set(log.workDate, d);
  }

  return {
    startDate: filters.startDate,
    endDate: filters.endDate,
    totalEntries: logs.length,
    distinctWorkers: workerMap.size,
    totalHours: Math.round(totalHours * 100) / 100,
    totalWorkUnits: Math.round(totalWorkUnits * 1000) / 1000,
    byWorker: [...workerMap.values()]
      .map((w) => ({
        workerName: w.workerName,
        entries: w.entries,
        totalHours: Math.round(w.totalHours * 100) / 100,
        totalWorkUnits: Math.round(w.totalWorkUnits * 1000) / 1000,
        zones: [...w.zones],
      }))
      .sort((a, b) => b.totalWorkUnits - a.totalWorkUnits),
    byDate: [...dateMap.entries()]
      .map(([workDate, d]) => ({
        workDate,
        distinctWorkers: d.workers.size,
        totalWorkUnits: Math.round(d.totalWorkUnits * 1000) / 1000,
      }))
      .sort((a, b) => b.workDate.localeCompare(a.workDate)),
  };
}

export async function queryDailyPlans(
  env: Env,
  planDate: string,
  siteCode = env.DEFAULT_SITE_CODE || "GM01",
): Promise<LaborDailyPlanRow[]> {
  const res = await env.CORE_DB.prepare(
    `SELECT * FROM labor_daily_plans WHERE site_code = ? AND plan_date = ? ORDER BY updated_at_utc DESC`,
  )
    .bind(siteCode, planDate)
    .all<Record<string, unknown>>();
  return (res.results ?? []).map(mapPlanRow);
}

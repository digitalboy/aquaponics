import { BusinessError } from "./labor-service";
import { type AuthUser, type Env, getBeijingDateStr, nowIsoUtc } from "./types";
import type {
  HydroRacewayAsset,
  VegAllocationRow,
  VegBatchRow,
  VegBatchStatus,
  VegCompletenessStatus,
  VegContainerRow,
  VegContainerType,
  VegCultivationMode,
  VegDatePrecision,
  VegEventRow,
  VegEventSeverity,
  VegEventType,
  VegItemType,
  VegProcurementRow,
  VegPropagationMode,
} from "./veg-types";

function newVegId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

/**
 * 计算批次完整度：
 * - complete: 有源头（采购或上游育苗批次）且有精确/大概日期
 * - partial: 仅有源头或仅有日期
 * - unlinked: 两者皆缺
 */
export function computeBatchCompleteness(params: {
  sourceProcurementId: string | null;
  parentBatchId: string | null;
  startedDateApprox: string | null;
  datePrecision: VegDatePrecision;
}): VegCompletenessStatus {
  const hasSource = Boolean(params.sourceProcurementId || params.parentBatchId);
  const hasDate = Boolean(params.startedDateApprox) && params.datePrecision !== "unknown";
  if (hasSource && hasDate) return "complete";
  if (hasSource || hasDate) return "partial";
  return "unlinked";
}

function mapContainer(row: Record<string, unknown>): VegContainerRow {
  return {
    id: String(row.id),
    siteCode: String(row.site_code),
    buildingId: String(row.building_id),
    zoneName: String(row.zone_name),
    containerType: String(row.container_type) as VegContainerType,
    code: String(row.code),
    name: String(row.name),
    lengthM: row.length_m !== null && row.length_m !== undefined ? Number(row.length_m) : null,
    widthM: row.width_m !== null && row.width_m !== undefined ? Number(row.width_m) : null,
    status: String(row.status) === "retired" ? "retired" : "active",
    note: String(row.note ?? ""),
    createdAtUtc: String(row.created_at_utc),
    updatedAtUtc: String(row.updated_at_utc),
  };
}

function mapProcurement(row: Record<string, unknown>): VegProcurementRow {
  return {
    id: String(row.id),
    siteCode: String(row.site_code),
    supplierName: String(row.supplier_name),
    itemName: String(row.item_name),
    itemType: String(row.item_type) as VegItemType,
    cropName: String(row.crop_name ?? ""),
    quantity: row.quantity !== null && row.quantity !== undefined ? Number(row.quantity) : null,
    unit: String(row.unit ?? ""),
    arrivedDateApprox: row.arrived_date_approx ? String(row.arrived_date_approx) : null,
    datePrecision: (String(row.date_precision) || "exact") as VegDatePrecision,
    procurementRef: String(row.procurement_ref ?? ""),
    note: String(row.note ?? ""),
    recorderOpenId: String(row.recorder_open_id),
    recorderName: String(row.recorder_name),
    createdAtUtc: String(row.created_at_utc),
    updatedAtUtc: String(row.updated_at_utc),
  };
}

function mapAllocation(row: Record<string, unknown>): VegAllocationRow {
  return {
    id: String(row.id),
    siteCode: String(row.site_code),
    batchId: String(row.batch_id),
    targetType:
      String(row.target_type) === "veg_container" ? "veg_container" : "asset_raceway",
    assetId: row.asset_id ? String(row.asset_id) : null,
    containerId: row.container_id ? String(row.container_id) : null,
    rangeStartM:
      row.range_start_m !== null && row.range_start_m !== undefined
        ? Number(row.range_start_m)
        : null,
    rangeEndM:
      row.range_end_m !== null && row.range_end_m !== undefined
        ? Number(row.range_end_m)
        : null,
    slotLabel: String(row.slot_label ?? ""),
    boardCount:
      row.board_count !== null && row.board_count !== undefined ? Number(row.board_count) : null,
    placedAtUtc: String(row.placed_at_utc),
    clearedAtUtc: row.cleared_at_utc ? String(row.cleared_at_utc) : null,
    note: String(row.note ?? ""),
    createdAtUtc: String(row.created_at_utc),
    updatedAtUtc: String(row.updated_at_utc),
  };
}

function mapBatch(row: Record<string, unknown>): VegBatchRow {
  return {
    id: String(row.id),
    siteCode: String(row.site_code),
    batchCode: String(row.batch_code),
    cropName: String(row.crop_name),
    cultivationMode: String(row.cultivation_mode) as VegCultivationMode,
    propagationMode: (String(row.propagation_mode) || "unknown") as VegPropagationMode,
    sourceProcurementId: row.source_procurement_id ? String(row.source_procurement_id) : null,
    parentBatchId: row.parent_batch_id ? String(row.parent_batch_id) : null,
    startedDateApprox: row.started_date_approx ? String(row.started_date_approx) : null,
    datePrecision: (String(row.date_precision) || "unknown") as VegDatePrecision,
    estimatedQty:
      row.estimated_qty !== null && row.estimated_qty !== undefined
        ? Number(row.estimated_qty)
        : null,
    qtyUnit: String(row.qty_unit ?? ""),
    status: (String(row.status) || "growing") as VegBatchStatus,
    completenessStatus: (String(row.completeness_status) || "unlinked") as VegCompletenessStatus,
    note: String(row.note ?? ""),
    recorderOpenId: String(row.recorder_open_id),
    recorderName: String(row.recorder_name),
    createdAtUtc: String(row.created_at_utc),
    updatedAtUtc: String(row.updated_at_utc),
  };
}

function mapEvent(row: Record<string, unknown>): VegEventRow {
  return {
    id: String(row.id),
    siteCode: String(row.site_code),
    eventType: String(row.event_type) as VegEventType,
    batchId: row.batch_id ? String(row.batch_id) : null,
    assetId: row.asset_id ? String(row.asset_id) : null,
    containerId: row.container_id ? String(row.container_id) : null,
    rangeStartM:
      row.range_start_m !== null && row.range_start_m !== undefined
        ? Number(row.range_start_m)
        : null,
    rangeEndM:
      row.range_end_m !== null && row.range_end_m !== undefined
        ? Number(row.range_end_m)
        : null,
    slotLabel: String(row.slot_label ?? ""),
    quantity: row.quantity !== null && row.quantity !== undefined ? Number(row.quantity) : null,
    qtyUnit: String(row.qty_unit ?? ""),
    severity: (String(row.severity) || "info") as VegEventSeverity,
    occurredAtUtc: String(row.occurred_at_utc),
    rawNote: String(row.raw_note ?? ""),
    metaJson: row.meta_json ? String(row.meta_json) : null,
    recorderOpenId: String(row.recorder_open_id),
    recorderName: String(row.recorder_name),
    createdAtUtc: String(row.created_at_utc),
  };
}

const RACEWAY_LENGTH_OVERRIDES: Record<string, number> = {
  "B3-HYDRO-NW-01": 31.23,
  "B3-HYDRO-SW-05": 23.03,
};
const DEFAULT_RACEWAY_LENGTH_M = 35.03;

function getRacewayMaxLengthM(assetId: string): number {
  return RACEWAY_LENGTH_OVERRIDES[assetId] ?? DEFAULT_RACEWAY_LENGTH_M;
}

/** 校验菜池米数区间：不可为负、起始需小于结束、不可超过菜池实际总长 */
function validateRacewayRange(
  assetId: string | null | undefined,
  rangeStartM: number | null | undefined,
  rangeEndM: number | null | undefined,
): void {
  if (!assetId) return;
  const maxLen = getRacewayMaxLengthM(assetId);
  if (rangeStartM !== null && rangeStartM !== undefined) {
    if (!Number.isFinite(rangeStartM) || rangeStartM < 0 || rangeStartM > maxLen) {
      throw new BusinessError(`起始米数须在 0 ~ ${maxLen} 米之间。`, 400);
    }
  }
  if (rangeEndM !== null && rangeEndM !== undefined) {
    if (!Number.isFinite(rangeEndM) || rangeEndM <= 0 || rangeEndM > maxLen) {
      throw new BusinessError(`结束米数须在 0 ~ ${maxLen} 米之间（该池总长 ${maxLen} 米）。`, 400);
    }
  }
  if (
    rangeStartM !== null &&
    rangeStartM !== undefined &&
    rangeEndM !== null &&
    rangeEndM !== undefined &&
    rangeStartM >= rangeEndM
  ) {
    throw new BusinessError("起始米数必须小于结束米数，请检查是否填反了。", 400);
  }
}

function rangesOverlap(
  aStart: number | null,
  aEnd: number | null,
  bStart: number | null,
  bEnd: number | null,
): boolean {
  if (aStart === null || aEnd === null || bStart === null || bEnd === null) {
    return true;
  }
  return aStart < bEnd && bStart < aEnd;
}

/** 读取全厂共享 assets 表中的固定水培菜池清单 */
export async function listHydroRaceways(
  env: Env,
  siteCode: string,
): Promise<HydroRacewayAsset[]> {
  const res = await env.CORE_DB.prepare(
    `SELECT id, name, lifecycle_status
     FROM assets
     WHERE site_code = ? AND category = 'hydro_raceway'
     ORDER BY id ASC`,
  )
    .bind(siteCode)
    .all<Record<string, unknown>>();
  return (res.results ?? []).map((r) => {
    const id = String(r.id);
    return {
      id,
      name: String(r.name),
      lifecycleStatus: String(r.lifecycle_status ?? "in_use"),
      maxLengthM: getRacewayMaxLengthM(id),
    };
  });
}

export async function listVegContainers(env: Env, siteCode: string): Promise<VegContainerRow[]> {
  const res = await env.CORE_DB.prepare(
    `SELECT * FROM veg_containers WHERE site_code = ? ORDER BY code ASC`,
  )
    .bind(siteCode)
    .all<Record<string, unknown>>();
  return (res.results ?? []).map(mapContainer);
}

/**
 * 批量创建三位数字编号的育苗长条花盆 / 基质槽（如 B3-POT-001 ~ B3-POT-999）
 */
export async function batchCreateVegContainers(
  env: Env,
  siteCode: string,
  input: {
    buildingId?: string;
    zoneName?: string;
    containerType: VegContainerType;
    prefix?: string;
    startNo: number;
    endNo: number;
  },
): Promise<{ createdCount: number; skippedCount: number }> {
  const startNo = Math.trunc(input.startNo);
  const endNo = Math.trunc(input.endNo);
  if (startNo < 1 || endNo > 999 || startNo > endNo || endNo - startNo > 200) {
    throw new BusinessError("编号范围需在 1 ~ 999 之间，且单次批量创建不超过 200 个。", 400);
  }
  const buildingId = (input.buildingId ?? "B3").trim() || "B3";
  const zoneName = (input.zoneName ?? "育苗区").trim() || "育苗区";
  const prefix =
    (input.prefix ?? (input.containerType === "substrate_bed" ? `${buildingId}-SUB` : `${buildingId}-POT`))
      .trim()
      .toUpperCase();
  const typeLabel =
    input.containerType === "substrate_bed"
      ? "基质槽"
      : input.containerType === "nursery_pot"
        ? "长条育苗花盆"
        : "种植容器";

  const now = nowIsoUtc();
  let createdCount = 0;
  let skippedCount = 0;

  for (let n = startNo; n <= endNo; n++) {
    const padded = String(n).padStart(3, "0");
    const code = `${prefix}-${padded}`;
    const name = `${zoneName} ${padded}号${typeLabel}`;
    const res = await env.CORE_DB.prepare(
      `INSERT INTO veg_containers (
         id, site_code, building_id, zone_name, container_type, code, name, status, note, created_at_utc, updated_at_utc
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', '', ?, ?)
       ON CONFLICT(site_code, code) DO NOTHING`,
    )
      .bind(code, siteCode, buildingId, zoneName, input.containerType, code, name, now, now)
      .run();
    if ((res.meta?.changes ?? 0) > 0) {
      createdCount++;
    } else {
      skippedCount++;
    }
  }
  return { createdCount, skippedCount };
}

export async function listVegProcurements(
  env: Env,
  siteCode: string,
): Promise<VegProcurementRow[]> {
  const res = await env.CORE_DB.prepare(
    `SELECT * FROM veg_procurements
     WHERE site_code = ? AND record_status = 'active'
     ORDER BY created_at_utc DESC LIMIT 100`,
  )
    .bind(siteCode)
    .all<Record<string, unknown>>();
  return (res.results ?? []).map(mapProcurement);
}

export async function createVegProcurement(
  env: Env,
  user: AuthUser,
  siteCode: string,
  input: {
    supplierName: string;
    itemName: string;
    itemType: VegItemType;
    cropName?: string;
    quantity?: number | null;
    unit?: string;
    arrivedDateApprox?: string | null;
    datePrecision?: VegDatePrecision;
    procurementRef?: string;
    note?: string;
  },
): Promise<VegProcurementRow> {
  const supplierName = input.supplierName.trim();
  const itemName = input.itemName.trim();
  if (!supplierName || !itemName) {
    throw new BusinessError("供应商名称和采购物品名称不能为空。", 400);
  }
  const id = newVegId("vp");
  const now = nowIsoUtc();
  const datePrecision: VegDatePrecision = input.datePrecision ?? (input.arrivedDateApprox ? "exact" : "unknown");
  const arrivedDateApprox = input.arrivedDateApprox?.trim() || null;

  await env.CORE_DB.prepare(
    `INSERT INTO veg_procurements (
       id, site_code, supplier_name, item_name, item_type, crop_name,
       quantity, unit, arrived_date_approx, date_precision, procurement_ref, note,
       recorder_open_id, recorder_name, created_at_utc, updated_at_utc
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      siteCode,
      supplierName,
      itemName,
      input.itemType,
      (input.cropName ?? "").trim(),
      input.quantity ?? null,
      (input.unit ?? "").trim(),
      arrivedDateApprox,
      datePrecision,
      (input.procurementRef ?? "").trim(),
      (input.note ?? "").trim(),
      user.openId,
      user.name,
      now,
      now,
    )
    .run();

  const row = await env.CORE_DB.prepare(`SELECT * FROM veg_procurements WHERE id = ? LIMIT 1`)
    .bind(id)
    .first<Record<string, unknown>>();
  return mapProcurement(row!);
}

export async function listVegBatches(
  env: Env,
  siteCode: string,
  options?: { status?: string; completeness?: string },
): Promise<VegBatchRow[]> {
  const conditions = [`site_code = ?`, `record_status = 'active'`];
  const binds: unknown[] = [siteCode];
  if (options?.status) {
    conditions.push(`status = ?`);
    binds.push(options.status);
  }
  if (options?.completeness) {
    conditions.push(`completeness_status = ?`);
    binds.push(options.completeness);
  }
  const batchesRes = await env.CORE_DB.prepare(
    `SELECT * FROM veg_batches WHERE ${conditions.join(" AND ")} ORDER BY updated_at_utc DESC LIMIT 120`,
  )
    .bind(...binds)
    .all<Record<string, unknown>>();
  const batches = (batchesRes.results ?? []).map(mapBatch);

  if (batches.length === 0) return [];

  const allocRes = await env.CORE_DB.prepare(
    `SELECT * FROM veg_batch_allocations WHERE site_code = ? AND cleared_at_utc IS NULL ORDER BY placed_at_utc DESC`,
  )
    .bind(siteCode)
    .all<Record<string, unknown>>();
  const allocMap = new Map<string, VegAllocationRow[]>();
  for (const row of allocRes.results ?? []) {
    const alloc = mapAllocation(row);
    const list = allocMap.get(alloc.batchId) ?? [];
    list.push(alloc);
    allocMap.set(alloc.batchId, list);
  }
  for (const b of batches) {
    b.allocations = allocMap.get(b.id) ?? [];
  }
  return batches;
}

export async function createVegBatch(
  env: Env,
  user: AuthUser,
  siteCode: string,
  input: {
    cropName: string;
    cultivationMode: VegCultivationMode;
    propagationMode?: VegPropagationMode;
    sourceProcurementId?: string | null;
    parentBatchId?: string | null;
    startedDateApprox?: string | null;
    datePrecision?: VegDatePrecision;
    estimatedQty?: number | null;
    qtyUnit?: string;
    status?: VegBatchStatus;
    note?: string;
    allocation?: {
      targetType: "asset_raceway" | "veg_container";
      assetId?: string | null;
      containerId?: string | null;
      rangeStartM?: number | null;
      rangeEndM?: number | null;
      slotLabel?: string;
      boardCount?: number | null;
    } | null;
  },
): Promise<VegBatchRow> {
  const cropName = input.cropName.trim();
  if (!cropName) {
    throw new BusinessError("请填写蔬菜品种名称。", 400);
  }
  if (input.allocation?.targetType === "asset_raceway") {
    validateRacewayRange(
      input.allocation.assetId,
      input.allocation.rangeStartM,
      input.allocation.rangeEndM,
    );
  }
  const now = nowIsoUtc();
  const id = newVegId("vb");
  const dateTag = getBeijingDateStr().replace(/-/g, "");
  const suffix = id.slice(-4).toUpperCase();
  const batchCode = `${dateTag}-${cropName}-${suffix}`;

  const sourceProcurementId = input.sourceProcurementId?.trim() || null;
  const parentBatchId = input.parentBatchId?.trim() || null;
  const startedDateApprox = input.startedDateApprox?.trim() || null;
  const datePrecision: VegDatePrecision =
    input.datePrecision ?? (startedDateApprox ? "exact" : "unknown");
  const completenessStatus = computeBatchCompleteness({
    sourceProcurementId,
    parentBatchId,
    startedDateApprox,
    datePrecision,
  });

  await env.CORE_DB.prepare(
    `INSERT INTO veg_batches (
       id, site_code, batch_code, crop_name, cultivation_mode, propagation_mode,
       source_procurement_id, parent_batch_id, started_date_approx, date_precision,
       estimated_qty, qty_unit, status, completeness_status, note,
       recorder_open_id, recorder_name, created_at_utc, updated_at_utc
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      siteCode,
      batchCode,
      cropName,
      input.cultivationMode,
      input.propagationMode ?? "unknown",
      sourceProcurementId,
      parentBatchId,
      startedDateApprox,
      datePrecision,
      input.estimatedQty ?? null,
      (input.qtyUnit ?? "").trim(),
      input.status ?? (input.cultivationMode === "nursery_pot" ? "nursery" : "growing"),
      completenessStatus,
      (input.note ?? "").trim(),
      user.openId,
      user.name,
      now,
      now,
    )
    .run();

  if (input.allocation && (input.allocation.assetId || input.allocation.containerId)) {
    const allocId = newVegId("va");
    await env.CORE_DB.prepare(
      `INSERT INTO veg_batch_allocations (
         id, site_code, batch_id, target_type, asset_id, container_id,
         range_start_m, range_end_m, slot_label, board_count,
         placed_at_utc, cleared_at_utc, note, created_at_utc, updated_at_utc
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, '', ?, ?)`,
    )
      .bind(
        allocId,
        siteCode,
        id,
        input.allocation.targetType,
        input.allocation.assetId ?? null,
        input.allocation.containerId ?? null,
        input.allocation.rangeStartM ?? null,
        input.allocation.rangeEndM ?? null,
        (input.allocation.slotLabel ?? "").trim(),
        input.allocation.boardCount ?? null,
        now,
        now,
        now,
      )
      .run();
  }

  const batches = await listVegBatches(env, siteCode);
  const created = batches.find((b) => b.id === id);
  if (!created) throw new BusinessError("批次创建后读取失败。", 500);
  return created;
}

/** 事后认亲补全：补充来源采购单、上游育苗批次或大概种植日期，并自动重算完整度 */
export async function enrichVegBatch(
  env: Env,
  siteCode: string,
  batchId: string,
  patch: {
    cropName?: string;
    sourceProcurementId?: string | null;
    parentBatchId?: string | null;
    startedDateApprox?: string | null;
    datePrecision?: VegDatePrecision;
    propagationMode?: VegPropagationMode;
    status?: VegBatchStatus;
    note?: string;
  },
): Promise<VegBatchRow> {
  const row = await env.CORE_DB.prepare(
    `SELECT * FROM veg_batches WHERE id = ? AND site_code = ? LIMIT 1`,
  )
    .bind(batchId, siteCode)
    .first<Record<string, unknown>>();
  if (!row) {
    throw new BusinessError("未找到对应的种植批次。", 404);
  }
  const existing = mapBatch(row);
  const sourceProcurementId =
    patch.sourceProcurementId !== undefined
      ? patch.sourceProcurementId?.trim() || null
      : existing.sourceProcurementId;
  const parentBatchId =
    patch.parentBatchId !== undefined
      ? patch.parentBatchId?.trim() || null
      : existing.parentBatchId;
  const startedDateApprox =
    patch.startedDateApprox !== undefined
      ? patch.startedDateApprox?.trim() || null
      : existing.startedDateApprox;
  const datePrecision = patch.datePrecision ?? existing.datePrecision;
  const completenessStatus = computeBatchCompleteness({
    sourceProcurementId,
    parentBatchId,
    startedDateApprox,
    datePrecision,
  });

  const now = nowIsoUtc();
  await env.CORE_DB.prepare(
    `UPDATE veg_batches
     SET crop_name = ?,
         source_procurement_id = ?,
         parent_batch_id = ?,
         started_date_approx = ?,
         date_precision = ?,
         propagation_mode = ?,
         status = ?,
         completeness_status = ?,
         note = ?,
         updated_at_utc = ?
     WHERE id = ? AND site_code = ?`,
  )
    .bind(
      patch.cropName?.trim() || existing.cropName,
      sourceProcurementId,
      parentBatchId,
      startedDateApprox,
      datePrecision,
      patch.propagationMode ?? existing.propagationMode,
      patch.status ?? existing.status,
      completenessStatus,
      patch.note !== undefined ? patch.note.trim() : existing.note,
      now,
      batchId,
      siteCode,
    )
    .run();

  const updated = (await listVegBatches(env, siteCode)).find((b) => b.id === batchId);
  return updated!;
}

export async function listVegEvents(env: Env, siteCode: string): Promise<VegEventRow[]> {
  const res = await env.CORE_DB.prepare(
    `SELECT * FROM veg_events
     WHERE site_code = ? AND record_status = 'active'
     ORDER BY occurred_at_utc DESC LIMIT 120`,
  )
    .bind(siteCode)
    .all<Record<string, unknown>>();
  return (res.results ?? []).map(mapEvent);
}

/**
 * 写入过程与异常流水：
 * - 允许不传 batchId（仅传 assetId 或 containerId），系统会尝试自动匹配该位置的活跃批次；
 * - 若该位置暂无批次，不报错阻断，直接记录或按需自动生成 [待补全] 占位批次。
 */
export async function createVegEvent(
  env: Env,
  user: AuthUser,
  siteCode: string,
  input: {
    eventType: VegEventType;
    batchId?: string | null;
    assetId?: string | null;
    containerId?: string | null;
    rangeStartM?: number | null;
    rangeEndM?: number | null;
    slotLabel?: string;
    quantity?: number | null;
    qtyUnit?: string;
    severity?: VegEventSeverity;
    occurredAtUtc?: string;
    rawNote: string;
    autoCreatePlaceholderBatch?: boolean;
    placeholderCropName?: string;
    clearMode?: "full_batch" | "partial_only";
  },
): Promise<{ event: VegEventRow; autoCreatedBatchId: string | null }> {
  const rawNote = input.rawNote.trim();
  if (!rawNote) {
    throw new BusinessError("请填写情况说明或异常描述。", 400);
  }
  const assetId = input.assetId?.trim() || null;
  const containerId = input.containerId?.trim() || null;
  let batchId = input.batchId?.trim() || null;
  let autoCreatedBatchId: string | null = null;

  if (!batchId && !assetId && !containerId) {
    throw new BusinessError("请至少选择一个菜池、育苗花盆或种植批次。", 400);
  }
  if (assetId) {
    validateRacewayRange(assetId, input.rangeStartM, input.rangeEndM);
  }

  // 若未指定 batchId，尝试匹配该位置活跃批次；若有多批混种，则按米数区间重叠自动定位
  if (!batchId && (assetId || containerId)) {
    const activeAlloc = assetId
      ? await env.CORE_DB.prepare(
          `SELECT a.batch_id, a.range_start_m, a.range_end_m
           FROM veg_batch_allocations a
           INNER JOIN veg_batches b ON b.id = a.batch_id
           WHERE a.site_code = ? AND a.asset_id = ? AND a.cleared_at_utc IS NULL AND b.record_status = 'active'
           ORDER BY a.placed_at_utc DESC`,
        )
          .bind(siteCode, assetId)
          .all<Record<string, unknown>>()
      : await env.CORE_DB.prepare(
          `SELECT a.batch_id, a.range_start_m, a.range_end_m
           FROM veg_batch_allocations a
           INNER JOIN veg_batches b ON b.id = a.batch_id
           WHERE a.site_code = ? AND a.container_id = ? AND a.cleared_at_utc IS NULL AND b.record_status = 'active'
           ORDER BY a.placed_at_utc DESC`,
        )
          .bind(siteCode, containerId)
          .all<Record<string, unknown>>();
    const rows = activeAlloc.results ?? [];
    if (rows.length === 1) {
      batchId = String(rows[0].batch_id);
    } else if (rows.length > 1 && (input.rangeStartM !== undefined || input.rangeEndM !== undefined)) {
      const matched = rows.filter((r) =>
        rangesOverlap(
          input.rangeStartM ?? null,
          input.rangeEndM ?? null,
          r.range_start_m !== null && r.range_start_m !== undefined ? Number(r.range_start_m) : null,
          r.range_end_m !== null && r.range_end_m !== undefined ? Number(r.range_end_m) : null,
        ),
      );
      if (matched.length === 1) {
        batchId = String(matched[0].batch_id);
      }
    } else if (rows.length === 0 && input.autoCreatePlaceholderBatch) {
      const placeholder = await createVegBatch(env, user, siteCode, {
        cropName: input.placeholderCropName?.trim() || "待补全蔬菜",
        cultivationMode: containerId ? "nursery_pot" : "unknown",
        propagationMode: "unknown",
        datePrecision: "unknown",
        status: "growing",
        note: `由异常/盘点自动占位生成：${rawNote}`,
        allocation: {
          targetType: containerId ? "veg_container" : "asset_raceway",
          assetId,
          containerId,
          rangeStartM: input.rangeStartM ?? null,
          rangeEndM: input.rangeEndM ?? null,
          slotLabel: input.slotLabel ?? "",
        },
      });
      batchId = placeholder.id;
      autoCreatedBatchId = placeholder.id;
    }
  }

  const now = nowIsoUtc();
  const occurredAtUtc = input.occurredAtUtc?.trim() || now;
  const id = newVegId("ve");

  await env.CORE_DB.prepare(
    `INSERT INTO veg_events (
       id, site_code, event_type, batch_id, asset_id, container_id,
       range_start_m, range_end_m, slot_label, quantity, qty_unit,
       severity, occurred_at_utc, raw_note, meta_json,
       recorder_open_id, recorder_name, created_at_utc
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
  )
    .bind(
      id,
      siteCode,
      input.eventType,
      batchId,
      assetId,
      containerId,
      input.rangeStartM ?? null,
      input.rangeEndM ?? null,
      (input.slotLabel ?? "").trim(),
      input.quantity ?? null,
      (input.qtyUnit ?? "").trim(),
      input.severity ?? (input.eventType === "pest" || input.eventType === "disease_wilt" || input.eventType === "dead" ? "warn" : "info"),
      occurredAtUtc,
      rawNote,
      user.openId,
      user.name,
      now,
    )
    .run();

  // 若事件为整批清池/清盆，释放活跃占用并关闭批次；局部清理则保留批次继续生长
  if (input.eventType === "clear" && batchId && input.clearMode !== "partial_only") {
    await env.CORE_DB.prepare(
      `UPDATE veg_batch_allocations SET cleared_at_utc = ?, updated_at_utc = ? WHERE batch_id = ? AND cleared_at_utc IS NULL`,
    )
      .bind(now, now, batchId)
      .run();
    await env.CORE_DB.prepare(
      `UPDATE veg_batches SET status = 'closed', updated_at_utc = ? WHERE id = ?`,
    )
      .bind(now, batchId)
      .run();
  }

  const row = await env.CORE_DB.prepare(`SELECT * FROM veg_events WHERE id = ? LIMIT 1`)
    .bind(id)
    .first<Record<string, unknown>>();
  return { event: mapEvent(row!), autoCreatedBatchId };
}

/** 软删除（作废）误录的进货账、批次或事件记录 */
export async function softDeleteVegRecord(
  env: Env,
  siteCode: string,
  kind: "procurement" | "batch" | "event",
  id: string,
): Promise<void> {
  const now = nowIsoUtc();
  if (kind === "procurement") {
    const res = await env.CORE_DB.prepare(
      `UPDATE veg_procurements SET record_status = 'deleted', updated_at_utc = ? WHERE id = ? AND site_code = ? AND record_status = 'active'`,
    )
      .bind(now, id, siteCode)
      .run();
    if ((res.meta?.changes ?? 0) === 0) {
      throw new BusinessError("未找到可作废的进货记录。", 404);
    }
    return;
  }
  if (kind === "batch") {
    const res = await env.CORE_DB.prepare(
      `UPDATE veg_batches SET record_status = 'deleted', updated_at_utc = ? WHERE id = ? AND site_code = ? AND record_status = 'active'`,
    )
      .bind(now, id, siteCode)
      .run();
    if ((res.meta?.changes ?? 0) === 0) {
      throw new BusinessError("未找到可作废的种植批次。", 404);
    }
    await env.CORE_DB.prepare(
      `UPDATE veg_batch_allocations SET cleared_at_utc = ?, updated_at_utc = ? WHERE batch_id = ? AND cleared_at_utc IS NULL`,
    )
      .bind(now, now, id)
      .run();
    return;
  }
  const res = await env.CORE_DB.prepare(
    `UPDATE veg_events SET record_status = 'deleted' WHERE id = ? AND site_code = ? AND record_status = 'active'`,
  )
    .bind(id, siteCode)
    .run();
  if ((res.meta?.changes ?? 0) === 0) {
    throw new BusinessError("未找到可作废的流水记录。", 404);
  }
}

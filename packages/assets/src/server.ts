import type { D1Database } from "@cloudflare/workers-types";
import {
  ALL_ASSET_CATEGORY_META,
  ASSET_CATEGORY_META,
  inferAssetScope,
  type AssetEventNotice,
  type AssetLifecycleStatus,
  type AssetScope,
  type DiscoveredAssetAction,
  type DiscoveredAssetCategoryCode,
  type ExistingAssetSummary,
  type SharedAssetRecord,
} from "./index";

export interface ListAssetsFilter {
  siteCode?: string;
  scope?: AssetScope;
  category?: string;
  lifecycleStatus?: AssetLifecycleStatus;
  spatialObjectId?: string;
  parentAssetId?: string;
  search?: string;
  limit?: number;
}

function mapAssetRow(r: Record<string, unknown>): SharedAssetRecord {
  const category = String(r.category ?? "hand_tool");
  return {
    id: String(r.id),
    siteCode: String(r.site_code ?? "GM01"),
    assetScope: (r.asset_scope ? String(r.asset_scope) : inferAssetScope(category)) as AssetScope,
    name: String(r.name),
    category,
    categoryLabel: String(
      r.category_label ??
        (ALL_ASSET_CATEGORY_META as Record<string, { label: string } | undefined>)[category]?.label ??
        "工具工器具",
    ),
    quantity: Number(r.quantity ?? 1),
    brand: r.brand ? String(r.brand) : null,
    model: r.model ? String(r.model) : null,
    purchasedAtUtc: r.purchased_at_utc ? String(r.purchased_at_utc) : null,
    acquisitionCost:
      r.acquisition_cost !== null && r.acquisition_cost !== undefined
        ? Number(r.acquisition_cost)
        : null,
    depreciationMonths:
      r.depreciation_months !== null && r.depreciation_months !== undefined
        ? Number(r.depreciation_months)
        : null,
    completenessStatus: String(r.completeness_status ?? "draft_discovered"),
    lifecycleStatus: String(r.lifecycle_status ?? "in_use") as AssetLifecycleStatus,
    statusChangedAtUtc: r.status_changed_at_utc ? String(r.status_changed_at_utc) : null,
    statusNote: r.status_note ? String(r.status_note) : null,
    parentAssetId: r.parent_asset_id ? String(r.parent_asset_id) : null,
    spatialObjectId: r.spatial_object_id ? String(r.spatial_object_id) : null,
    spatialIndex:
      r.spatial_index !== null && r.spatial_index !== undefined ? Number(r.spatial_index) : null,
    componentId: r.component_id ? String(r.component_id) : null,
    sourceSessionId: r.source_session_id ? String(r.source_session_id) : null,
    sourceNote: r.source_note ? String(r.source_note) : null,
    reportedByOpenId: r.reported_by_open_id ? String(r.reported_by_open_id) : null,
    reportedByName: r.reported_by_name ? String(r.reported_by_name) : null,
    createdAtUtc: String(r.created_at_utc),
    updatedAtUtc: String(r.updated_at_utc),
  };
}

/**
 * 按条件查询全厂共享资产主表
 */
export async function listAssets(
  db: D1Database,
  filter: ListAssetsFilter = {},
): Promise<SharedAssetRecord[]> {
  const conditions: string[] = [];
  const bindings: Array<string | number> = [];

  if (filter.siteCode) {
    conditions.push("site_code = ?");
    bindings.push(filter.siteCode);
  }
  if (filter.scope) {
    conditions.push("asset_scope = ?");
    bindings.push(filter.scope);
  }
  if (filter.category) {
    conditions.push("category = ?");
    bindings.push(filter.category);
  }
  if (filter.lifecycleStatus) {
    conditions.push("lifecycle_status = ?");
    bindings.push(filter.lifecycleStatus);
  }
  if (filter.spatialObjectId) {
    conditions.push("spatial_object_id = ?");
    bindings.push(filter.spatialObjectId);
  }
  if (filter.parentAssetId) {
    conditions.push("parent_asset_id = ?");
    bindings.push(filter.parentAssetId);
  }
  if (filter.search) {
    const q = `%${filter.search.trim()}%`;
    conditions.push("(id LIKE ? OR name LIKE ? OR brand LIKE ? OR model LIKE ?)");
    bindings.push(q, q, q, q);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
  bindings.push(limit);

  const rows = await db
    .prepare(
      `SELECT * FROM assets
       ${whereClause}
       ORDER BY updated_at_utc DESC
       LIMIT ?`,
    )
    .bind(...bindings)
    .all<Record<string, unknown>>();

  return (rows.results ?? []).map(mapAssetRow);
}

/**
 * 供采购/运维 AI 注入上下文的精简资产列表（优先近期更新的工器具与设备）
 */
export async function loadExistingAssetSummaries(
  db: D1Database,
  limit = 80,
): Promise<ExistingAssetSummary[]> {
  const assets = await listAssets(db, { limit });
  return assets.map((a) => ({
    id: a.id,
    siteCode: a.siteCode,
    assetScope: a.assetScope,
    name: a.name,
    category: a.category,
    categoryLabel: a.categoryLabel,
    quantity: a.quantity,
    completenessStatus: a.completenessStatus,
    lifecycleStatus: a.lifecycleStatus,
    statusNote: a.statusNote,
    sourceNote: a.sourceNote,
    parentAssetId: a.parentAssetId,
    spatialObjectId: a.spatialObjectId,
  }));
}

export async function getAssetById(
  db: D1Database,
  id: string,
): Promise<SharedAssetRecord | null> {
  const row = await db
    .prepare("SELECT * FROM assets WHERE id = ? LIMIT 1")
    .bind(id)
    .first<Record<string, unknown>>();
  return row ? mapAssetRow(row) : null;
}

/**
 * 生成语义化资产编号，如 GM01-TOOL-2612-001
 */
export async function nextSemanticAssetId(
  db: D1Database,
  category: DiscoveredAssetCategoryCode,
  siteCode = "GM01",
): Promise<string> {
  const meta = ASSET_CATEGORY_META[category] ?? ASSET_CATEGORY_META.hand_tool;
  const now = new Date();
  const yymm = `${String(now.getUTCFullYear()).slice(-2)}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const prefix = `${siteCode}-${meta.idPrefix}-${yymm}-`;
  const row = await db
    .prepare("SELECT id FROM assets WHERE id LIKE ? ORDER BY id DESC LIMIT 1")
    .bind(`${prefix}%`)
    .first<{ id: string }>();

  let nextSeq = 1;
  if (row?.id) {
    const tail = row.id.slice(prefix.length);
    const num = Number.parseInt(tail, 10);
    if (Number.isFinite(num) && num >= 1) {
      nextSeq = num + 1;
    }
  }
  return `${prefix}${String(nextSeq).padStart(3, "0")}`;
}

/**
 * 对话中自动发现/更新资产的幂等落库逻辑（含防重校验）
 */
export async function applyDiscoveredAssets(
  db: D1Database,
  params: {
    sessionId: string;
    reporterOpenId: string;
    reporterName: string;
    discovered: DiscoveredAssetAction[];
    siteCode?: string;
  },
): Promise<AssetEventNotice[]> {
  const events: AssetEventNotice[] = [];
  if (!params.discovered.length) return events;

  const now = new Date().toISOString();
  const siteCode = params.siteCode ?? "GM01";

  for (const item of params.discovered) {
    if (item.action === "update_quantity" && item.matchAssetId) {
      await db
        .prepare(
          `UPDATE assets
           SET quantity = ?,
               source_note = COALESCE(?, source_note),
               updated_at_utc = ?
           WHERE id = ?`,
        )
        .bind(item.quantity, item.note || null, now, item.matchAssetId)
        .run();
      events.push({ type: "updated", name: item.name, quantity: item.quantity });
      continue;
    }

    // 二次防重：仅当处于可用/在修状态的同名/近似资产不存在时才新建
    const existing = await db
      .prepare(
        `SELECT id FROM assets
         WHERE lifecycle_status IN ('in_use', 'idle', 'repairing')
           AND (lower(name) = lower(?) OR name LIKE ?)
         LIMIT 1`,
      )
      .bind(item.name, `%${item.name}%`)
      .first<{ id: string }>();

    if (!existing) {
      const meta = ASSET_CATEGORY_META[item.category] ?? ASSET_CATEGORY_META.hand_tool;
      const scope = inferAssetScope(item.category);
      const assetId = await nextSemanticAssetId(db, item.category, siteCode);
      await db
        .prepare(
          `INSERT INTO assets
             (id, site_code, asset_scope, name, category, category_label, quantity, completeness_status, lifecycle_status, source_session_id, source_note, reported_by_open_id, reported_by_name, created_at_utc, updated_at_utc)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'draft_discovered', 'in_use', ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          assetId,
          siteCode,
          scope,
          item.name,
          item.category,
          meta.label,
          item.quantity,
          params.sessionId,
          item.note || "采购对话中自动发现",
          params.reporterOpenId,
          params.reporterName,
          now,
          now,
        )
        .run();
      events.push({ type: "created", name: item.name, quantity: item.quantity });
    }
  }

  return events;
}

/**
 * 更新资产实物生命周期状态（如报修、报废、闲置、重新启用）
 */
export async function updateAssetLifecycle(
  db: D1Database,
  params: {
    assetId: string;
    lifecycleStatus: AssetLifecycleStatus;
    statusNote?: string | null;
  },
): Promise<boolean> {
  const now = new Date().toISOString();
  const result = await db
    .prepare(
      `UPDATE assets
       SET lifecycle_status = ?,
           status_changed_at_utc = ?,
           status_note = COALESCE(?, status_note),
           updated_at_utc = ?
       WHERE id = ?`,
    )
    .bind(params.lifecycleStatus, now, params.statusNote ?? null, now, params.assetId)
    .run();

  return (result.meta?.changes ?? 0) > 0;
}

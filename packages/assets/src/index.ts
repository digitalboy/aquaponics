export type AssetLifecycleStatus =
  | "in_use"
  | "idle"
  | "repairing"
  | "lost"
  | "retired"
  | "returned";

export type AssetCompletenessStatus =
  | "draft_discovered"
  | "partial_verified"
  | "complete";

export type AssetScope =
  | "facility"
  | "equipment"
  | "tool"
  | "consumable"
  | "general";

/**
 * 采购对话中由 AI 自动发现/归类的动态实物类别
 */
export type DiscoveredAssetCategoryCode =
  | "power_ctrl"
  | "lab_instrument"
  | "hand_tool"
  | "consumable"
  | "office_facility";

/**
 * 工程蓝图与空间台账中的固定设施与设备类别
 */
export type EngineeringAssetCategoryCode =
  | "fish_tank"
  | "hydro_raceway"
  | "water_treatment"
  | "water_source"
  | "equipment"
  | "facility"
  | "cabinet"
  | "camera";

export type AssetCategoryCode =
  | DiscoveredAssetCategoryCode
  | EngineeringAssetCategoryCode;

export interface AssetCategoryMeta {
  idPrefix: string;
  label: string;
  scope: AssetScope;
}

/**
 * 全厂统一资产分类字典（SSOT）
 * 蓝图前端、采购后台、运维后台统一引用此处，禁止各微服务各自硬编码。
 */
export const ALL_ASSET_CATEGORY_META: Record<AssetCategoryCode, AssetCategoryMeta> = {
  // 工程设施与固定设备
  fish_tank: { idPrefix: "FISH", label: "养殖鱼池", scope: "facility" },
  hydro_raceway: { idPrefix: "HYDRO", label: "水培菜池", scope: "facility" },
  water_treatment: { idPrefix: "WT", label: "水处理与调理设施", scope: "facility" },
  water_source: { idPrefix: "WS", label: "水源设施", scope: "facility" },
  facility: { idPrefix: "FAC", label: "厂房功能区", scope: "facility" },
  equipment: { idPrefix: "EQP", label: "动设备 (风机/水泵)", scope: "equipment" },
  cabinet: { idPrefix: "CAB", label: "电气控制柜", scope: "equipment" },
  camera: { idPrefix: "CAM", label: "视频监控机位", scope: "equipment" },
  // 采购与现场领用动态资产
  power_ctrl: { idPrefix: "ELEC", label: "动力电气", scope: "equipment" },
  lab_instrument: { idPrefix: "LAB", label: "化验仪器", scope: "equipment" },
  hand_tool: { idPrefix: "TOOL", label: "工具工器具", scope: "tool" },
  consumable: { idPrefix: "CONS", label: "耗材配件", scope: "consumable" },
  office_facility: { idPrefix: "OFF", label: "行政设施", scope: "general" },
};

/**
 * 兼容旧版采购分类元数据导出
 */
export const ASSET_CATEGORY_META: Record<
  DiscoveredAssetCategoryCode,
  { idPrefix: string; label: string }
> = {
  power_ctrl: ALL_ASSET_CATEGORY_META.power_ctrl,
  lab_instrument: ALL_ASSET_CATEGORY_META.lab_instrument,
  hand_tool: ALL_ASSET_CATEGORY_META.hand_tool,
  consumable: ALL_ASSET_CATEGORY_META.consumable,
  office_facility: ALL_ASSET_CATEGORY_META.office_facility,
};

/**
 * 兼容蓝图视图的中文分类标签映射
 */
export const CATEGORY_LABELS: Record<string, string> = Object.fromEntries(
  Object.entries(ALL_ASSET_CATEGORY_META).map(([k, v]) => [k, v.label]),
);

/**
 * 工程蓝图总览页专用分类标签（仅包含空间与工程基础设施，不包含采购耗材/行政杂项）
 */
export const ENGINEERING_CATEGORY_LABELS: Record<string, string> = {
  fish_tank: ALL_ASSET_CATEGORY_META.fish_tank.label,
  hydro_raceway: ALL_ASSET_CATEGORY_META.hydro_raceway.label,
  water_treatment: ALL_ASSET_CATEGORY_META.water_treatment.label,
  water_source: ALL_ASSET_CATEGORY_META.water_source.label,
  equipment: ALL_ASSET_CATEGORY_META.equipment.label,
  facility: ALL_ASSET_CATEGORY_META.facility.label,
  cabinet: ALL_ASSET_CATEGORY_META.cabinet.label,
  camera: ALL_ASSET_CATEGORY_META.camera.label,
};

export const ASSET_SCOPE_LABELS: Record<AssetScope, string> = {
  facility: "固定工程设施",
  equipment: "机电与弱电设备",
  tool: "工具工器具",
  consumable: "耗材配件",
  general: "通用/行政资产",
};

export const ASSET_LIFECYCLE_LABELS: Record<AssetLifecycleStatus, string> = {
  in_use: "在用",
  idle: "闲置",
  repairing: "维修中",
  lost: "已丢失",
  retired: "已报废",
  returned: "已退回",
};

export function inferAssetScope(category: string): AssetScope {
  const meta = (ALL_ASSET_CATEGORY_META as Record<string, AssetCategoryMeta | undefined>)[category];
  if (meta) return meta.scope;
  return "general";
}

export function getAssetCategoryLabel(category: string, fallback?: string): string {
  return CATEGORY_LABELS[category] ?? fallback ?? "未分类资产";
}

export interface SharedAssetRecord {
  id: string;
  siteCode: string;
  assetScope: AssetScope;
  name: string;
  category: string;
  categoryLabel: string;
  quantity: number;
  brand: string | null;
  model: string | null;
  purchasedAtUtc: string | null;
  acquisitionCost: number | null;
  depreciationMonths: number | null;
  completenessStatus: string;
  lifecycleStatus: AssetLifecycleStatus;
  statusChangedAtUtc: string | null;
  statusNote: string | null;
  parentAssetId: string | null;
  spatialObjectId: string | null;
  spatialIndex: number | null;
  componentId: string | null;
  sourceSessionId: string | null;
  sourceNote: string | null;
  reportedByOpenId: string | null;
  reportedByName: string | null;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface ExistingAssetSummary {
  id: string;
  siteCode: string;
  assetScope: AssetScope;
  name: string;
  category: string;
  categoryLabel: string;
  quantity: number;
  completenessStatus: string;
  lifecycleStatus: AssetLifecycleStatus;
  statusNote: string | null;
  sourceNote: string | null;
  parentAssetId: string | null;
  spatialObjectId: string | null;
}

export interface DiscoveredAssetAction {
  action: "create_if_absent" | "update_quantity";
  matchAssetId: string | null;
  name: string;
  category: DiscoveredAssetCategoryCode;
  quantity: number;
  note: string;
}

export interface AssetEventNotice {
  type: "created" | "updated";
  name: string;
  quantity: number;
}

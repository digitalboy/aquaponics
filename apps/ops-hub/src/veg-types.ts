export type VegContainerType = "nursery_pot" | "substrate_bed" | "other";
export type VegItemType = "seed" | "seedling" | "substrate" | "other";
export type VegDatePrecision = "exact" | "approx" | "unknown";
export type VegCultivationMode =
  | "nursery_pot"
  | "floating_board"
  | "brush_bed"
  | "substrate"
  | "unknown";
export type VegPropagationMode = "self_nursery" | "purchased_seedling" | "unknown";
export type VegBatchStatus = "nursery" | "growing" | "harvesting" | "closed" | "scrapped";
export type VegCompletenessStatus = "unlinked" | "partial" | "complete";
export type VegEventType =
  | "sow"
  | "transplant"
  | "count_check"
  | "pest"
  | "disease_wilt"
  | "dead"
  | "harvest"
  | "clear"
  | "note";
export type VegEventSeverity = "info" | "warn" | "critical";

export interface HydroRacewayAsset {
  id: string;
  name: string;
  lifecycleStatus: string;
  maxLengthM: number;
}

export interface VegContainerRow {
  id: string;
  siteCode: string;
  buildingId: string;
  zoneName: string;
  containerType: VegContainerType;
  code: string;
  name: string;
  lengthM: number | null;
  widthM: number | null;
  status: "active" | "retired";
  note: string;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface VegProcurementRow {
  id: string;
  siteCode: string;
  supplierName: string;
  itemName: string;
  itemType: VegItemType;
  cropName: string;
  quantity: number | null;
  unit: string;
  arrivedDateApprox: string | null;
  datePrecision: VegDatePrecision;
  procurementRef: string;
  note: string;
  recorderOpenId: string;
  recorderName: string;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface VegAllocationRow {
  id: string;
  siteCode: string;
  batchId: string;
  targetType: "asset_raceway" | "veg_container";
  assetId: string | null;
  containerId: string | null;
  rangeStartM: number | null;
  rangeEndM: number | null;
  slotLabel: string;
  boardCount: number | null;
  placedAtUtc: string;
  clearedAtUtc: string | null;
  note: string;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface VegBatchRow {
  id: string;
  siteCode: string;
  batchCode: string;
  cropName: string;
  cultivationMode: VegCultivationMode;
  propagationMode: VegPropagationMode;
  sourceProcurementId: string | null;
  parentBatchId: string | null;
  startedDateApprox: string | null;
  datePrecision: VegDatePrecision;
  estimatedQty: number | null;
  qtyUnit: string;
  status: VegBatchStatus;
  completenessStatus: VegCompletenessStatus;
  note: string;
  recorderOpenId: string;
  recorderName: string;
  createdAtUtc: string;
  updatedAtUtc: string;
  allocations?: VegAllocationRow[];
}

export interface VegEventRow {
  id: string;
  siteCode: string;
  eventType: VegEventType;
  batchId: string | null;
  assetId: string | null;
  containerId: string | null;
  rangeStartM: number | null;
  rangeEndM: number | null;
  slotLabel: string;
  quantity: number | null;
  qtyUnit: string;
  severity: VegEventSeverity;
  occurredAtUtc: string;
  rawNote: string;
  metaJson: string | null;
  recorderOpenId: string;
  recorderName: string;
  createdAtUtc: string;
}

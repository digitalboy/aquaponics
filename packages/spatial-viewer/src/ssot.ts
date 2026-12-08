import type { PanelAssembly } from "@aquaponics/schema/electrical";
import type {
  AssetRegistry,
  AssetRegistryEntry,
  EquipmentLedger,
  EquipmentLedgerEntry,
  SiteSpatialModel,
  SpatialBuilding,
  SpatialObject,
} from "@aquaponics/schema/spatial";
import assetRegistryJson from "../../schema/data/asset_registry_guangming_01.json";
import equipmentLedgerJson from "../../schema/data/equipment_ledger_guangming_01.json";
import spatialJson from "../../schema/data/spatial_guangming_b3_b2.json";
import apCtrlJson from "../../schema/fixtures/panels/ap-ctrl.json";
import apEdge01Json from "../../schema/fixtures/panels/ap-edge-01.json";
import apEdge02Json from "../../schema/fixtures/panels/ap-edge-02.json";
import apEdge03Json from "../../schema/fixtures/panels/ap-edge-03.json";

export type {
  AssetRegistry,
  AssetRegistryEntry as AssetEntry,
  EquipmentLedger,
  EquipmentLedgerEntry,
  PanelAssembly,
  SiteSpatialModel,
  SpatialBuilding,
  SpatialObject,
};

export const defaultSiteSpatial = spatialJson as unknown as SiteSpatialModel;
export const defaultAssetRegistry = assetRegistryJson as unknown as AssetRegistry;
export const defaultEquipmentLedger = equipmentLedgerJson as unknown as EquipmentLedger;

export const SURFACE_LABELS: Record<string, string> = {
  permeable_brick: "透水砖",
  brick: "砖砌路面",
  concrete: "混凝土水泥地",
};

/** 属于强电/弱电/水路/机电工程层面的空间对象类型，面向普通员工的运营视图默认隐藏 */
export const ENGINEERING_KINDS = new Set([
  "cabinet",
  "cable_trough",
  "water_well",
  "equipment_unit",
  "circulation_fan_row",
]);

export interface SpatialOverlayPoint {
  x_m: number;
  z_m: number;
  y_m?: number;
  label?: string;
}

export interface SpatialOverlayPath {
  id: string;
  points: SpatialOverlayPoint[];
  color?: string;
  dashed?: boolean;
  label?: string;
}

export interface SpatialOverlayMarker {
  id: string;
  x_m: number;
  z_m: number;
  y_m?: number;
  label: string;
  subLabel?: string;
  color?: string;
  active?: boolean;
  onClick?: () => void;
}

const allPanels: PanelAssembly[] = [
  apCtrlJson as unknown as PanelAssembly,
  apEdge01Json as unknown as PanelAssembly,
  apEdge02Json as unknown as PanelAssembly,
  apEdge03Json as unknown as PanelAssembly,
];

export const panelsById: Record<string, PanelAssembly> = Object.fromEntries(
  allPanels.map((p) => [p.panel_id, p]),
);

export function getEquipmentsByLocation(assetId: string): EquipmentLedgerEntry[] {
  return defaultEquipmentLedger.equipments.filter((e) => e.location_asset_id === assetId);
}

export function findAssetBySpatial(
  spatialObjectId: string,
  opts?: { spatialIndex?: number; componentId?: string },
): AssetRegistryEntry | null {
  if (opts?.componentId) {
    return (
      defaultAssetRegistry.assets.find(
        (a) => a.spatial_object_id === spatialObjectId && a.component_id === opts.componentId,
      ) ?? null
    );
  }
  if (opts?.spatialIndex !== undefined) {
    return (
      defaultAssetRegistry.assets.find(
        (a) => a.spatial_object_id === spatialObjectId && a.spatial_index === opts.spatialIndex,
      ) ?? null
    );
  }
  return defaultAssetRegistry.assets.find((a) => a.spatial_object_id === spatialObjectId) ?? null;
}

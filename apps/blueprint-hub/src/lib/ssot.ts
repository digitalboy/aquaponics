import type { PanelAssembly, WeakCurrentTopology } from "@aquaponics/schema/electrical";
import type {
  AssetRegistry,
  AssetRegistryEntry,
  EquipmentLedger,
  EquipmentLedgerEntry,
  SiteSpatialModel,
  SpatialBuilding,
  SpatialObject,
} from "@aquaponics/schema/spatial";
import equipmentLedgerJson from "../../../../packages/schema/data/equipment_ledger_guangming_01.json";
import registryJson from "../../../../packages/schema/data/asset_registry_guangming_01.json";
import spatialJson from "../../../../packages/schema/data/spatial_guangming_b3_b2.json";
import weakTopologyJson from "../../../../packages/schema/data/weak_current_topology_guangming_01.json";
import apCtrlJson from "../../../../packages/schema/fixtures/panels/ap-ctrl.json";
import apEdge01Json from "../../../../packages/schema/fixtures/panels/ap-edge-01.json";
import apEdge02Json from "../../../../packages/schema/fixtures/panels/ap-edge-02.json";
import apEdge03Json from "../../../../packages/schema/fixtures/panels/ap-edge-03.json";

export type {
  AssetRegistry,
  AssetRegistryEntry as AssetEntry,
  EquipmentLedger,
  EquipmentLedgerEntry,
  PanelAssembly,
  SiteSpatialModel,
  SpatialBuilding,
  SpatialObject,
  WeakCurrentTopology,
};

export const siteSpatial = spatialJson as unknown as SiteSpatialModel;
export const assetRegistry = registryJson as unknown as AssetRegistry;
export const equipmentLedger = equipmentLedgerJson as unknown as EquipmentLedger;
export const weakTopology = weakTopologyJson as unknown as WeakCurrentTopology;

export function getEquipmentsByLocation(assetId: string): EquipmentLedgerEntry[] {
  return equipmentLedger.equipments.filter((e) => e.location_asset_id === assetId);
}

export const SURFACE_LABELS: Record<string, string> = {
  permeable_brick: "透水砖",
  brick: "砖砌路面",
  concrete: "混凝土水泥地",
};

export const allPanels: PanelAssembly[] = [
  apCtrlJson as unknown as PanelAssembly,
  apEdge01Json as unknown as PanelAssembly,
  apEdge02Json as unknown as PanelAssembly,
  apEdge03Json as unknown as PanelAssembly,
];

export const panelsById: Record<string, PanelAssembly> = Object.fromEntries(
  allPanels.map((p) => [p.panel_id, p]),
);

const assetByIdMap = new Map<string, AssetRegistryEntry>(
  assetRegistry.assets.map((a) => [a.asset_id, a]),
);

const spatialByIdMap = new Map<string, SpatialObject>(
  siteSpatial.objects.map((o) => [o.object_id, o]),
);

export function findAssetById(assetId: string): AssetRegistryEntry | null {
  return assetByIdMap.get(assetId) ?? null;
}

export function findSpatialById(objectId: string): SpatialObject | null {
  return spatialByIdMap.get(objectId) ?? null;
}

export function findAssetBySpatial(
  spatialObjectId: string,
  opts?: { spatialIndex?: number; componentId?: string },
): AssetRegistryEntry | null {
  if (opts?.componentId) {
    return (
      assetRegistry.assets.find(
        (a) => a.spatial_object_id === spatialObjectId && a.component_id === opts.componentId,
      ) ?? null
    );
  }
  if (opts?.spatialIndex !== undefined) {
    return (
      assetRegistry.assets.find(
        (a) => a.spatial_object_id === spatialObjectId && a.spatial_index === opts.spatialIndex,
      ) ?? null
    );
  }
  return assetRegistry.assets.find((a) => a.spatial_object_id === spatialObjectId) ?? null;
}

export function getAssetStatus(asset: AssetRegistryEntry): "confirmed" | "estimated" {
  const sp = findSpatialById(asset.spatial_object_id);
  if (!sp) return "estimated";
  if (asset.component_id && "components" in sp && Array.isArray(sp.components)) {
    const comp = sp.components.find((c) => c.id === asset.component_id);
    if (comp) return comp.status === "confirmed" ? "confirmed" : "estimated";
  }
  return sp.pose.status === "confirmed" ? "confirmed" : "estimated";
}

export const CATEGORY_LABELS: Record<string, string> = {
  fish_tank: "养殖鱼池",
  hydro_raceway: "水培菜池",
  water_treatment: "水处理与调理设施",
  water_source: "水源设施",
  equipment: "动设备 (风机/水泵)",
  facility: "厂房功能区",
  cabinet: "电气控制柜",
  camera: "视频监控机位",
};

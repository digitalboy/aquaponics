import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PanelAssemblySchema } from '../src/electrical/cabinet';
import { AssetRegistrySchema, EquipmentLedgerSchema, SiteSpatialModelSchema } from '../src/spatial';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function readJson(relPath: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relPath), 'utf-8'));
}

function main() {
  const spatial = SiteSpatialModelSchema.parse(readJson('data/spatial_guangming_b3_b2.json'));
  const registry = AssetRegistrySchema.parse(readJson('data/asset_registry_guangming_01.json'));

  const objectMap = new Map(spatial.objects.map((o) => [o.object_id, o]));
  const seenAssetIds = new Set<string>();

  for (const entry of registry.assets) {
    if (seenAssetIds.has(entry.asset_id)) {
      throw new Error(`Duplicate asset_id in registry: ${entry.asset_id}`);
    }
    seenAssetIds.add(entry.asset_id);

    if (!/^B[23]-/.test(entry.asset_id)) {
      throw new Error(`Asset ID missing building prefix (B2-/B3-): ${entry.asset_id}`);
    }

    const spatialObj = objectMap.get(entry.spatial_object_id);
    if (!spatialObj) {
      throw new Error(`Missing spatial_object_id "${entry.spatial_object_id}" for asset ${entry.asset_id}`);
    }

    if (entry.component_id) {
      const components = 'components' in spatialObj && Array.isArray(spatialObj.components) ? spatialObj.components : [];
      if (!components.some((c) => c.id === entry.component_id)) {
        throw new Error(`Missing component_id "${entry.component_id}" in ${entry.spatial_object_id} for ${entry.asset_id}`);
      }
    }
  }

  // 校验动设备维保台账外键
  const ledger = EquipmentLedgerSchema.parse(readJson('data/equipment_ledger_guangming_01.json'));
  for (const eq of ledger.equipments) {
    if (!seenAssetIds.has(eq.location_asset_id)) {
      throw new Error(`Missing location_asset_id "${eq.location_asset_id}" for equipment ${eq.equipment_id}`);
    }
  }

  // 校验控制柜 JSON 契约与 asset_id 映射
  const panelFiles = ['ap-ctrl.json', 'ap-edge-01.json', 'ap-edge-03.json'];
  const parsedPanels = panelFiles.map((f) => PanelAssemblySchema.parse(readJson(`fixtures/panels/${f}`)));
  const apCtrl = parsedPanels.find((p) => p.panel_id === 'AP-CTRL');
  if (!apCtrl || apCtrl.asset_id !== 'B3-AP-CTRL') {
    throw new Error('ap-ctrl.json must declare asset_id = "B3-AP-CTRL"');
  }

  console.log(
    `[PASS] SSOT cross-check passed: ${registry.assets.length} assets, ${spatial.objects.length} spatial objects, ${parsedPanels.length} panels, ${ledger.equipments.length} equipments.`,
  );
}

main();

#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const D1_DATABASE_ID = "e16dddc5-ad63-4dd6-8f79-82af5bac37ff";
const ROOT_DIR = process.cwd();
const REGISTRY_PATH = path.join(
  ROOT_DIR,
  "packages/schema/data/asset_registry_guangming_01.json",
);
const LEDGER_PATH = path.join(
  ROOT_DIR,
  "packages/schema/data/equipment_ledger_guangming_01.json",
);

const CATEGORY_META = {
  fish_tank: { label: "养殖鱼池", scope: "facility" },
  hydro_raceway: { label: "水培菜池", scope: "facility" },
  water_treatment: { label: "水处理与调理设施", scope: "facility" },
  water_source: { label: "水源设施", scope: "facility" },
  facility: { label: "厂房功能区", scope: "facility" },
  equipment: { label: "动设备 (风机/水泵)", scope: "equipment" },
  cabinet: { label: "电气控制柜", scope: "equipment" },
  camera: { label: "视频监控机位", scope: "equipment" },
  power_ctrl: { label: "动力电气", scope: "equipment" },
  lab_instrument: { label: "化验仪器", scope: "equipment" },
  hand_tool: { label: "工具工器具", scope: "tool" },
  consumable: { label: "耗材配件", scope: "consumable" },
  office_facility: { label: "行政设施", scope: "general" },
};

const UPSERT_SQL = `INSERT INTO assets (
  id, site_code, asset_scope, name, category, category_label, quantity,
  completeness_status, lifecycle_status,
  parent_asset_id, spatial_object_id, spatial_index, component_id,
  source_note, reported_by_name, created_at_utc, updated_at_utc
) VALUES (
  ?, ?, ?, ?, ?, ?, 1,
  'draft_discovered', 'in_use',
  NULLIF(?, ''), NULLIF(?, ''), CAST(NULLIF(?, '') AS INTEGER), NULLIF(?, ''),
  NULLIF(?, ''), '系统标准库同步', ?, ?
)
ON CONFLICT(id) DO UPDATE SET
  site_code = excluded.site_code,
  asset_scope = excluded.asset_scope,
  name = excluded.name,
  category = excluded.category,
  category_label = excluded.category_label,
  parent_asset_id = COALESCE(excluded.parent_asset_id, assets.parent_asset_id),
  spatial_object_id = excluded.spatial_object_id,
  spatial_index = excluded.spatial_index,
  component_id = excluded.component_id,
  source_note = COALESCE(excluded.source_note, assets.source_note),
  updated_at_utc = excluded.updated_at_utc`;

function main() {
  const dryRun = process.argv.includes("--dry-run");
  const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, "utf8"));
  const ledger = JSON.parse(fs.readFileSync(LEDGER_PATH, "utf8"));

  const ledgerById = new Map(
    (ledger.equipments ?? []).map((e) => [e.equipment_id, e]),
  );

  const now = new Date().toISOString();
  const siteCode = registry.site_id === "guangming-01" ? "GM01" : "GM01";

  // 踩坑经验：cf d1 没有 execute 子命令，批量参数化同步需使用 `cf d1 query <id> --batch @file.json`
  // 且每个 params 项按字符串传递，配合 SQL 内的 NULLIF / CAST 处理空值和整数。
  const batch = [];
  for (const asset of registry.assets ?? []) {
    const meta = CATEGORY_META[asset.category] ?? {
      label: asset.category,
      scope: "general",
    };
    const eq = ledgerById.get(asset.asset_id);
    const parentAssetId = eq?.location_asset_id ?? "";

    const noteParts = [];
    if (Array.isArray(asset.feishu_aliases) && asset.feishu_aliases.length > 0) {
      noteParts.push(`飞书别名:${asset.feishu_aliases.join(",")}`);
    }
    if (asset.panel_id) noteParts.push(`电路柜:${asset.panel_id}`);
    if (asset.note) noteParts.push(asset.note);
    if (eq?.note) noteParts.push(eq.note);
    const sourceNote = noteParts.length > 0 ? noteParts.join(" | ") : "";

    const spatialIdxStr =
      asset.spatial_index !== null && asset.spatial_index !== undefined
        ? String(Math.trunc(Number(asset.spatial_index)))
        : "";

    batch.push({
      sql: UPSERT_SQL,
      params: [
        String(asset.asset_id),
        siteCode,
        meta.scope,
        String(asset.name_zh),
        String(asset.category),
        meta.label,
        String(parentAssetId),
        String(asset.spatial_object_id ?? ""),
        spatialIdxStr,
        String(asset.component_id ?? ""),
        sourceNote,
        now,
        now,
      ],
    });
  }

  console.log(`[assets:sync] 已生成 ${batch.length} 条工程资产幂等同步任务。`);

  if (dryRun) {
    console.log(JSON.stringify(batch.slice(0, 2), null, 2));
    return;
  }

  const tmpFile = path.join(os.tmpdir(), `aquaponics-assets-batch-${Date.now()}.json`);
  fs.writeFileSync(tmpFile, JSON.stringify(batch), "utf8");
  try {
    const isWin = process.platform === "win32";
    const cmd = isWin ? "cmd.exe" : "cf";
    const args = isWin
      ? ["/c", "cf", "d1", "query", D1_DATABASE_ID, "--batch", `@${tmpFile}`]
      : ["d1", "query", D1_DATABASE_ID, "--batch", `@${tmpFile}`];
    execFileSync(cmd, args, { stdio: "inherit" });
    console.log("[assets:sync] 远端 D1 assets 表同步完成！");
  } finally {
    if (fs.existsSync(tmpFile)) {
      fs.unlinkSync(tmpFile);
    }
  }
}

main();

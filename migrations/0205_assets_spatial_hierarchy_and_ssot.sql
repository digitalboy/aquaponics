-- ADR-0008: 为全厂共享 assets 表增加基地归属、资产分层域、父级挂载及空间映射结构化字段
ALTER TABLE assets ADD COLUMN site_code TEXT NOT NULL DEFAULT 'GM01';
ALTER TABLE assets ADD COLUMN asset_scope TEXT NOT NULL DEFAULT 'general';
ALTER TABLE assets ADD COLUMN parent_asset_id TEXT;
ALTER TABLE assets ADD COLUMN spatial_object_id TEXT;
ALTER TABLE assets ADD COLUMN spatial_index INTEGER;
ALTER TABLE assets ADD COLUMN component_id TEXT;

CREATE INDEX IF NOT EXISTS idx_assets_site_scope
  ON assets (site_code, asset_scope, category);

CREATE INDEX IF NOT EXISTS idx_assets_parent
  ON assets (parent_asset_id);

CREATE INDEX IF NOT EXISTS idx_assets_spatial
  ON assets (spatial_object_id, spatial_index);

-- 回填存量记录的 asset_scope，区分固定设施、机电弱电设备与工器具/耗材
UPDATE assets
SET asset_scope = CASE
  WHEN category IN ('fish_tank', 'hydro_raceway', 'water_treatment', 'water_source', 'facility') THEN 'facility'
  WHEN category IN ('equipment', 'cabinet', 'camera', 'power_ctrl', 'lab_instrument') THEN 'equipment'
  WHEN category = 'hand_tool' THEN 'tool'
  WHEN category = 'consumable' THEN 'consumable'
  ELSE 'general'
END;

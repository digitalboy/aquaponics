-- 0500_veg_production_mvp.sql
-- 植物生产全流程宽松数据模型 MVP (guoshu-core-db)
-- 所有 *_utc 时间字段严格采用 ISO 8601 UTC 毫秒格式 (YYYY-MM-DDTHH:mm:ss.sssZ)
-- 业务大概日期采用北京时间 YYYY-MM-DD / YYYY-MM，配合 date_precision 使用
-- 设计原则：跨环节逻辑关联字段均允许 NULL，不设阻塞现场写入的强外键，支持事后认亲补全

-- 1. 轻量种植容器表（长条育苗花盆、基质槽等；固定水培菜池直接复用 assets.id）
CREATE TABLE IF NOT EXISTS veg_containers (
  id TEXT PRIMARY KEY,
  site_code TEXT NOT NULL DEFAULT 'GM01',
  building_id TEXT NOT NULL DEFAULT 'B3',
  zone_name TEXT NOT NULL DEFAULT '育苗区',
  container_type TEXT NOT NULL,           -- 'nursery_pot' | 'substrate_bed' | 'other'
  code TEXT NOT NULL,                     -- 现场标签编号，如 'B3-POT-001' ~ 'B3-POT-999'
  name TEXT NOT NULL,                     -- 如 '育苗区 001号长条花盆'
  length_m REAL,
  width_m REAL,
  status TEXT NOT NULL DEFAULT 'active',  -- 'active' | 'retired'
  note TEXT NOT NULL DEFAULT '',
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL,
  UNIQUE (site_code, code)
);

CREATE INDEX IF NOT EXISTS idx_veg_containers_site_type
  ON veg_containers (site_code, container_type, status, code);

-- 2. 种子/种苗/耗材采购源头账（不强求立即绑定下游批次）
CREATE TABLE IF NOT EXISTS veg_procurements (
  id TEXT PRIMARY KEY,
  site_code TEXT NOT NULL DEFAULT 'GM01',
  supplier_name TEXT NOT NULL,
  item_name TEXT NOT NULL,
  item_type TEXT NOT NULL,                -- 'seed' | 'seedling' | 'substrate' | 'other'
  crop_name TEXT NOT NULL DEFAULT '',
  quantity REAL,
  unit TEXT NOT NULL DEFAULT '',
  arrived_date_approx TEXT,
  date_precision TEXT NOT NULL DEFAULT 'exact', -- 'exact' | 'approx' | 'unknown'
  procurement_ref TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  recorder_open_id TEXT NOT NULL,
  recorder_name TEXT NOT NULL,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_veg_procurements_site_created
  ON veg_procurements (site_code, created_at_utc DESC);

-- 3. 生产批次主表（支持先盘点后补源头、模糊日期与完整度标记）
CREATE TABLE IF NOT EXISTS veg_batches (
  id TEXT PRIMARY KEY,
  site_code TEXT NOT NULL DEFAULT 'GM01',
  batch_code TEXT NOT NULL,
  crop_name TEXT NOT NULL,
  cultivation_mode TEXT NOT NULL,         -- 'nursery_pot' | 'floating_board' | 'brush_bed' | 'substrate' | 'unknown'
  propagation_mode TEXT NOT NULL DEFAULT 'unknown', -- 'self_nursery' | 'purchased_seedling' | 'unknown'
  source_procurement_id TEXT,             -- 可空：逻辑关联 veg_procurements.id
  parent_batch_id TEXT,                   -- 可空：逻辑关联移栽前的 veg_batches.id
  started_date_approx TEXT,               -- YYYY-MM-DD 或 YYYY-MM
  date_precision TEXT NOT NULL DEFAULT 'unknown', -- 'exact' | 'approx' | 'unknown'
  estimated_qty REAL,
  qty_unit TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'growing', -- 'nursery' | 'growing' | 'harvesting' | 'closed' | 'scrapped'
  completeness_status TEXT NOT NULL DEFAULT 'unlinked', -- 'unlinked' | 'partial' | 'complete'
  note TEXT NOT NULL DEFAULT '',
  recorder_open_id TEXT NOT NULL,
  recorder_name TEXT NOT NULL,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_veg_batches_site_status
  ON veg_batches (site_code, status, completeness_status, updated_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_veg_batches_source
  ON veg_batches (source_procurement_id);

CREATE INDEX IF NOT EXISTS idx_veg_batches_parent
  ON veg_batches (parent_batch_id);

-- 4. 批次与容器/菜池空间占用映射（支持 2 米刻度区间与一池多批）
CREATE TABLE IF NOT EXISTS veg_batch_allocations (
  id TEXT PRIMARY KEY,
  site_code TEXT NOT NULL DEFAULT 'GM01',
  batch_id TEXT NOT NULL,
  target_type TEXT NOT NULL,              -- 'asset_raceway' | 'veg_container'
  asset_id TEXT,                          -- 固定菜池 ID，如 'B3-HYDRO-NW-03'
  container_id TEXT,                      -- 育苗花盆/基质槽 ID
  range_start_m REAL,                     -- 菜池起始米数（如 0.0 / 2.0）
  range_end_m REAL,                       -- 菜池结束米数（如 10.0）
  slot_label TEXT NOT NULL DEFAULT '',    -- 口语区段描述，如 '东头' / '全池'
  board_count INTEGER,                    -- 浮板数量（仅浮板模式使用，不编板号）
  placed_at_utc TEXT NOT NULL,
  cleared_at_utc TEXT,                    -- NULL 表示当前仍在占用
  note TEXT NOT NULL DEFAULT '',
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_veg_alloc_batch
  ON veg_batch_allocations (batch_id, cleared_at_utc);

CREATE INDEX IF NOT EXISTS idx_veg_alloc_asset
  ON veg_batch_allocations (site_code, asset_id, cleared_at_utc);

CREATE INDEX IF NOT EXISTS idx_veg_alloc_container
  ON veg_batch_allocations (site_code, container_id, cleared_at_utc);

-- 5. 过程与异常流水表（虫害/枯萎/死苗/盘点/移栽/采收，允许仅挂容器不强求先有批次）
CREATE TABLE IF NOT EXISTS veg_events (
  id TEXT PRIMARY KEY,
  site_code TEXT NOT NULL DEFAULT 'GM01',
  event_type TEXT NOT NULL,               -- 'sow' | 'transplant' | 'count_check' | 'pest' | 'disease_wilt' | 'dead' | 'harvest' | 'clear' | 'note'
  batch_id TEXT,                          -- 可空：事后可归户
  asset_id TEXT,                          -- 可空：固定菜池 ID
  container_id TEXT,                      -- 可空：花盆/基质槽 ID
  range_start_m REAL,
  range_end_m REAL,
  slot_label TEXT NOT NULL DEFAULT '',
  quantity REAL,
  qty_unit TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT 'info',  -- 'info' | 'warn' | 'critical'
  occurred_at_utc TEXT NOT NULL,
  raw_note TEXT NOT NULL DEFAULT '',
  meta_json TEXT,
  recorder_open_id TEXT NOT NULL,
  recorder_name TEXT NOT NULL,
  created_at_utc TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_veg_events_site_occurred
  ON veg_events (site_code, occurred_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_veg_events_batch
  ON veg_events (batch_id, occurred_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_veg_events_asset
  ON veg_events (asset_id, occurred_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_veg_events_container
  ON veg_events (container_id, occurred_at_utc DESC);

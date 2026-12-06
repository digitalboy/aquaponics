-- 全厂共享实物资产主表（遵循 ADR-0007，品牌/型号/价格/购买日期允许留空待后续补录）
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'C',
  quantity INTEGER NOT NULL DEFAULT 1,
  brand TEXT,
  model TEXT,
  purchased_at_utc TEXT,
  acquisition_cost REAL,
  completeness_status TEXT NOT NULL DEFAULT 'draft_discovered',
  source_session_id TEXT,
  source_note TEXT,
  reported_by_open_id TEXT,
  reported_by_name TEXT,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_assets_name
  ON assets (name);

CREATE INDEX IF NOT EXISTS idx_assets_completeness
  ON assets (completeness_status, updated_at_utc DESC);

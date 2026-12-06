-- 为全厂共享 assets 表增加实物物理生命周期字段（与信息完整度 completeness_status 正交）
-- lifecycle_status: in_use | idle | repairing | lost | retired | returned
ALTER TABLE assets ADD COLUMN lifecycle_status TEXT NOT NULL DEFAULT 'in_use';
ALTER TABLE assets ADD COLUMN status_changed_at_utc TEXT;
ALTER TABLE assets ADD COLUMN status_note TEXT;

CREATE INDEX IF NOT EXISTS idx_assets_lifecycle
  ON assets (lifecycle_status, updated_at_utc DESC);

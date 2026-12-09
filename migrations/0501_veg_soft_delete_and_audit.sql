-- 0501_veg_soft_delete_and_audit.sql
-- 为植物生产台账增加软删除与作废标记，防止一线误操作留下脏数据

ALTER TABLE veg_procurements ADD COLUMN record_status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE veg_batches ADD COLUMN record_status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE veg_events ADD COLUMN record_status TEXT NOT NULL DEFAULT 'active';

CREATE INDEX IF NOT EXISTS idx_veg_procurements_record_status
  ON veg_procurements (site_code, record_status, created_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_veg_batches_record_status
  ON veg_batches (site_code, record_status, updated_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_veg_events_record_status
  ON veg_events (site_code, record_status, occurred_at_utc DESC);

-- 0502_veg_vision_reports.sql
-- 植物每日视觉巡检对比日志表 (guoshu-core-db)
-- 所有 *_utc 时间字段严格采用 ISO 8601 UTC 毫秒格式 (YYYY-MM-DDTHH:mm:ss.sssZ)

CREATE TABLE IF NOT EXISTS veg_vision_reports (
  id TEXT PRIMARY KEY,
  site_code TEXT NOT NULL DEFAULT 'GM01',
  report_date TEXT NOT NULL,              -- YYYY-MM-DD (北京时间)
  prev_date TEXT NOT NULL,                -- 对比的基准日期 YYYY-MM-DD
  status TEXT NOT NULL DEFAULT 'ok',      -- 'ok' | 'partial' | 'error'
  summary_md TEXT NOT NULL,
  camera_results_json TEXT NOT NULL,
  feishu_sent_at_utc TEXT,
  feishu_status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'sent' | 'skipped' | 'error'
  feishu_detail TEXT NOT NULL DEFAULT '',
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL,
  UNIQUE (site_code, report_date)
);

CREATE INDEX IF NOT EXISTS idx_veg_vision_reports_site_date
  ON veg_vision_reports (site_code, report_date DESC);

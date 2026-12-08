-- 0015_attendance_leaves_and_weekly.sql
-- 员工调休与请假台账表（支持提前报备 advance 与事后补填 makeup，支持全天 8h / 上午 4.5h / 下午 3.5h / 自定义小时）
-- 所有时间戳统一采用严格 ISO 8601 UTC (YYYY-MM-DDTHH:mm:ss.sssZ)

CREATE TABLE IF NOT EXISTS attendance_leaves (
  leave_id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  person_name TEXT NOT NULL,
  leave_date TEXT NOT NULL, -- 北京时间自然日 YYYY-MM-DD
  period TEXT NOT NULL CHECK (period IN ('full_day', 'am', 'pm', 'hours')),
  hours REAL NOT NULL,
  leave_type TEXT NOT NULL CHECK (leave_type IN ('comp_off', 'personal', 'sick', 'annual', 'other')),
  apply_mode TEXT NOT NULL CHECK (apply_mode IN ('advance', 'makeup')),
  is_makeup INTEGER NOT NULL DEFAULT 0 CHECK (is_makeup IN (0, 1)),
  reason TEXT,
  created_by_open_id TEXT,
  created_by_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attendance_leaves_site_date
  ON attendance_leaves (site_id, leave_date, person_id);

CREATE INDEX IF NOT EXISTS idx_attendance_leaves_person_date
  ON attendance_leaves (person_id, leave_date);

-- 0017_attendance_monthly_balances.sql
-- 1. 为正式员工表 staff_faces 增加入职日期 (joined_at) 与每月基础可休天数 (monthly_rest_days，默认 4 天)
-- 2. 建立月度调休结余台账表 attendance_monthly_balances，用于记录每月核对确认后的结余小时数（8 小时 = 1 天）
-- 所有时间戳统一采用严格 ISO 8601 UTC (YYYY-MM-DDTHH:mm:ss.sssZ)

ALTER TABLE staff_faces ADD COLUMN joined_at TEXT;
ALTER TABLE staff_faces ADD COLUMN monthly_rest_days REAL NOT NULL DEFAULT 4.0;

-- 梁凤娣与蔡启燕正式入职日期均为 2026-10-27
UPDATE staff_faces
SET joined_at = '2026-10-27',
    monthly_rest_days = 4.0,
    updated_at = '2026-12-09T10:05:00.000Z'
WHERE person_id IN ('ou_bc802698c1c033aef0fc76d8a47f6828', 'ou_df5f70cc93270c01ad6632669fb7a50c')
  AND site_id = 'guangming-01';

CREATE TABLE IF NOT EXISTS attendance_monthly_balances (
  balance_id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  person_name TEXT NOT NULL,
  year_month TEXT NOT NULL, -- 北京时间自然月 YYYY-MM
  standard_work_hours REAL NOT NULL, -- 当月应出勤工时 (当月天数 - monthly_rest_days) * 8.0
  actual_work_hours REAL NOT NULL,   -- 当月实际在厂工时（含白天与晚间弹性排班）
  rest_hours REAL NOT NULL DEFAULT 0, -- 当月基础月休小时数（leave_type = 'other'）
  leave_hours REAL NOT NULL DEFAULT 0, -- 当月请假小时数（personal/sick）
  delta_hours REAL NOT NULL,         -- 当月净结余小时（>0 表示可调休余额增加）
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('draft', 'confirmed')),
  note TEXT,
  confirmed_by_name TEXT,
  confirmed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(site_id, person_id, year_month)
);

CREATE INDEX IF NOT EXISTS idx_attendance_monthly_balances_person
  ON attendance_monthly_balances (site_id, person_id, year_month);

-- 写入已核定的梁凤娣 2026-11 月度结余：应出勤 26天(208h)，实出勤 215h + 晚间弹性排班 6.5h = 221.5h，净结余 +13.5h
INSERT OR REPLACE INTO attendance_monthly_balances (
  balance_id, site_id, person_id, person_name, year_month,
  standard_work_hours, actual_work_hours, rest_hours, leave_hours, delta_hours,
  status, note, confirmed_by_name, confirmed_at, created_at, updated_at
) VALUES (
  'bal_202611_a47f6828', 'guangming-01', 'ou_bc802698c1c033aef0fc76d8a47f6828', '梁凤娣', '2026-11',
  208.0, 221.5, 25.0, 0.0, 13.5,
  'confirmed', '11月应休4天实休3天(25h)，另11-17晚3.5h、11-29晚3.0h，净结余13.5h', '张扬',
  '2026-12-09T10:05:00.000Z', '2026-12-09T10:05:00.000Z', '2026-12-09T10:05:00.000Z'
);

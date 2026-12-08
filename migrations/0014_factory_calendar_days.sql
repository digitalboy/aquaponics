-- 0014_factory_calendar_days.sql
-- 农业工厂厂区日历与法定节假日/调休表（按东八区北京时间 YYYY-MM-DD 唯一标识）
-- 用于支撑每周六天工作制（周一~周六工作日，周日休息日）与法定节假日/调休/加班倍率核算
-- 所有时间戳统一采用严格 ISO 8601 UTC (YYYY-MM-DDTHH:mm:ss.sssZ)

CREATE TABLE IF NOT EXISTS factory_calendar_days (
  cal_date TEXT PRIMARY KEY,
  year INTEGER NOT NULL,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  day_type TEXT NOT NULL CHECK (day_type IN ('workday', 'rest_sunday', 'statutory_holiday', 'adjusted_workday', 'company_holiday')),
  is_sunday INTEGER NOT NULL DEFAULT 0 CHECK (is_sunday IN (0, 1)),
  is_public_holiday INTEGER NOT NULL DEFAULT 0 CHECK (is_public_holiday IN (0, 1)),
  wage_multiplier INTEGER NOT NULL DEFAULT 1 CHECK (wage_multiplier IN (1, 2, 3)),
  holiday_name TEXT,
  source TEXT NOT NULL DEFAULT 'auto_rule',
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_factory_calendar_year_type
  ON factory_calendar_days (year, day_type, cal_date);

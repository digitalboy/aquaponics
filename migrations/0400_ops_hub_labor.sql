-- 0400_ops_hub_labor.sql
-- 基地运营 AI 问答微服务 (apps/ops-hub) 一期：临时工用工与多轮对话持久化表结构 (guoshu-core-db)
-- 所有 *_utc 时间字段严格采用 ISO 8601 UTC 毫秒格式 (YYYY-MM-DDTHH:mm:ss.sssZ)
-- 业务日期 work_date / plan_date 采用北京时间 (UTC+8) YYYY-MM-DD

CREATE TABLE IF NOT EXISTS labor_workers (
  id TEXT PRIMARY KEY,
  site_code TEXT NOT NULL DEFAULT 'GM01',
  name TEXT NOT NULL,
  skill_tag TEXT NOT NULL DEFAULT '普通',
  default_daily_rate_fen INTEGER,
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'inactive'
  feishu_record_id TEXT,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL,
  UNIQUE (site_code, name)
);

CREATE INDEX IF NOT EXISTS idx_labor_workers_site_status
  ON labor_workers (site_code, status, name);

CREATE TABLE IF NOT EXISTS labor_work_logs (
  id TEXT PRIMARY KEY,
  site_code TEXT NOT NULL DEFAULT 'GM01',
  work_date TEXT NOT NULL,             -- YYYY-MM-DD (北京时间)
  worker_id TEXT NOT NULL,
  worker_name TEXT NOT NULL,
  zone TEXT NOT NULL,                  -- 工作区域，例如 'B2大棚'
  task_desc TEXT NOT NULL,             -- 具体工作内容
  duration_mode TEXT NOT NULL,         -- 'full_day' | 'half_day' | 'hourly'
  hours REAL NOT NULL DEFAULT 8,       -- 实际工时
  work_units REAL NOT NULL DEFAULT 1,  -- 折算工天 (1.0 / 0.5 / hours/8)
  recorder_open_id TEXT NOT NULL,
  recorder_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'deleted'
  feishu_record_id TEXT,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_labor_work_logs_date_status
  ON labor_work_logs (site_code, work_date DESC, status);

CREATE INDEX IF NOT EXISTS idx_labor_work_logs_worker_date
  ON labor_work_logs (worker_id, work_date DESC, status);

CREATE INDEX IF NOT EXISTS idx_labor_work_logs_recorder_date
  ON labor_work_logs (recorder_open_id, work_date DESC);

CREATE TABLE IF NOT EXISTS labor_daily_plans (
  id TEXT PRIMARY KEY,
  site_code TEXT NOT NULL DEFAULT 'GM01',
  plan_date TEXT NOT NULL,             -- YYYY-MM-DD (北京时间)
  planned_headcount INTEGER NOT NULL,
  plan_note TEXT NOT NULL DEFAULT '',
  recorder_open_id TEXT NOT NULL,
  recorder_name TEXT NOT NULL,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL,
  UNIQUE (site_code, plan_date, recorder_open_id)
);

CREATE INDEX IF NOT EXISTS idx_labor_daily_plans_site_date
  ON labor_daily_plans (site_code, plan_date DESC);

CREATE TABLE IF NOT EXISTS labor_audit_logs (
  id TEXT PRIMARY KEY,
  site_code TEXT NOT NULL DEFAULT 'GM01',
  target_table TEXT NOT NULL,
  target_id TEXT NOT NULL,
  action TEXT NOT NULL,                -- 'create' | 'update' | 'delete'
  before_json TEXT,
  after_json TEXT,
  reason TEXT NOT NULL DEFAULT '',
  operator_open_id TEXT NOT NULL,
  operator_name TEXT NOT NULL,
  created_at_utc TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_labor_audit_logs_target
  ON labor_audit_logs (target_table, target_id, created_at_utc DESC);

CREATE TABLE IF NOT EXISTS ops_sessions (
  id TEXT PRIMARY KEY,
  site_code TEXT NOT NULL DEFAULT 'GM01',
  domain TEXT NOT NULL DEFAULT 'labor', -- 'labor' | 'fish' | 'veg'
  operator_open_id TEXT NOT NULL,
  operator_name TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'clarifying', -- 'clarifying' | 'ready' | 'submitted' | 'query_only'
  last_interaction_id TEXT,
  draft_payload_json TEXT,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ops_sessions_operator_updated
  ON ops_sessions (operator_open_id, updated_at_utc DESC);

CREATE TABLE IF NOT EXISTS ops_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL,                  -- 'user' | 'assistant'
  content TEXT NOT NULL,
  draft_snapshot_json TEXT,
  interaction_id TEXT,
  created_at_utc TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ops_messages_session_created
  ON ops_messages (session_id, created_at_utc ASC);

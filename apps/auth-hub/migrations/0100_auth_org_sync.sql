-- 0100_auth_org_sync.sql
-- 统一飞书组织架构同步与企微/飞书内部认证中心核心表 (guoshu-core-db)
-- 所有时间字段统一使用严格 ISO 8601 UTC 毫秒格式 (YYYY-MM-DDTHH:mm:ss.sssZ)

CREATE TABLE IF NOT EXISTS org_departments (
  open_department_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parent_department_id TEXT NOT NULL DEFAULT '0',
  leader_open_ids_json TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1,
  synced_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_org_departments_active
  ON org_departments(is_active, name);

CREATE TABLE IF NOT EXISTS org_users (
  open_id TEXT PRIMARY KEY,
  union_id TEXT,
  user_id TEXT,
  name TEXT NOT NULL,
  en_name TEXT,
  avatar_url TEXT,
  job_title TEXT,
  employee_no TEXT,
  department_ids_json TEXT NOT NULL DEFAULT '[]',
  department_names_json TEXT NOT NULL DEFAULT '[]',
  primary_department_id TEXT,
  is_tenant_manager INTEGER NOT NULL DEFAULT 0,
  is_activated INTEGER NOT NULL DEFAULT 1,
  is_resigned INTEGER NOT NULL DEFAULT 0,
  is_frozen INTEGER NOT NULL DEFAULT 0,
  is_exited INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  role TEXT NOT NULL DEFAULT 'member',
  last_login_at TEXT,
  synced_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_org_users_active
  ON org_users(is_active, role, name);

CREATE TABLE IF NOT EXISTS org_sync_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  status TEXT NOT NULL,
  departments_synced INTEGER NOT NULL DEFAULT 0,
  users_synced INTEGER NOT NULL DEFAULT 0,
  deactivated_users INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);

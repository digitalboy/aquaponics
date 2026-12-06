-- 0101_ai_usage_logs.sql
-- 全厂 AI 模型调用与 Token / 费用审计台账 (guoshu-core-db)
-- 所有时间字段统一使用严格 ISO 8601 UTC 毫秒格式 (YYYY-MM-DDTHH:mm:ss.sssZ)

CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service TEXT NOT NULL,
  scenario TEXT NOT NULL,
  engine TEXT NOT NULL,
  model TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_open_id TEXT,
  actor_name TEXT NOT NULL,
  actor_department TEXT,
  session_id TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  thought_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok',
  error_message TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_created
  ON ai_usage_logs(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_actor
  ON ai_usage_logs(actor_type, actor_open_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_service_model
  ON ai_usage_logs(service, model, created_at DESC);

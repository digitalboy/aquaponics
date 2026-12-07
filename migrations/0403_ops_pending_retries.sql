-- 0403_ops_pending_retries.sql
-- 基地运营问答后台自动重试队列：当 AI 网关临时受限/限流/超时时，即使关闭页面也由 Cron 每分钟自动重试

CREATE TABLE IF NOT EXISTS ops_retry_queue (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  operator_open_id TEXT NOT NULL,
  operator_name TEXT NOT NULL,
  operator_role TEXT NOT NULL DEFAULT 'member',
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'processing' | 'succeeded' | 'failed'
  attempt_count INTEGER NOT NULL DEFAULT 1,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_retry_at_utc TEXT NOT NULL,
  last_error TEXT,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ops_retry_queue_due
  ON ops_retry_queue (status, next_retry_at_utc ASC);

CREATE INDEX IF NOT EXISTS idx_ops_retry_queue_session
  ON ops_retry_queue (session_id, status);

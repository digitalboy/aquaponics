-- 采购意图澄清会话表（所有时间均为严格 ISO 8601 UTC 毫秒字符串）
CREATE TABLE IF NOT EXISTS procurement_sessions (
  id TEXT PRIMARY KEY,
  requester_open_id TEXT NOT NULL,
  requester_name TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'unclear',
  status TEXT NOT NULL DEFAULT 'clarifying',
  last_interaction_id TEXT,
  latest_decision_json TEXT,
  draft_spec_json TEXT,
  override_conflict INTEGER NOT NULL DEFAULT 0,
  override_reason TEXT,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_proc_sessions_requester
  ON procurement_sessions (requester_open_id, updated_at_utc DESC);

-- 多轮澄清消息记录表
CREATE TABLE IF NOT EXISTS procurement_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  decision_snapshot_json TEXT,
  interaction_id TEXT,
  created_at_utc TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES procurement_sessions (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_proc_messages_session
  ON procurement_messages (session_id, created_at_utc ASC);

-- 二期预留：边缘 N100 淘宝询价出站轮询任务队列表
CREATE TABLE IF NOT EXISTS inquiry_queue (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  requester_open_id TEXT NOT NULL,
  requester_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_edge',
  confirmed_spec_json TEXT NOT NULL,
  override_conflict INTEGER NOT NULL DEFAULT 0,
  override_reason TEXT,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES procurement_sessions (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_inquiry_queue_status
  ON inquiry_queue (status, created_at_utc ASC);

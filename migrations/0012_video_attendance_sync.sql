-- 0012_video_attendance_sync.sql
-- 摄像头无感刷脸自动写入飞书考勤流水及推送去重日志表
-- 所有时间字段统一采用严格 ISO 8601 UTC (YYYY-MM-DDTHH:mm:ss.sssZ)

ALTER TABLE staff_faces ADD COLUMN attendance_enabled INTEGER NOT NULL DEFAULT 0;

-- 为蔡启燕、梁凤娣开启摄像头自动考勤同步（绑定飞书 open_id）
INSERT INTO staff_faces (person_id, site_id, name, role, status, attendance_enabled, created_at, updated_at)
VALUES
  ('ou_df5f70cc93270c01ad6632669fb7a50c', 'guangming-01', '蔡启燕', 'member', 'active', 1, '2026-12-08T07:15:00.000Z', '2026-12-08T07:15:00.000Z'),
  ('ou_bc802698c1c033aef0fc76d8a47f6828', 'guangming-01', '梁凤娣', 'member', 'active', 1, '2026-12-08T07:15:00.000Z', '2026-12-08T07:15:00.000Z')
ON CONFLICT(person_id) DO UPDATE SET
  attendance_enabled = 1,
  updated_at = excluded.updated_at;

CREATE TABLE IF NOT EXISTS attendance_push_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id TEXT NOT NULL,
  open_id TEXT NOT NULL,
  feishu_user_id TEXT NOT NULL,
  person_name TEXT NOT NULL,
  cam_id TEXT NOT NULL,
  check_time_sec INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok', 'failed')),
  error_message TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attendance_push_open_time
  ON attendance_push_logs (open_id, status, created_at);

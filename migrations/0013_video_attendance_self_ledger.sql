-- 0013_video_attendance_self_ledger.sql
-- 1. 将张扬（ou_33f33a283097c7b6a9d94dae7d242e64）加入视频考勤打卡名单
-- 2. 建立自有考勤打卡与补卡台账表 attendance_records（完全脱离飞书考勤系统，后续工时/加班/节假日由自有程序独立核算）
-- 所有时间戳统一采用严格 ISO 8601 UTC (YYYY-MM-DDTHH:mm:ss.sssZ)

UPDATE staff_faces
SET attendance_enabled = 1,
    updated_at = '2026-12-08T14:25:00.000Z'
WHERE person_id = 'ou_33f33a283097c7b6a9d94dae7d242e64'
  AND site_id = 'guangming-01';

CREATE TABLE IF NOT EXISTS attendance_records (
  record_id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  person_name TEXT NOT NULL,
  work_date TEXT NOT NULL, -- 北京时间自然日 YYYY-MM-DD
  punch_type TEXT NOT NULL CHECK (punch_type IN ('am_in', 'am_out', 'pm_in', 'pm_out', 'overtime_in', 'overtime_out', 'sighting')),
  punch_at TEXT NOT NULL, -- 实际打卡/补卡生效时间（严格 ISO 8601 UTC）
  cam_id TEXT, -- 视频自动打卡对应的摄像头编码（补卡可为空）
  sighting_id TEXT, -- 关联 face_sightings.sighting_id
  -- 补卡标识字段：清晰区分「视频自动打卡」与「人工补卡」
  punch_source TEXT NOT NULL DEFAULT 'video_auto' CHECK (punch_source IN ('video_auto', 'manual_makeup')),
  is_makeup INTEGER NOT NULL DEFAULT 0 CHECK (is_makeup IN (0, 1)),
  makeup_reason TEXT,
  makeup_by_open_id TEXT,
  makeup_by_name TEXT,
  makeup_at TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attendance_records_site_date
  ON attendance_records (site_id, work_date, person_name);

CREATE INDEX IF NOT EXISTS idx_attendance_records_person_date
  ON attendance_records (person_id, work_date, punch_at);

CREATE INDEX IF NOT EXISTS idx_attendance_records_makeup
  ON attendance_records (site_id, is_makeup, work_date);

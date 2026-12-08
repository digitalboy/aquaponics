-- 0010_video_face_sightings.sql
-- 全摄像头人脸识别轨迹、考勤打卡原始流水与正门门禁事件表
-- 所有时间戳统一采用严格 ISO 8601 UTC (YYYY-MM-DDTHH:mm:ss.sssZ)

CREATE TABLE IF NOT EXISTS face_sightings (
  sighting_id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  cam_id TEXT NOT NULL,
  person_id TEXT,
  person_name TEXT,
  similarity REAL NOT NULL DEFAULT 0,
  is_known INTEGER NOT NULL DEFAULT 0 CHECK (is_known IN (0, 1)),
  event_kind TEXT NOT NULL CHECK (event_kind IN ('sighting', 'gate_access', 'night_alert')),
  gate_action TEXT NOT NULL DEFAULT 'none' CHECK (gate_action IN ('none', 'grant', 'deny')),
  r2_key TEXT,
  detected_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_face_sightings_site_time
  ON face_sightings (site_id, detected_at);
CREATE INDEX IF NOT EXISTS idx_face_sightings_site_person_time
  ON face_sightings (site_id, person_name, detected_at);
CREATE INDEX IF NOT EXISTS idx_face_sightings_site_cam_time
  ON face_sightings (site_id, cam_id, detected_at);

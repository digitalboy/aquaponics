-- 0011_video_faces_org_sync.sql
-- 将视频人脸库与统一飞书员工表 (org_users.open_id) 对齐，并增加拍摄角度语义字段
-- 所有时间字段统一采用严格 ISO 8601 UTC (YYYY-MM-DDTHH:mm:ss.sssZ)

ALTER TABLE staff_face_samples ADD COLUMN angle TEXT NOT NULL DEFAULT 'front';

-- 平滑迁移：先插入飞书 open_id 锚点行再迁移样本与轨迹，避免外键冲突
INSERT OR IGNORE INTO staff_faces (person_id, site_id, name, role, status, created_at, updated_at)
SELECT 'ou_33f33a283097c7b6a9d94dae7d242e64', site_id, name, role, status, created_at, '2026-12-08T06:05:00.000Z'
FROM staff_faces
WHERE person_id = 'STAFF-ZHANGYANG-01';

UPDATE staff_face_samples
SET person_id = 'ou_33f33a283097c7b6a9d94dae7d242e64'
WHERE person_id = 'STAFF-ZHANGYANG-01';

DELETE FROM staff_faces
WHERE person_id = 'STAFF-ZHANGYANG-01';

UPDATE face_sightings
SET person_id = 'ou_33f33a283097c7b6a9d94dae7d242e64'
WHERE person_name = '张扬' AND (person_id IS NULL OR person_id = 'STAFF-ZHANGYANG-01');

-- 将光明基地 (guangming-01) 视频监控机位主键统一升级为带大棚前缀 B3-CAM-*，消除多棚扩建时的命名冲突
UPDATE cameras
SET cam_id = 'B3-' || cam_id,
    updated_at = '2026-12-04T07:28:00.000Z'
WHERE site_id = 'guangming-01'
  AND cam_id LIKE 'CAM-%';

UPDATE snapshots
SET cam_id = 'B3-' || cam_id
WHERE site_id = 'guangming-01'
  AND cam_id LIKE 'CAM-%';

UPDATE hls_segments
SET cam_id = 'B3-' || cam_id
WHERE site_id = 'guangming-01'
  AND cam_id LIKE 'CAM-%';

UPDATE video_events
SET cam_id = 'B3-' || cam_id,
    updated_at = '2026-12-04T07:28:00.000Z'
WHERE site_id = 'guangming-01'
  AND cam_id LIKE 'CAM-%';

UPDATE alert_states
SET cam_id = 'B3-' || cam_id,
    updated_at = '2026-12-04T07:28:00.000Z'
WHERE site_id = 'guangming-01'
  AND cam_id LIKE 'CAM-%';

UPDATE agent_commands
SET cam_id = 'B3-' || cam_id
WHERE site_id = 'guangming-01'
  AND cam_id LIKE 'CAM-%';

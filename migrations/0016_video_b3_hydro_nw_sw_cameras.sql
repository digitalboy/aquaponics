-- 0016_video_b3_hydro_nw_sw_cameras.sql
-- 接入 B3 新增两路摄像头：
-- 1. B3-CAM-HYDRO-NW-01 (192.168.0.203, 原 OSD: 门口 -> B3-西北区-向东北)
-- 2. B3-CAM-HYDRO-SW-01 (192.168.0.212, 原 OSD: 鱼池2 -> B3-西南区-向东)

INSERT INTO cameras (
  cam_id, site_id, name, zone, visibility, ip_address, rtsp_channel,
  stream_mode, audio_enabled, online_status, created_at, updated_at
) VALUES
  (
    'B3-CAM-HYDRO-NW-01', 'guangming-01', 'B3 · 西北区（向东北）', 'hydro', 'public_trace', '192.168.0.203', 102,
    'on-demand', 0, 'unknown', '2026-12-09T09:07:00.000Z', '2026-12-09T09:22:00.000Z'
  ),
  (
    'B3-CAM-HYDRO-SW-01', 'guangming-01', 'B3 · 西南区（向东）', 'hydro', 'public_trace', '192.168.0.212', 102,
    'on-demand', 0, 'unknown', '2026-12-09T09:07:00.000Z', '2026-12-09T09:07:00.000Z'
  )
ON CONFLICT(cam_id) DO UPDATE SET
  name = excluded.name,
  zone = excluded.zone,
  visibility = excluded.visibility,
  ip_address = excluded.ip_address,
  rtsp_channel = excluded.rtsp_channel,
  stream_mode = excluded.stream_mode,
  audio_enabled = 0,
  updated_at = excluded.updated_at;

INSERT INTO assets (
  id, name, category, category_label, quantity, completeness_status, lifecycle_status, source_note, reported_by_name, created_at_utc, updated_at_utc
) VALUES
  (
    'B3-CAM-HYDRO-NW-01', 'B3 · 西北区（向东北）', 'camera', '视频监控', 1, 'draft_discovered', 'in_use',
    'IP:192.168.0.203 | OSD:B3-西北区-向东北 | NVR通道:1', '系统标准库同步', '2026-12-09T09:07:00.000Z', '2026-12-09T09:22:00.000Z'
  ),
  (
    'B3-CAM-HYDRO-SW-01', 'B3 · 西南区（向东）', 'camera', '视频监控', 1, 'draft_discovered', 'in_use',
    'IP:192.168.0.212 | OSD:B3-西南区-向东 | NVR通道:4', '系统标准库同步', '2026-12-09T09:07:00.000Z', '2026-12-09T09:07:00.000Z'
  )
ON CONFLICT(id) DO UPDATE SET
  name = excluded.name,
  category = excluded.category,
  category_label = excluded.category_label,
  source_note = excluded.source_note,
  updated_at_utc = excluded.updated_at_utc;

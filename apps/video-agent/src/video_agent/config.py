from dataclasses import dataclass
import os
from pathlib import Path


@dataclass(frozen=True)
class AgentConfig:
    """边缘视频 Agent 运行时配置，从环境变量加载。"""

    gateway_url: str
    site_id: str
    agent_secret: str
    hls_ram_dir: Path
    ram_limit_mb: int
    ram_high_water_ratio: float
    snapshot_spool_dir: Path
    snapshot_spool_limit_mb: int
    mediamtx_rtsp_base: str
    snapshot_interval_sec: int
    # =========================================================================
    # 【分层高清策略备注（方案 A 现行 vs 方案 B 未来光纤宽带）】
    # 1. 一期/200G 4G 流量卡阶段（方案 A）：
    #    - snapshot_use_hd=True：保底归档、白天工人作业简报、夜间 AI 报警优先拉取主码流 (`-HD`, 2560x1440)，
    #      单张约 200~300KB，5 路全开月消耗仅约 6~9GB，细节极清晰且可远距检出人员。
    #    - live_use_hd=False：网页每 15 秒实时刷新与按需直播继续走子码流 (768x432)，保证手机端秒开不卡。
    # 2. 未来拉通光纤宽带后（方案 B）：
    #    - 只需在 .env 中设置 LIVE_USE_HD=true，即可让 15 秒实时刷新也全量切到主码流高清画面。
    # =========================================================================
    snapshot_use_hd: bool
    live_use_hd: bool
    live_hw_accel: bool
    live_width: int
    live_height: int
    live_fps: int
    live_bitrate_kbps: int
    heartbeat_idle_sec: int
    heartbeat_active_sec: int
    active_cameras: list[str]
    night_ai_enabled: bool
    site_lat: float
    site_lon: float
    night_sun_margin_min: int
    night_ai_interval_sec: int
    night_ai_conf_threshold: float
    night_ai_confirm_frames: int
    night_ai_cooldown_sec: int
    night_ai_model_path: Path
    day_ai_interval_sec: int
    day_ai_conf_threshold: float
    day_person_upload_cooldown_sec: int
    face_det_model_path: Path
    face_rec_model_path: Path
    face_gallery_path: Path
    face_cos_threshold: float
    face_sighting_cooldown_sec: int
    reid_enabled: bool
    reid_model_path: Path
    reid_sim_threshold: float
    gate_access_cameras: list[str]
    gate_access_webhook_url: str
    gate_access_cooldown_sec: int
    gate_unlock_cooldown_sec: float
    gate_dwelling_suppress_sec: float
    gate_poll_interval_sec: float
    hik_user: str
    hik_pass: str
    cam_ip_map: dict[str, str]
    night_stranger_flash_enabled: bool
    staff_flash_enabled: bool
    gate_staff_flash_cooldown_sec: float
    indoor_staff_flash_cooldown_sec: float
    stranger_light_hold_sec: float
    stranger_light_max_sec: float
    stranger_light_rest_sec: float
    stranger_loiter_alert_sec: float

    @classmethod
    def from_env(cls) -> "AgentConfig":
        raw_cams = os.getenv(
            "ACTIVE_CAMERAS",
            "B3-CAM-GATE-IN-01,B3-CAM-GATE-OUT-01,B3-CAM-BACK-IN-01,B3-CAM-FISH-PAN-01,B3-CAM-SEEDLING-01,B3-CAM-HYDRO-PAN-01,B3-CAM-HYDRO-NW-01,B3-CAM-HYDRO-SW-01",
        )
        raw_ip_map = os.getenv(
            "CAM_IP_MAP",
            "B3-CAM-GATE-IN-01=192.168.0.214,B3-CAM-GATE-OUT-01=192.168.0.217,B3-CAM-BACK-IN-01=192.168.0.205,B3-CAM-FISH-PAN-01=192.168.0.215,B3-CAM-SEEDLING-01=192.168.0.216,B3-CAM-HYDRO-PAN-01=192.168.0.218,B3-CAM-HYDRO-NW-01=192.168.0.203,B3-CAM-HYDRO-SW-01=192.168.0.212",
        )
        cam_ip_map: dict[str, str] = {}
        for pair in raw_ip_map.split(","):
            if "=" in pair:
                k, v = pair.split("=", 1)
                if k.strip() and v.strip():
                    cam_ip_map[k.strip()] = v.strip()
        return cls(
            gateway_url=os.environ["VIDEO_GATEWAY_URL"].rstrip("/"),
            site_id=os.getenv("SITE_ID", "guangming-01"),
            agent_secret=os.environ["AGENT_SECRET"],
            hls_ram_dir=Path(os.getenv("HLS_RAM_DIR", "/mnt/hls_ram")),
            ram_limit_mb=int(os.getenv("RAM_LIMIT_MB", "512")),
            ram_high_water_ratio=float(os.getenv("RAM_HIGH_WATER_RATIO", "0.80")),
            snapshot_spool_dir=Path(os.getenv("SNAPSHOT_SPOOL_DIR", "/var/spool/aquaponics/snapshots")),
            snapshot_spool_limit_mb=int(os.getenv("SNAPSHOT_SPOOL_LIMIT_MB", "1024")),
            mediamtx_rtsp_base=os.getenv("MEDIAMTX_RTSP_BASE", "rtsp://127.0.0.1:8554").rstrip("/"),
            snapshot_interval_sec=int(os.getenv("SNAPSHOT_INTERVAL_SEC", "60")),
            snapshot_use_hd=os.getenv("SNAPSHOT_USE_HD", "true").lower() in ("1", "true", "yes"),
            live_use_hd=os.getenv("LIVE_USE_HD", "true").lower() in ("1", "true", "yes"),
            live_hw_accel=os.getenv("LIVE_HW_ACCEL", "true").lower() in ("1", "true", "yes"),
            live_width=int(os.getenv("LIVE_WIDTH", "1280")),
            live_height=int(os.getenv("LIVE_HEIGHT", "720")),
            live_fps=int(os.getenv("LIVE_FPS", "20")),
            live_bitrate_kbps=int(os.getenv("LIVE_BITRATE_KBPS", "2000")),
            heartbeat_idle_sec=int(os.getenv("HEARTBEAT_IDLE_SEC", "2")),
            heartbeat_active_sec=int(os.getenv("HEARTBEAT_ACTIVE_SEC", "3")),
            active_cameras=[c.strip() for c in raw_cams.split(",") if c.strip()],
            night_ai_enabled=os.getenv("NIGHT_AI_ENABLED", "true").lower() in ("1", "true", "yes"),
            site_lat=float(os.getenv("SITE_LAT", "22.765")),
            site_lon=float(os.getenv("SITE_LON", "113.972")),
            night_sun_margin_min=int(os.getenv("NIGHT_SUN_MARGIN_MIN", "15")),
            night_ai_interval_sec=int(os.getenv("NIGHT_AI_INTERVAL_SEC", "4")),
            night_ai_conf_threshold=float(os.getenv("NIGHT_AI_CONF_THRESHOLD", "0.50")),
            night_ai_confirm_frames=int(os.getenv("NIGHT_AI_CONFIRM_FRAMES", "2")),
            night_ai_cooldown_sec=int(os.getenv("NIGHT_AI_COOLDOWN_SEC", "300")),
            night_ai_model_path=Path(os.getenv("NIGHT_AI_MODEL_PATH", "/opt/aquaponics/models/yolo26n.onnx")),
            day_ai_interval_sec=int(os.getenv("DAY_AI_INTERVAL_SEC", "10")),
            day_ai_conf_threshold=float(os.getenv("DAY_AI_CONF_THRESHOLD", "0.45")),
            day_person_upload_cooldown_sec=int(os.getenv("DAY_PERSON_UPLOAD_COOLDOWN_SEC", "300")),
            face_det_model_path=Path(os.getenv("FACE_DET_MODEL_PATH", "/opt/aquaponics/models/det_500m.onnx")),
            # 2026-12-12 实测切换：edgeface_xxs.onnx 在 N100 上单张仅 3.7ms（w600k_mbf 25.9ms / w600k_r50 1351ms），
            # 且梁凤娣 vs 蔡启燕跨人最高混淆分从 0.394 降至 0.309，类间分离度提升 69%。
            face_rec_model_path=Path(os.getenv("FACE_REC_MODEL_PATH", "/opt/aquaponics/models/edgeface_xxs.onnx")),
            face_gallery_path=Path(os.getenv("FACE_GALLERY_PATH", "/opt/aquaponics/faces/gallery.json")),
            # 2026-12-12 复盘：0.38 过松导致 0.41~0.44 区间频繁误入 face_sightings；提高至 0.45 过滤低分噪声
            face_cos_threshold=float(os.getenv("FACE_COS_THRESHOLD", "0.45")),
            face_sighting_cooldown_sec=int(os.getenv("FACE_SIGHTING_COOLDOWN_SEC", "55")),
            reid_enabled=os.getenv("REID_ENABLED", "true").lower() in ("1", "true", "yes"),
            reid_model_path=Path(os.getenv("REID_MODEL_PATH", "/opt/aquaponics/models/osnet_x0_25_msmt17.onnx")),
            reid_sim_threshold=float(os.getenv("REID_SIM_THRESHOLD", "0.70")),
            gate_access_cameras=[
                c.strip()
                for c in os.getenv("GATE_ACCESS_CAMERAS", "B3-CAM-GATE-OUT-01").split(",")
                if c.strip()
            ],
            gate_access_webhook_url=os.getenv("GATE_ACCESS_WEBHOOK_URL", "").strip(),
            gate_access_cooldown_sec=int(os.getenv("GATE_ACCESS_COOLDOWN_SEC", "30")),
            gate_unlock_cooldown_sec=float(os.getenv("GATE_UNLOCK_COOLDOWN_SEC", "2.5")),
            # 2026-12-12 复盘：15s 逗留抑制过短，员工在正门厅摘帽/系围裙超过 15s 后再抬头看镜头会被跳过；放宽至 120s
            gate_dwelling_suppress_sec=float(os.getenv("GATE_DWELLING_SUPPRESS_SEC", "120.0")),
            gate_poll_interval_sec=float(os.getenv("GATE_POLL_INTERVAL_SEC", "0.4")),
            hik_user=os.getenv("HIK_USER", "admin"),
            hik_pass=os.getenv("HIK_PASS", ""),
            cam_ip_map=cam_ip_map,
            night_stranger_flash_enabled=os.getenv("NIGHT_STRANGER_FLASH_ENABLED", "true").lower() in ("1", "true", "yes"),
            staff_flash_enabled=os.getenv("STAFF_FLASH_ENABLED", "true").lower() in ("1", "true", "yes"),
            gate_staff_flash_cooldown_sec=float(os.getenv("GATE_STAFF_FLASH_COOLDOWN_SEC", "15.0")),
            indoor_staff_flash_cooldown_sec=float(os.getenv("INDOOR_STAFF_FLASH_COOLDOWN_SEC", "120.0")),
            stranger_light_hold_sec=float(os.getenv("STRANGER_LIGHT_HOLD_SEC", "30.0")),
            stranger_light_max_sec=float(os.getenv("STRANGER_LIGHT_MAX_SEC", "600.0")),
            stranger_light_rest_sec=float(os.getenv("STRANGER_LIGHT_REST_SEC", "120.0")),
            stranger_loiter_alert_sec=float(os.getenv("STRANGER_LOITER_ALERT_SEC", "180.0")),
        )

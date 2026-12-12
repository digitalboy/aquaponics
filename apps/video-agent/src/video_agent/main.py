import asyncio
from datetime import datetime, timedelta, timezone
import json
import logging
from pathlib import Path
import time
from urllib.parse import quote

import httpx

from .config import AgentConfig
from .face_recognizer import FaceMatch, FaceRecognizer, draw_face_boxes
from .ffmpeg_runner import FFmpegRunner, RtspFrameBuffer
from .hik_light import (
    NightStrangerLightController,
    flash_staff_confirm_light,
    set_stranger_floodlight,
)
from .person_detector import MotionGateFilter, PersonDetector, draw_person_boxes
from .person_reid import PersonReID
from .sun_schedule import is_night_guard_window
from .utils import (
    atomic_spool_file,
    build_agent_headers,
    enforce_dir_quota,
    enforce_ram_watermark,
    filename_to_iso_utc,
    get_dir_used_bytes,
    utc_now_iso,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("video-agent")


class VideoAgent:
    """倍控 N100 边缘视频主调度器：心跳指令消费、定时快照、按需直播与 R2 上传。"""

    def __init__(self, cfg: AgentConfig) -> None:
        self.cfg = cfg
        self.runner = FFmpegRunner(cfg.mediamtx_rtsp_base, cfg.hls_ram_dir)
        self.desired_modes: dict[str, str] = {c: "snapshot" for c in cfg.active_cameras}
        self._uploaded_hls: set[Path] = set()
        self._hls_inflight: set[Path] = set()
        self._inflight_cmds: set[str] = set()
        self._capture_inflight: set[str] = set()
        self._cam_tcp_ok: dict[str, bool] = {c: True for c in cfg.active_cameras}
        self._cam_snap_fail_streak: dict[str, int] = {c: 0 for c in cfg.active_cameras}
        self._faces_version: str = ""
        self._last_sighting_mono: dict[tuple[str, str], float] = {}
        self._last_gate_mono: dict[tuple[str, str], float] = {}
        self._last_gate_unlock_mono: dict[tuple[str, str], float] = {}
        self._last_staff_flash_mono: dict[tuple[str, str], float] = {}
        self.night_light_ctrl = NightStrangerLightController(
            hold_sec=cfg.stranger_light_hold_sec,
            max_duration_sec=cfg.stranger_light_max_sec,
            rest_cooldown_sec=cfg.stranger_light_rest_sec,
            loiter_alert_sec=cfg.stranger_loiter_alert_sec,
        )
        self.face_rec: FaceRecognizer | None = self._init_face_recognizer()
        self.person_detector: PersonDetector | None = self._init_person_detector()
        self.person_reid: PersonReID | None = self._init_person_reid()

    def _init_person_detector(self) -> PersonDetector | None:
        if not self.cfg.night_ai_model_path.exists():
            return None
        try:
            return PersonDetector(
                model_path=self.cfg.night_ai_model_path,
                conf_threshold=self.cfg.night_ai_conf_threshold,
            )
        except Exception as exc:
            logger.warning("Person detector init failed: %s", exc)
            return None

    def _init_face_recognizer(self) -> FaceRecognizer | None:
        if not (self.cfg.face_det_model_path.exists() and self.cfg.face_rec_model_path.exists()):
            return None
        try:
            rec = FaceRecognizer(
                det_model_path=self.cfg.face_det_model_path,
                rec_model_path=self.cfg.face_rec_model_path,
                gallery_path=self.cfg.face_gallery_path,
                cos_threshold=self.cfg.face_cos_threshold,
            )
            logger.info(
                "Face recognizer ready (%d local vectors)",
                sum(len(v) for v in rec.gallery.values()),
            )
            return rec
        except Exception as exc:
            logger.warning("Face recognizer init failed: %s", exc)
            return None

    def _init_person_reid(self) -> PersonReID | None:
        if not self.cfg.reid_enabled or not self.cfg.reid_model_path.exists():
            return None
        try:
            reid = PersonReID(
                model_path=self.cfg.reid_model_path,
                sim_threshold=self.cfg.reid_sim_threshold,
            )
            logger.info("Person ReID ready (%s, thres=%.2f)", self.cfg.reid_model_path.name, self.cfg.reid_sim_threshold)
            return reid
        except Exception as exc:
            logger.warning("Person ReID init failed: %s", exc)
            return None

    def _run_reid_bind_and_fallback_sync(
        self,
        raw_bytes: bytes,
        ts_iso: str,
        person_boxes: list,
        face_matches: list[FaceMatch],
        *,
        allow_fallback: bool,
    ) -> list[FaceMatch]:
        """在工作线程中执行当天衣着特征绑定（高置信人脸）与戴帽/低头场景下的衣着轨迹补全。"""
        reid = self.person_reid
        if reid is None or not person_boxes:
            return face_matches

        try:
            dt_cst = datetime.fromisoformat(ts_iso.replace("Z", "+00:00")) + timedelta(hours=8)
            # 2026-12-12 细节优化：上午与下午之间员工可能回家换衣服，且半天请假互不干扰；
            # 以北京时间 12:30 为界划分 am / pm 半天班次，进入下午自动清空上午衣着特征。
            half_slot = "am" if (dt_cst.hour * 60 + dt_cst.minute) < (12 * 60 + 30) else "pm"
            date_str = f"{dt_cst.strftime('%Y-%m-%d')}#{half_slot}"
        except Exception:
            date_str = ts_iso[:10]

        high_faces = [m for m in face_matches if m.name and m.similarity >= reid.min_bind_face_sim]
        if not high_faces and not allow_fallback:
            return face_matches

        img_bgr = reid.decode_bgr(raw_bytes)
        if img_bgr is None:
            return face_matches

        def _find_owner_box(face_m: FaceMatch):
            cx = (face_m.x1 + face_m.x2) * 0.5
            cy = (face_m.y1 + face_m.y2) * 0.5
            cands = [b for b in person_boxes if b.x1 <= cx <= b.x2 and b.y1 <= cy <= b.y2]
            if not cands:
                return None
            return min(cands, key=lambda b: (b.x2 - b.x1) * (b.y2 - b.y1))

        bound_box_ids: set[int] = set()
        for fm in high_faces:
            owner = _find_owner_box(fm)
            if owner is None:
                continue
            bound_box_ids.add(id(owner))
            vec = reid.extract_embedding_from_bgr(img_bgr, owner)
            if vec is not None and fm.name:
                reid.bind_appearance(date_str, fm.name, vec, fm.similarity)

        if not allow_fallback:
            return face_matches

        known_names = {m.name for m in face_matches if m.name}
        # 若该人体框内已有已知人脸，不重复用 ReID 匹配
        for fm in face_matches:
            if fm.name:
                owner = _find_owner_box(fm)
                if owner is not None:
                    bound_box_ids.add(id(owner))

        merged = list(face_matches)
        for box in person_boxes:
            if id(box) in bound_box_ids:
                continue
            vec = reid.extract_embedding_from_bgr(img_bgr, box)
            if vec is None:
                continue
            rm = reid.match_box(date_str, vec, box)
            if rm is not None and rm.name not in known_names:
                known_names.add(rm.name)
                logger.info("Day ReID matched %s (sim=%.3f) without visible face", rm.name, rm.similarity)
                merged.append(
                    FaceMatch(
                        name=rm.name,
                        similarity=rm.similarity,
                        x1=rm.x1,
                        y1=rm.y1,
                        x2=rm.x2,
                        y2=rm.y2,
                    )
                )
        return merged

    async def _sync_faces_if_needed(self, client: httpx.AsyncClient, cloud_version: str | None) -> None:
        if not self.face_rec or not cloud_version or cloud_version == self._faces_version:
            return
        res = await self._signed_request(client, "GET", "/api/internal/agent/faces", b"")
        if res.status_code != 200:
            logger.warning("Face gallery sync failed (%s): %s", res.status_code, res.text)
            return
        payload = res.json()
        faces = payload.get("faces")
        if isinstance(faces, dict) and len(faces) > 0:
            count = await asyncio.to_thread(self.face_rec.update_gallery_dict, faces)
            self._faces_version = str(payload.get("faces_version") or cloud_version)
            logger.info("Synced face gallery from cloud: %d vectors (version=%s)", count, self._faces_version)
        elif isinstance(faces, dict):
            self._faces_version = str(payload.get("faces_version") or cloud_version)

    async def _signed_request(
        self,
        client: httpx.AsyncClient,
        method: str,
        path: str,
        content: bytes,
        content_type: str = "application/json",
    ) -> httpx.Response:
        headers = build_agent_headers(self.cfg.agent_secret, self.cfg.site_id, method, path, content)
        headers["Content-Type"] = content_type
        return await client.request(method, f"{self.cfg.gateway_url}{path}", content=content, headers=headers)

    async def _upload_and_ingest(
        self,
        client: httpx.AsyncClient,
        local_file: Path,
        r2_key: str,
        kind: str,
        cam_id: str,
        timestamp: str,
        duration_sec: float | None = None,
        person_count: int | None = None,
    ) -> bool:
        data = local_file.read_bytes()
        upload_path = f"/api/internal/agent/upload/{quote(r2_key, safe='/')}"
        ctype = "image/jpeg" if kind == "snapshot" else "video/mp2t"
        res = await self._signed_request(client, "PUT", upload_path, data, content_type=ctype)
        if res.status_code != 200:
            logger.warning("R2 upload failed (%s): %s", res.status_code, res.text)
            return False

        item: dict[str, object] = {
            "kind": kind,
            "cam_id": cam_id,
            "r2_key": r2_key,
            "timestamp": timestamp,
            "size_bytes": len(data),
        }
        if duration_sec is not None:
            item["duration_sec"] = duration_sec
        if person_count is not None:
            item["person_count"] = person_count

        ingest_body = json.dumps({"items": [item]}).encode("utf-8")
        ing = await self._signed_request(client, "POST", "/api/internal/agent/ingest", ingest_body)
        if ing.status_code != 200:
            logger.warning("D1 ingest failed (%s): %s", ing.status_code, ing.text)
            return False

        local_file.unlink(missing_ok=True)
        return True

    async def _capture_prefer_hd(self, cam_id: str, prefer_hd: bool) -> tuple[Path, str] | None:
        """
        优先从 `-HD` 主码流 (2560x1440) 抓帧；若 `-HD` 未配置或超时，自动降级到子码流 (768x432) 保底。
        注：一期 4G 阶段归档/AI 传 prefer_hd=True，实时网页刷新传 self.cfg.live_use_hd (默认 False)；
        未来拉通光纤宽带切换方案 B 时，将 .env 中 LIVE_USE_HD 设为 true 即可。
        """
        if prefer_hd:
            hd_snap = await self.runner.capture_snapshot(f"{cam_id}-HD")
            if hd_snap is not None:
                self._cam_snap_fail_streak[cam_id] = 0
                return hd_snap
        snap = await self.runner.capture_snapshot(cam_id)
        if snap is not None:
            self._cam_snap_fail_streak[cam_id] = 0
        else:
            self._cam_snap_fail_streak[cam_id] = self._cam_snap_fail_streak.get(cam_id, 0) + 1
        return snap

    def _resolve_cam_status(self, cam_id: str) -> str:
        if not self._cam_tcp_ok.get(cam_id, True):
            return "offline"
        if self._cam_snap_fail_streak.get(cam_id, 0) >= 3:
            return "degraded"
        return "online"

    async def camera_probe_loop(self) -> None:
        """每 15 秒轻量探测各摄像头 RTSP 554 端口连通性，精准区分摄像头故障与工控机故障。"""
        async def _probe_one(cam_id: str, ip: str) -> None:
            ok = False
            try:
                _, writer = await asyncio.wait_for(asyncio.open_connection(ip, 554), timeout=2.5)
                writer.close()
                await writer.wait_closed()
                ok = True
            except Exception:
                ok = False
            prev = self._cam_tcp_ok.get(cam_id, True)
            self._cam_tcp_ok[cam_id] = ok
            if prev and not ok:
                logger.warning("Camera RTSP port 554 unreachable: cam=%s ip=%s", cam_id, ip)
            elif not prev and ok:
                logger.info("Camera RTSP port 554 recovered: cam=%s ip=%s", cam_id, ip)

        while True:
            tasks = [
                _probe_one(cam_id, self.cfg.cam_ip_map[cam_id])
                for cam_id in self.cfg.active_cameras
                if cam_id in self.cfg.cam_ip_map
            ]
            if tasks:
                await asyncio.gather(*tasks, return_exceptions=True)
            await asyncio.sleep(15.0)

    async def _run_single_command(self, client: httpx.AsyncClient, cmd: dict) -> None:
        cmd_id = cmd["cmd_id"]
        cam_id = cmd["cam_id"]
        action = cmd["action"]
        payload = cmd.get("payload") or {}
        logger.info("Executing command %s: %s on %s", cmd_id, action, cam_id)

        ok = True
        try:
            if action == "wake_live":
                live_stream = f"{cam_id}-HD" if self.cfg.live_use_hd else cam_id
                await self.runner.start_live_hls(
                    cam_id,
                    stream_name=live_stream,
                    segment_sec=int(payload.get("segment_sec", 4)),
                    hw_accel=self.cfg.live_hw_accel,
                    width=self.cfg.live_width,
                    height=self.cfg.live_height,
                    fps=self.cfg.live_fps,
                    bitrate_kbps=self.cfg.live_bitrate_kbps,
                )
            elif action == "sleep_live":
                await self.runner.stop_live_hls(cam_id)
            elif action == "capture_now":
                if cam_id in self._capture_inflight:
                    ok = True
                else:
                    self._capture_inflight.add(cam_id)
                    try:
                        # 网页 5s 实时刷屏按 live_use_hd 策略走；与 1 分钟保底归档 snapshots/ 前缀隔离，便于 R2 短期过期
                        snap = await self._capture_prefer_hd(cam_id, prefer_hd=self.cfg.live_use_hd)
                        if snap:
                            f, ts = snap
                            date_path = ts[:10].replace("-", "/")
                            r2_key = f"live-snapshots/{self.cfg.site_id}/{cam_id}/{date_path}/{ts.replace(':', '-')}.jpg"
                            ok = await self._upload_and_ingest(client, f, r2_key, "snapshot", cam_id, ts)
                        else:
                            ok = False
                    finally:
                        self._capture_inflight.discard(cam_id)
            elif action == "extract_face":
                ok = await self._handle_extract_face(client, payload)
        except Exception as exc:
            logger.warning("Command %s (%s) failed: %s", cmd_id, action, exc)
            ok = False
        finally:
            self._inflight_cmds.discard(cmd_id)

        try:
            ack_body = json.dumps({"status": "completed" if ok else "failed"}).encode("utf-8")
            await self._signed_request(client, "POST", f"/api/internal/agent/commands/{cmd_id}/ack", ack_body)
        except Exception as exc:
            logger.warning("Ack command %s failed: %s", cmd_id, exc)

    async def _handle_commands(self, client: httpx.AsyncClient, commands: list[dict]) -> None:
        # 【经验教训备注】不能在心跳循环中串行 await capture_now，否则 6 路并发刷新会阻塞心跳 30s+，
        # 导致 wake_live 推流指令被堵死超时；所有指令异步并发派发且同路 capture_now 去重。
        for cmd in commands:
            cmd_id = cmd["cmd_id"]
            if cmd_id in self._inflight_cmds:
                continue
            self._inflight_cmds.add(cmd_id)
            asyncio.create_task(self._run_single_command(client, cmd))

    async def _handle_extract_face(self, client: httpx.AsyncClient, payload: dict) -> bool:
        sample_id = str(payload.get("sample_id") or "")
        person_id = str(payload.get("person_id") or "")
        r2_key = str(payload.get("r2_key") or "")
        if not sample_id or not person_id or not r2_key or not self.face_rec:
            return False

        dl_path = f"/api/internal/agent/download/{quote(r2_key, safe='/')}"
        dl_res = await self._signed_request(client, "GET", dl_path, b"")
        if dl_res.status_code != 200:
            err_body = json.dumps(
                {
                    "sample_id": sample_id,
                    "person_id": person_id,
                    "status": "failed",
                    "error_message": f"下载样本失败 ({dl_res.status_code})",
                }
            ).encode("utf-8")
            await self._signed_request(client, "POST", "/api/internal/agent/faces/sample-result", err_body)
            return False

        feat = await asyncio.to_thread(self.face_rec.extract_largest_feature, dl_res.content)
        if feat is None:
            err_body = json.dumps(
                {
                    "sample_id": sample_id,
                    "person_id": person_id,
                    "status": "failed",
                    "error_message": "未检测到清晰人脸，请换一张正面清晰照",
                }
            ).encode("utf-8")
            await self._signed_request(client, "POST", "/api/internal/agent/faces/sample-result", err_body)
            return False

        person_name = str(payload.get("person_name") or "").strip()
        if person_name:
            ok_consist, avg_sim = self.face_rec.check_sample_consistency(person_name, feat)
            if not ok_consist:
                logger.warning("Rejected outlier face sample for %s (%s): avg_sim=%.3f < 0.25", person_name, sample_id, avg_sim)
                err_body = json.dumps(
                    {
                        "sample_id": sample_id,
                        "person_id": person_id,
                        "status": "failed",
                        "error_message": f"照片与已有底库差异过大(均分 {avg_sim:.2f})，可能戴帽/口罩遮挡或传错人",
                    }
                ).encode("utf-8")
                await self._signed_request(client, "POST", "/api/internal/agent/faces/sample-result", err_body)
                return False

        ok_body = json.dumps(
            {
                "sample_id": sample_id,
                "person_id": person_id,
                "status": "ready",
                "embedding": feat.flatten().tolist(),
            }
        ).encode("utf-8")
        res = await self._signed_request(client, "POST", "/api/internal/agent/faces/sample-result", ok_body)
        if res.status_code == 200:
            self._faces_version = ""  # 强制下次心跳刷新本地底库
            return True
        return False

    async def _trigger_local_gate_webhook(
        self,
        client: httpx.AsyncClient,
        cam_id: str,
        person_name: str,
        similarity: float,
        detected_at: str,
        reason: str = "arrival",
    ) -> None:
        """正门外门禁本地/内网预留触发接口（低延迟开闸，不阻塞巡检主循环；未接硬件时输出模拟开锁日志）。"""
        url = self.cfg.gate_access_webhook_url
        if not url:
            logger.info(
                "[GATE-SIM] cam=%s action=OPEN_DOOR person=%s sim=%.4f reason=%s",
                cam_id,
                person_name,
                similarity,
                reason,
            )
            return
        try:
            payload = {
                "cam_id": cam_id,
                "person_name": person_name,
                "similarity": round(similarity, 4),
                "action": "open_door",
                "reason": reason,
                "detected_at": detected_at,
            }
            resp = await client.post(url, json=payload, timeout=1.5)
            logger.info(
                "Gate webhook called: cam=%s person=%s reason=%s status=%s",
                cam_id,
                person_name,
                reason,
                resp.status_code,
            )
        except Exception as exc:
            logger.warning("Gate webhook failed (cam=%s person=%s): %s", cam_id, person_name, exc)

    async def _record_face_sightings_and_gate(
        self,
        client: httpx.AsyncClient,
        cam_id: str,
        detected_at: str,
        matches: list,
        r2_key: str | None = None,
        event_kind: str = "sighting",
        reason: str = "arrival",
    ) -> None:
        """上报全摄像头人脸识别轨迹/考勤流水，并在门禁机位触发门禁预留接口。"""
        if not matches:
            return
        is_gate_cam = cam_id in self.cfg.gate_access_cameras
        effective_kind = "gate_access" if is_gate_cam else event_kind
        now_mono = time.monotonic()

        # 同一帧内同一员工保留相似度最高的一条
        best_by_key: dict[str, object] = {}
        for m in matches:
            key = m.name if m.name else "__unknown__"
            prev = best_by_key.get(key)
            if prev is None or m.similarity > prev.similarity:
                best_by_key[key] = m

        # 同行/陪同去噪：同一帧既有已知员工又有陌生人时，视为熟人带访客，不触发陌生人拦截
        has_known_in_frame = any(k != "__unknown__" for k in best_by_key)
        if has_known_in_frame and "__unknown__" in best_by_key:
            best_by_key.pop("__unknown__", None)

        items: list[dict[str, object]] = []
        for key, m in best_by_key.items():
            is_known = bool(m.name)
            if is_gate_cam:
                # 边缘侧本地开锁门槛与云端门禁放行卡片（>= 0.55）保持一致，防止低置信度误开锁
                if is_known and float(m.similarity) >= 0.55:
                    prev_unlock = self._last_gate_unlock_mono.get((cam_id, key), 0.0)
                    if prev_unlock == 0.0 or (now_mono - prev_unlock) >= self.cfg.gate_unlock_cooldown_sec:
                        self._last_gate_unlock_mono[(cam_id, key)] = now_mono
                        asyncio.create_task(
                            self._trigger_local_gate_webhook(client, cam_id, m.name, m.similarity, detected_at, reason=reason)
                        )
                prev_t = self._last_gate_mono.get((cam_id, key), 0.0)
                if prev_t > 0 and (now_mono - prev_t) < self.cfg.gate_access_cooldown_sec:
                    continue
                self._last_gate_mono[(cam_id, key)] = now_mono
            else:
                prev_t = self._last_sighting_mono.get((cam_id, key), 0.0)
                if prev_t > 0 and (now_mono - prev_t) < self.cfg.face_sighting_cooldown_sec:
                    continue
                self._last_sighting_mono[(cam_id, key)] = now_mono

            items.append(
                {
                    "cam_id": cam_id,
                    "person_name": m.name,
                    "similarity": round(float(m.similarity), 4),
                    "is_known": is_known,
                    "event_kind": effective_kind,
                    "gate_action": ("grant" if is_known else "deny") if is_gate_cam else "none",
                    "r2_key": r2_key,
                    "detected_at": detected_at,
                }
            )

        if not items:
            return
        try:
            body = json.dumps({"items": items}).encode("utf-8")
            res = await self._signed_request(client, "POST", "/api/internal/agent/face-sightings", body)
            if res.status_code != 200:
                logger.warning("Face sightings report failed (%s): %s", res.status_code, res.text)
            else:
                known_names = [str(it["person_name"]) for it in items if it.get("person_name")]
                if known_names:
                    logger.info("Face sightings recorded: cam=%s kind=%s names=%s", cam_id, effective_kind, known_names)
        except Exception as exc:
            logger.warning("Face sightings report error (%s): %s", cam_id, exc)

    def _maybe_flash_staff_confirm(self, cam_id: str, matches: list, is_night: bool) -> None:
        """员工人脸识别成功时触发轻快双闪反馈（陌生人绝不触发，带分场景防打扰冷却）。"""
        if not (self.cfg.staff_flash_enabled and self.cfg.hik_pass and cam_id in self.cfg.cam_ip_map):
            return
        known_names = [m.name for m in matches if m.name]
        if not known_names:
            return
        is_gate = cam_id in self.cfg.gate_access_cameras
        cooldown = (
            self.cfg.gate_staff_flash_cooldown_sec
            if is_gate
            else self.cfg.indoor_staff_flash_cooldown_sec
        )
        now_mono = time.monotonic()
        should_flash = False
        for name in set(known_names):
            prev = self._last_staff_flash_mono.get((cam_id, name), 0.0)
            if prev == 0.0 or (now_mono - prev) >= cooldown:
                should_flash = True
                self._last_staff_flash_mono[(cam_id, name)] = now_mono
        if should_flash:
            asyncio.create_task(
                flash_staff_confirm_light(
                    cam_id=cam_id,
                    cam_ip=self.cfg.cam_ip_map[cam_id],
                    user=self.cfg.hik_user,
                    password=self.cfg.hik_pass,
                    is_night=is_night,
                )
            )

    async def _handle_night_stranger_lighting(
        self,
        client: httpx.AsyncClient,
        cam_id: str,
        now_mono: float,
        frame_bytes: bytes | None,
        frame_ts: str,
        has_known_staff: bool,
    ) -> None:
        """夜间控灯与滞留升级告警：熟人撤销陌生人照明；陌生人开灯并按 30s 续期/3 分钟滞留提醒。"""
        if not (self.cfg.night_stranger_flash_enabled and self.cfg.hik_pass and cam_id in self.cfg.cam_ip_map):
            return
        cam_ip = self.cfg.cam_ip_map[cam_id]

        # 夜间有人即亮灯：保持照明不断档，不再因认出熟人而中途熄灯，统一由 30s 离场超时关闭
        if has_known_staff:
            self.night_light_ctrl.on_stranger_seen(cam_id, now_mono)
            return

        should_on, should_loiter = self.night_light_ctrl.on_stranger_seen(cam_id, now_mono)
        if should_on:
            asyncio.create_task(
                set_stranger_floodlight(
                    cam_id=cam_id,
                    cam_ip=cam_ip,
                    user=self.cfg.hik_user,
                    password=self.cfg.hik_pass,
                    enable=True,
                    is_night=True,
                )
            )

        if should_loiter and frame_bytes:
            event_id = f"EVT-LOITER-{int(time.time())}-{cam_id}"
            date_path = frame_ts[:10].replace("-", "/")
            f_key = f"events/{self.cfg.site_id}/{cam_id}/{date_path}/{event_id}.jpg"
            up_path = f"/api/internal/agent/upload/{quote(f_key, safe='/')}"
            up_res = await self._signed_request(client, "PUT", up_path, frame_bytes, content_type="image/jpeg")
            if up_res.status_code == 200:
                alert_body = json.dumps(
                    {
                        "event_id": event_id,
                        "cam_id": cam_id,
                        "r2_key": f_key,
                        "detected_at": frame_ts,
                        "person_count": 1,
                        "max_confidence": 0.9,
                        "schedule_note": "陌生人持续滞留超过 3 分钟（升级提醒）",
                        "frames": [{"label": "持续滞留现场", "r2_key": f_key, "captured_at": frame_ts}],
                        "recognized_names": [],
                        "face_similarity": None,
                    }
                ).encode("utf-8")
                await self._signed_request(client, "POST", "/api/internal/agent/person-alert", alert_body)
                logger.warning("Night stranger loitering alert sent: cam=%s", cam_id)

    async def heartbeat_loop(self, client: httpx.AsyncClient) -> None:
        while True:
            any_live = any(self.runner.is_live_active(c) for c in self.cfg.active_cameras)
            try:
                used_mb = round(get_dir_used_bytes(self.cfg.hls_ram_dir) / (1024 * 1024), 2)
                body = json.dumps(
                    {
                        "agent_version": "1.0.0",
                        "sent_at": utc_now_iso(),
                        "ram_disk": {
                            "mount": str(self.cfg.hls_ram_dir),
                            "used_mb": used_mb,
                            "limit_mb": self.cfg.ram_limit_mb,
                        },
                        "cameras": [
                            {
                                "cam_id": c,
                                "status": self._resolve_cam_status(c),
                                "active_live": self.runner.is_live_active(c),
                            }
                            for c in self.cfg.active_cameras
                        ],
                    }
                ).encode("utf-8")
                res = await self._signed_request(client, "POST", "/api/internal/agent/heartbeat", body)
                if res.status_code == 200:
                    data = res.json()
                    self.desired_modes.update(data.get("desired_modes", {}))
                    await self._sync_faces_if_needed(client, data.get("faces_version"))
                    await self._handle_commands(client, data.get("commands", []))
            except Exception as exc:
                logger.warning("Heartbeat error: %s", exc)

            await asyncio.sleep(self.cfg.heartbeat_active_sec if any_live else self.cfg.heartbeat_idle_sec)

    async def snapshot_loop(self, client: httpx.AsyncClient) -> None:
        """定时抓拍循环：在 tmpfs 内存盘完成抓拍与 >=8KB 质检，再原子落入 SSD 持久队列，抗断网且抗断电重启。"""
        while True:
            for cam_id in self.cfg.active_cameras:
                if self.desired_modes.get(cam_id, "snapshot") == "disabled":
                    continue
                try:
                    # 定时保底快照：方案 A 下优先取 -HD 主码流 (2560x1440) 归档与历史回看
                    snap = await self._capture_prefer_hd(cam_id, prefer_hd=self.cfg.snapshot_use_hd)
                    if snap:
                        ram_file, _ = snap
                        dest = self.cfg.snapshot_spool_dir / cam_id / ram_file.name
                        atomic_spool_file(ram_file, dest)
                except Exception as exc:
                    logger.warning("Snapshot capture error (%s): %s", cam_id, exc)

            removed_ram = enforce_ram_watermark(
                self.cfg.hls_ram_dir, self.cfg.ram_limit_mb, self.cfg.ram_high_water_ratio
            )
            removed_spool = enforce_dir_quota(
                self.cfg.snapshot_spool_dir, self.cfg.snapshot_spool_limit_mb * 1024 * 1024
            )
            if removed_ram or removed_spool:
                logger.warning("Quota guard evicted ram=%d spool=%d oldest files", removed_ram, removed_spool)
            await asyncio.sleep(self.cfg.snapshot_interval_sec)

    async def snapshot_upload_loop(self, client: httpx.AsyncClient) -> None:
        """断网自愈补传循环：按拍摄时间从旧到新扫描 SSD 持久队列，联网后匀速平滑补传至 R2/D1。"""
        backoff_sec = 5.0
        snap_root = self.cfg.snapshot_spool_dir
        while True:
            uploaded_any = False
            failed = False
            if snap_root.exists():
                pending_files = sorted(snap_root.rglob("*.jpg"), key=lambda p: p.name)
                for jpg_file in pending_files:
                    cam_id = jpg_file.parent.name
                    ts_iso = filename_to_iso_utc(jpg_file.stem)
                    date_path = ts_iso[:10].replace("-", "/")
                    r2_key = f"snapshots/{self.cfg.site_id}/{cam_id}/{date_path}/{jpg_file.name}"
                    try:
                        ok = await self._upload_and_ingest(client, jpg_file, r2_key, "snapshot", cam_id, ts_iso)
                        if not ok:
                            failed = True
                            break
                        uploaded_any = True
                        backoff_sec = 5.0
                        # 补传限速 0.2s/张，防止断网数天后恢复时瞬间打满 4G 上行带宽
                        await asyncio.sleep(0.2)
                    except Exception as exc:
                        logger.warning("Snapshot upload error (%s): %s", jpg_file.name, exc)
                        failed = True
                        break

            if failed:
                await asyncio.sleep(backoff_sec)
                backoff_sec = min(backoff_sec * 2, 60.0)
            else:
                await asyncio.sleep(2.0 if uploaded_any else 5.0)

    @staticmethod
    def _ts_stem_to_iso_utc(stem: str) -> str:
        try:
            dt = datetime.strptime(stem, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
            return dt.strftime("%Y-%m-%dT%H:%M:%S.000Z")
        except ValueError:
            return utc_now_iso()

    async def _upload_single_hls_segment(self, client: httpx.AsyncClient, ts_file: Path) -> None:
        cam_id = ts_file.parent.name
        ts_iso = self._ts_stem_to_iso_utc(ts_file.stem)
        date_path = ts_iso[:10].replace("-", "/")
        r2_key = f"hls/{self.cfg.site_id}/{cam_id}/{date_path}/{ts_file.name}"
        try:
            if await self._upload_and_ingest(client, ts_file, r2_key, "hls_segment", cam_id, ts_iso, 4.0):
                self._uploaded_hls.add(ts_file)
        except Exception as exc:
            logger.warning("HLS upload error (%s): %s", ts_file.name, exc)
        finally:
            self._hls_inflight.discard(ts_file)

    async def hls_upload_loop(self, client: httpx.AsyncClient) -> None:
        """高频扫描内存盘中已写完的 .ts 分片并并发异步上传至 R2，避免串行排队导致播放器断流。"""
        while True:
            hls_root = self.cfg.hls_ram_dir / "hls"
            if hls_root.exists():
                for ts_file in sorted(hls_root.rglob("*.ts")):
                    if ts_file in self._uploaded_hls or ts_file in self._hls_inflight:
                        continue
                    self._hls_inflight.add(ts_file)
                    asyncio.create_task(self._upload_single_hls_segment(client, ts_file))
            await asyncio.sleep(0.8)

    async def night_person_guard_loop(self, client: httpx.AsyncClient) -> None:
        """日落后至日出前本地 AI 轻量人形巡检：仅在夜间布防，检测到人后画红框传 R2 并触发云端实时报警。"""
        if not self.cfg.night_ai_enabled:
            logger.info("Night AI person guard is disabled by config.")
            return
        detector = self.person_detector
        if detector is None:
            logger.warning("Night AI model not found at %s; guard loop disabled.", self.cfg.night_ai_model_path)
            return
        face_rec = self.face_rec

        logger.info(
            "Night AI person guard initialized (lat=%.3f, lon=%.3f, model=%s)",
            self.cfg.site_lat,
            self.cfg.site_lon,
            self.cfg.night_ai_model_path,
        )

        hit_streaks: dict[str, int] = {}
        last_alert_mono: dict[str, float] = {}
        last_day_person_upload_mono: dict[str, float] = {}
        last_guard_state: bool | None = None
        motion_gate = MotionGateFilter()

        while True:
            is_night, schedule_note = is_night_guard_window(
                datetime.now(timezone.utc),
                lat=self.cfg.site_lat,
                lon=self.cfg.site_lon,
                margin_minutes=self.cfg.night_sun_margin_min,
            )
            if is_night != last_guard_state:
                logger.info("Night AI guard state changed: %s (%s)", "ARMED" if is_night else "DISARMED", schedule_note)
                last_guard_state = is_night
                if not is_night:
                    hit_streaks.clear()
                    motion_gate.reset()
                    for lit_cam in self.night_light_ctrl.reset_all():
                        if self.cfg.hik_pass and lit_cam in self.cfg.cam_ip_map:
                            asyncio.create_task(
                                set_stranger_floodlight(
                                    cam_id=lit_cam,
                                    cam_ip=self.cfg.cam_ip_map[lit_cam],
                                    user=self.cfg.hik_user,
                                    password=self.cfg.hik_pass,
                                    enable=False,
                                    is_night=False,
                                )
                            )
                else:
                    # 刚入夜时统一切为纯红外待机，杜绝长明灯
                    if self.cfg.hik_pass:
                        for c_id in self.cfg.active_cameras:
                            if c_id in self.cfg.cam_ip_map:
                                asyncio.create_task(
                                    set_stranger_floodlight(
                                        cam_id=c_id,
                                        cam_ip=self.cfg.cam_ip_map[c_id],
                                        user=self.cfg.hik_user,
                                        password=self.cfg.hik_pass,
                                        enable=False,
                                        is_night=True,
                                    )
                                )

            if not is_night:
                # 白天作业打标模式：门禁机位由 gate_guard_loop 高频接管，其余机位按 day_ai_interval_sec 轮询
                for cam_id in self.cfg.active_cameras:
                    if cam_id in self.cfg.gate_access_cameras:
                        continue
                    if self.desired_modes.get(cam_id, "snapshot") == "disabled":
                        continue
                    ram_file: Path | None = None
                    try:
                        # 白天工人作业打标：优先取 -HD 主码流 (2560x1440)，既保证飞书简报极清晰，又大幅提升远景工人检出率
                        snap = await self._capture_prefer_hd(cam_id, prefer_hd=self.cfg.snapshot_use_hd)
                        if not snap:
                            continue
                        ram_file, ts_iso = snap
                        raw_bytes = ram_file.read_bytes()
                        raw_boxes = await asyncio.to_thread(detector.detect_bytes, raw_bytes)
                        day_boxes = [b for b in raw_boxes if b.confidence >= self.cfg.day_ai_conf_threshold]
                        now_mono = time.monotonic()
                        prev_day_up = last_day_person_upload_mono.get(cam_id, 0.0)
                        uploaded_r2_key: str | None = None
                        if day_boxes and (prev_day_up == 0.0 or (now_mono - prev_day_up) >= self.cfg.day_person_upload_cooldown_sec):
                            date_path = ts_iso[:10].replace("-", "/")
                            r2_key = f"snapshots/{self.cfg.site_id}/{cam_id}/{date_path}/{ram_file.name}"
                            ok = await self._upload_and_ingest(
                                client,
                                ram_file,
                                r2_key,
                                "snapshot",
                                cam_id,
                                ts_iso,
                                person_count=len(day_boxes),
                            )
                            if ok:
                                uploaded_r2_key = r2_key
                                last_day_person_upload_mono[cam_id] = now_mono
                                logger.info("Day work snapshot tagged: cam=%s person_count=%d", cam_id, len(day_boxes))
                        if day_boxes and face_rec is not None:
                            day_matches = await asyncio.to_thread(face_rec.identify_bytes, raw_bytes, day_boxes)
                            if self.person_reid is not None:
                                # 门禁/后门通道仅绑定衣着，绝不用 ReID 补全以防错打下班卡；仅厂内作业机位启用 ReID 轨迹延续
                                allow_reid_fallback = cam_id not in ("B3-CAM-GATE-IN-01", "B3-CAM-GATE-OUT-01", "B3-CAM-BACK-IN-01")
                                day_matches = await asyncio.to_thread(
                                    self._run_reid_bind_and_fallback_sync,
                                    raw_bytes,
                                    ts_iso,
                                    day_boxes,
                                    day_matches,
                                    allow_fallback=allow_reid_fallback,
                                )
                            if day_matches:
                                self._maybe_flash_staff_confirm(cam_id, day_matches, is_night=False)
                                await self._record_face_sightings_and_gate(
                                    client,
                                    cam_id,
                                    ts_iso,
                                    day_matches,
                                    r2_key=uploaded_r2_key,
                                    event_kind="sighting",
                                )
                    except Exception as exc:
                        logger.warning("Day AI work scan error (%s): %s", cam_id, exc)
                    finally:
                        if ram_file is not None:
                            ram_file.unlink(missing_ok=True)
                await asyncio.sleep(self.cfg.day_ai_interval_sec)
                continue

            for cam_id in self.cfg.active_cameras:
                if cam_id in self.cfg.gate_access_cameras:
                    continue
                if self.desired_modes.get(cam_id, "snapshot") == "disabled":
                    continue
                try:
                    # 定时保底快照：方案 A 下优先取 -HD 主码流 (2560x1440) 归档与历史回看
                    snap = await self._capture_prefer_hd(cam_id, prefer_hd=self.cfg.snapshot_use_hd)
                    if not snap:
                        continue
                    ram_file, ts_iso = snap
                    raw_bytes = ram_file.read_bytes()
                    ram_file.unlink(missing_ok=True)

                    raw_boxes = await asyncio.to_thread(detector.detect_bytes, raw_bytes)
                    # 夜间“只要有人就开灯”：先基于 raw_boxes 触发/续期照明，再做移动过滤与告警，
                    # 确保人员静止干活或处于告警冷却期时也能持续照明与补光。
                    if raw_boxes and self.cfg.hik_pass and cam_id in self.cfg.cam_ip_map:
                        should_on, _ = self.night_light_ctrl.on_stranger_seen(cam_id, time.monotonic())
                        if should_on:
                            lit_ok = await set_stranger_floodlight(
                                cam_id=cam_id,
                                cam_ip=self.cfg.cam_ip_map[cam_id],
                                user=self.cfg.hik_user,
                                password=self.cfg.hik_pass,
                                enable=True,
                                is_night=True,
                            )
                            if lit_ok:
                                # 等待 0.8s 让白光亮起与曝光稳定，之后重抓一帧用于清晰告警与人脸识别
                                await asyncio.sleep(0.8)
                                lit_snap = await self._capture_prefer_hd(cam_id, prefer_hd=self.cfg.snapshot_use_hd)
                                if lit_snap:
                                    lit_file, lit_ts = lit_snap
                                    raw_bytes = lit_file.read_bytes()
                                    ts_iso = lit_ts
                                    lit_file.unlink(missing_ok=True)
                                    raw_boxes = await asyncio.to_thread(detector.detect_bytes, raw_bytes)

                    boxes = motion_gate.filter_moving_boxes(cam_id, raw_bytes, raw_boxes)
                    if not boxes:
                        hit_streaks[cam_id] = 0
                        continue

                    hit_streaks[cam_id] = hit_streaks.get(cam_id, 0) + 1
                    max_conf = max(b.confidence for b in boxes)
                    confirmed = (
                        hit_streaks[cam_id] >= self.cfg.night_ai_confirm_frames
                        or max_conf >= 0.72
                    )
                    if not confirmed:
                        continue

                    now_mono = time.monotonic()
                    prev_alert = last_alert_mono.get(cam_id, 0.0)
                    if prev_alert > 0 and (now_mono - prev_alert) < self.cfg.night_ai_cooldown_sec:
                        continue

                    # 触发告警后约 2 秒补抓 1 张去向画面（抓帧自身耗时约 1~1.5s，先等 0.8s 使两张图间隔稳定在 ~2 秒）
                    burst: list[tuple[bytes, str, list]] = [(raw_bytes, ts_iso, boxes)]
                    await asyncio.sleep(0.8)
                    next_snap = await self._capture_prefer_hd(cam_id, prefer_hd=self.cfg.snapshot_use_hd)
                    if next_snap:
                        next_file, next_ts = next_snap
                        next_bytes = next_file.read_bytes()
                        next_file.unlink(missing_ok=True)
                        next_boxes = await asyncio.to_thread(detector.detect_bytes, next_bytes)
                        burst.append((next_bytes, next_ts, next_boxes))

                    def _frame_score(frame_boxes: list) -> float:
                        return sum((b.x2 - b.x1) * (b.y2 - b.y1) * b.confidence for b in frame_boxes)

                    best_idx = max(range(len(burst)), key=lambda idx: _frame_score(burst[idx][2]))
                    last_idx = len(burst) - 1
                    chosen_indices: list[tuple[int, str]] = [
                        (0, "① 初现/最佳全身" if best_idx == 0 else "① 初现画面"),
                    ]
                    if best_idx not in (0, last_idx):
                        chosen_indices.append((best_idx, "② 最佳全身特写"))
                    if last_idx != 0:
                        last_label = "③ 去向画面" if len(chosen_indices) == 2 else "② 最佳/去向画面" if best_idx == last_idx else "② 去向画面"
                        chosen_indices.append((last_idx, last_label))

                    event_id = f"EVT-PERSON-{int(time.time())}-{cam_id}"
                    date_path = ts_iso[:10].replace("-", "/")
                    uploaded_frames: list[dict[str, str]] = []
                    primary_r2_key = ""

                    for seq, (idx, label) in enumerate(chosen_indices, start=1):
                        f_bytes, f_ts, f_boxes = burst[idx]
                        out_bytes = (
                            await asyncio.to_thread(draw_person_boxes, f_bytes, f_boxes)
                            if f_boxes
                            else f_bytes
                        )
                        f_key = f"events/{self.cfg.site_id}/{cam_id}/{date_path}/{event_id}-{seq}.jpg"
                        up_path = f"/api/internal/agent/upload/{quote(f_key, safe='/')}"
                        up_res = await self._signed_request(client, "PUT", up_path, out_bytes, content_type="image/jpeg")
                        if up_res.status_code == 200:
                            uploaded_frames.append({"label": label, "r2_key": f_key, "captured_at": f_ts})
                            if idx == best_idx or not primary_r2_key:
                                primary_r2_key = f_key

                    if not uploaded_frames or not primary_r2_key:
                        logger.warning("Night AI alert R2 upload failed for all frames (%s)", cam_id)
                        continue

                    best_boxes = burst[best_idx][2] or boxes
                    best_max_conf = max((b.confidence for b in best_boxes), default=max_conf)

                    recognized_names: list[str] = []
                    best_face_sim = 0.0
                    night_matches: list = []
                    if face_rec is not None:
                        try:
                            hd_snap = await self.runner.capture_snapshot(f"{cam_id}-HD")
                            hd_bytes: bytes | None = None
                            if hd_snap:
                                hd_file, _ = hd_snap
                                hd_bytes = hd_file.read_bytes()
                                hd_file.unlink(missing_ok=True)
                            probe_list: list[tuple[bytes, list | None]] = []
                            if hd_bytes:
                                hd_boxes = await asyncio.to_thread(detector.detect_bytes, hd_bytes)
                                probe_list.append((hd_bytes, hd_boxes or None))
                            for idx, _ in chosen_indices:
                                probe_list.append((burst[idx][0], burst[idx][2] or None))
                            for probe_bytes, probe_boxes in probe_list:
                                matches = await asyncio.to_thread(face_rec.identify_bytes, probe_bytes, probe_boxes)
                                if matches:
                                    night_matches.extend(matches)
                                for m in matches:
                                    if m.name and m.name not in recognized_names:
                                        recognized_names.append(m.name)
                                    if m.name and m.similarity > best_face_sim:
                                        best_face_sim = m.similarity
                                if recognized_names:
                                    break

                            if night_matches:
                                await self._record_face_sightings_and_gate(
                                    client,
                                    cam_id,
                                    burst[best_idx][1],
                                    night_matches,
                                    r2_key=primary_r2_key,
                                    event_kind="night_alert",
                                )
                        except Exception as exc:
                            logger.warning("Face recognition error (%s): %s", cam_id, exc)

                    alert_body = json.dumps(
                        {
                            "event_id": event_id,
                            "cam_id": cam_id,
                            "r2_key": primary_r2_key,
                            "detected_at": burst[best_idx][1],
                            "person_count": len(best_boxes),
                            "max_confidence": round(best_max_conf, 4),
                            "schedule_note": schedule_note,
                            "frames": uploaded_frames,
                            "recognized_names": recognized_names,
                            "face_similarity": round(best_face_sim, 4) if best_face_sim > 0 else None,
                        }
                    ).encode("utf-8")
                    alert_res = await self._signed_request(client, "POST", "/api/internal/agent/person-alert", alert_body)
                    if alert_res.status_code == 200:
                        last_alert_mono[cam_id] = now_mono
                        hit_streaks[cam_id] = 0
                        logger.warning(
                            "Night AI person alert sent: cam=%s frames=%d count=%d max_conf=%.2f",
                            cam_id,
                            len(uploaded_frames),
                            len(best_boxes),
                            best_max_conf,
                        )
                        await self._handle_night_stranger_lighting(
                            client,
                            cam_id,
                            now_mono,
                            burst[best_idx][0],
                            burst[best_idx][1],
                            has_known_staff=bool(recognized_names),
                        )
                    else:
                        logger.warning("Night AI person-alert API failed (%s): %s", alert_res.status_code, alert_res.text)
                except Exception as exc:
                    logger.warning("Night AI guard error (%s): %s", cam_id, exc)

            await asyncio.sleep(self.cfg.night_ai_interval_sec)

    async def gate_guard_loop(self, client: httpx.AsyncClient) -> None:
        """
        正门外门禁高频盯防协程：通过 RtspFrameBuffer 常驻内存抽帧，每 ~0.4s 检测一次，
        发现人员后连续取 3 帧优选最清晰人脸并立即上报，解决 0.5s 短暂停留漏抓问题。
        """
        detector = self.person_detector
        face_rec = self.face_rec
        gate_cams = [c for c in self.cfg.gate_access_cameras if c in self.cfg.active_cameras]
        if not gate_cams or detector is None or face_rec is None:
            return

        buffers: dict[str, RtspFrameBuffer] = {}
        for cam_id in gate_cams:
            buf = RtspFrameBuffer(self.cfg.mediamtx_rtsp_base, cam_id, prefer_hd=self.cfg.snapshot_use_hd)
            buf.start()
            buffers[cam_id] = buf

        motion_gate = MotionGateFilter()
        last_person_seen_mono: dict[str, float] = {}
        dwelling_since_mono: dict[str, float] = {}
        absence_reset_sec = 8.0
        logger.info("Gate high-freq guard started for %s (poll=%.2fs)", gate_cams, self.cfg.gate_poll_interval_sec)

        while True:
            is_night, _ = is_night_guard_window(
                datetime.now(timezone.utc),
                lat=self.cfg.site_lat,
                lon=self.cfg.site_lon,
                margin_minutes=self.cfg.night_sun_margin_min,
            )
            now_tick = time.monotonic()
            for timeout_cam, reason in self.night_light_ctrl.tick_timeouts(now_tick):
                if reason == "max_duration_rest":
                    motion_gate.reset(timeout_cam)
                if self.cfg.hik_pass and timeout_cam in self.cfg.cam_ip_map:
                    asyncio.create_task(
                        set_stranger_floodlight(
                            cam_id=timeout_cam,
                            cam_ip=self.cfg.cam_ip_map[timeout_cam],
                            user=self.cfg.hik_user,
                            password=self.cfg.hik_pass,
                            enable=False,
                            is_night=is_night,
                        )
                    )

            for cam_id, buf in buffers.items():
                if self.desired_modes.get(cam_id, "snapshot") == "disabled":
                    continue
                snap = buf.get_latest()
                if snap is None:
                    continue
                frame_bytes, frame_ts = snap
                try:
                    now_mono = time.monotonic()
                    raw_boxes = await asyncio.to_thread(detector.detect_bytes, frame_bytes)
                    conf_thres = self.cfg.night_ai_conf_threshold if is_night else self.cfg.day_ai_conf_threshold
                    boxes = [b for b in raw_boxes if b.confidence >= conf_thres]
                    is_stranger_lit = is_night and self.night_light_ctrl.is_lit(cam_id)
                    if is_night:
                        moving_boxes = motion_gate.filter_moving_boxes(cam_id, frame_bytes, boxes)
                        # 陌生人照明期间，若人员坐在门口一动不动，只要高置信度 (>=0.65) 确认人在即保留，避免运动过滤误关灯
                        if not moving_boxes and is_stranger_lit:
                            boxes = [b for b in boxes if b.confidence >= 0.65]
                        else:
                            boxes = moving_boxes
                    if not boxes:
                        prev_seen = last_person_seen_mono.get(cam_id, 0.0)
                        if prev_seen > 0 and (now_mono - prev_seen) >= absence_reset_sec:
                            dwelling_since_mono.pop(cam_id, None)
                        continue

                    # 连续驻留抑噪（如白天搬货时门长时间敞开）；夜间若陌生人照明中仍需持续续期并在转彩色后复检熟人
                    prev_seen = last_person_seen_mono.get(cam_id, 0.0)
                    last_person_seen_mono[cam_id] = now_mono
                    # 夜间门口只要检测到有人，立即开灯或续期 30s 照明，确保逆光下也能照亮正脸
                    if is_night and self.cfg.hik_pass and cam_id in self.cfg.cam_ip_map:
                        should_on, _ = self.night_light_ctrl.on_stranger_seen(cam_id, now_mono)
                        if should_on:
                            asyncio.create_task(
                                set_stranger_floodlight(
                                    cam_id=cam_id,
                                    cam_ip=self.cfg.cam_ip_map[cam_id],
                                    user=self.cfg.hik_user,
                                    password=self.cfg.hik_pass,
                                    enable=True,
                                    is_night=True,
                                )
                            )
                    is_re_entry = prev_seen > 0 and (now_mono - prev_seen) >= 2.0 and (now_mono - prev_seen) < absence_reset_sec
                    if cam_id not in dwelling_since_mono or (prev_seen > 0 and (now_mono - prev_seen) >= absence_reset_sec):
                        dwelling_since_mono[cam_id] = now_mono
                    dwelling_sec = now_mono - dwelling_since_mono[cam_id]
                    if dwelling_sec >= self.cfg.gate_dwelling_suppress_sec and not is_stranger_lit:
                        continue

                    # 检测到人后，连续取最多 3 帧（间隔 0.2s），择优挑选正脸清晰帧
                    candidates: list[tuple[bytes, str, list, list]] = []
                    first_matches = await asyncio.to_thread(face_rec.identify_bytes, frame_bytes, boxes)
                    candidates.append((frame_bytes, frame_ts, boxes, first_matches))

                    if not any(m.name for m in first_matches):
                        for _ in range(2):
                            await asyncio.sleep(0.20)
                            nxt = buf.get_latest()
                            if nxt is None or nxt[1] == candidates[-1][1]:
                                continue
                            nxt_bytes, nxt_ts = nxt
                            nxt_raw = await asyncio.to_thread(detector.detect_bytes, nxt_bytes)
                            nxt_boxes = [b for b in nxt_raw if b.confidence >= conf_thres]
                            if not nxt_boxes:
                                continue
                            nxt_matches = await asyncio.to_thread(face_rec.identify_bytes, nxt_bytes, nxt_boxes)
                            candidates.append((nxt_bytes, nxt_ts, nxt_boxes, nxt_matches))
                            if any(m.name for m in nxt_matches):
                                break

                    with_faces = [c for c in candidates if c[3]]
                    if not with_faces:
                        continue

                    def _score_candidate(item: tuple[bytes, str, list, list]) -> tuple[int, float, int]:
                        matches = item[3]
                        known_sims = [m.similarity for m in matches if m.name]
                        if known_sims:
                            return (1, max(known_sims), 0)
                        max_area = max((m.x2 - m.x1) * (m.y2 - m.y1) for m in matches)
                        return (0, max(m.similarity for m in matches), max_area)

                    best_bytes, best_ts, _best_boxes, best_matches = max(with_faces, key=_score_candidate)
                    if self.person_reid is not None and _best_boxes:
                        # 门禁机位仅在高置信人脸识别成功时绑定当天衣着，绝不用 ReID 反向开门
                        await asyncio.to_thread(
                            self._run_reid_bind_and_fallback_sync,
                            best_bytes,
                            best_ts,
                            _best_boxes,
                            best_matches,
                            allow_fallback=False,
                        )

                    # 夜间陌生人照明续期/滞留告警；若熟人出现则撤销陌生人照明并双闪
                    has_known = any(m.name for m in best_matches)
                    if is_night:
                        await self._handle_night_stranger_lighting(
                            client,
                            cam_id,
                            now_mono,
                            best_bytes,
                            best_ts,
                            has_known_staff=has_known,
                        )
                    # 夜间保持连续照明（人走 30s 自动关灯），仅白天保留熟人双闪确认
                    if not is_night:
                        self._maybe_flash_staff_confirm(cam_id, best_matches, is_night=False)
                    # 白天正门外路过行人较多，陌生人不上传 R2 也不弹出飞书卡片（夜间陌生人仍正常报警与亮灯）
                    if not is_night and not has_known:
                        continue

                    # 提前判断：是否需要发开锁脉冲（2.5s 冷却，支持 3~4 秒往返），或是否需要发飞书通知（30s 冷却）
                    now_mono = time.monotonic()
                    need_unlock = any(
                        m.name
                        and float(m.similarity) >= 0.55
                        and (now_mono - self._last_gate_unlock_mono.get((cam_id, m.name), 0.0))
                        >= self.cfg.gate_unlock_cooldown_sec
                        for m in best_matches
                    )
                    need_notify = any(
                        (now_mono - self._last_gate_mono.get((cam_id, m.name if m.name else "__unknown__"), 0.0))
                        >= self.cfg.gate_access_cooldown_sec
                        for m in best_matches
                    )
                    if not need_unlock and not need_notify:
                        continue

                    face_r2_key: str | None = None
                    if need_notify:
                        date_path = best_ts[:10].replace("-", "/")
                        cand_key = f"events/{self.cfg.site_id}/{cam_id}/{date_path}/GATE-{int(time.time())}-{cam_id}.jpg"
                        boxed = await asyncio.to_thread(draw_face_boxes, best_bytes, best_matches)
                        up_path = f"/api/internal/agent/upload/{quote(cand_key, safe='/')}"
                        up_res = await self._signed_request(client, "PUT", up_path, boxed, content_type="image/jpeg")
                        face_r2_key = cand_key if up_res.status_code == 200 else None

                    await self._record_face_sightings_and_gate(
                        client,
                        cam_id,
                        best_ts,
                        best_matches,
                        r2_key=face_r2_key,
                        event_kind="gate_access",
                        reason="re_entry" if is_re_entry else "arrival",
                    )
                except Exception as exc:
                    logger.warning("Gate guard error (%s): %s", cam_id, exc)

            await asyncio.sleep(self.cfg.gate_poll_interval_sec)

    async def serve(self) -> None:
        self.cfg.hls_ram_dir.mkdir(parents=True, exist_ok=True)
        self.cfg.snapshot_spool_dir.mkdir(parents=True, exist_ok=True)
        async with httpx.AsyncClient(timeout=20.0) as client:
            await asyncio.gather(
                self.heartbeat_loop(client),
                self.camera_probe_loop(),
                self.snapshot_loop(client),
                self.snapshot_upload_loop(client),
                self.hls_upload_loop(client),
                self.night_person_guard_loop(client),
                self.gate_guard_loop(client),
            )


def run() -> None:
    cfg = AgentConfig.from_env()
    asyncio.run(VideoAgent(cfg).serve())


if __name__ == "__main__":
    run()

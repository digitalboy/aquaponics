import asyncio
import logging
import os
from pathlib import Path
import threading
import time

import cv2
import numpy as np

from .utils import utc_now_iso

logger = logging.getLogger("video-agent")


class FFmpegRunner:
    """封装 MediaMTX 本地子码流的快照抓取与按需 HLS 切片，强制剥离音轨 (-an)。"""

    def __init__(self, rtsp_base: str, ram_dir: Path) -> None:
        self.rtsp_base = rtsp_base
        self.ram_dir = ram_dir
        self._live_procs: dict[str, asyncio.subprocess.Process] = {}

    def is_live_active(self, cam_id: str) -> bool:
        proc = self._live_procs.get(cam_id)
        return proc is not None and proc.returncode is None

    async def capture_snapshot(self, cam_id: str, quality: int = 3) -> tuple[Path, str] | None:
        """
        从本地 MediaMTX 抓取 1 帧完整关键帧 JPG 到内存盘（过滤 <8KB 灰屏废图）。

        画质说明：quality=3 (FFmpeg -q:v 1~31，越小越清晰) 兼顾主码流 2560x1440 细节与合理体积；
        之前 -q:v 6 在子码流下偏糊，已提升至 3。
        """
        out_dir = self.ram_dir / "snapshots" / cam_id
        out_dir.mkdir(parents=True, exist_ok=True)
        ts = utc_now_iso()
        safe_ts = ts.replace(":", "-")
        out_file = out_dir / f"{safe_ts}.jpg"

        # 【经验教训备注】MediaMTX sourceOnDemand 刚拉起 H.265 流时首帧可能是未带参考帧的 P 帧，
        # 会解码出 ~2KB 纯灰废图；必须加 -skip_frame nokey 仅解码完整 I 帧，并校验文件大小 >= 8KB。
        cmd = [
            "ffmpeg",
            "-y",
            "-rtsp_transport",
            "tcp",
            "-skip_frame",
            "nokey",
            "-i",
            f"{self.rtsp_base}/{cam_id}",
            "-an",
            "-frames:v",
            "1",
            "-q:v",
            str(quality),
            str(out_file),
        ]
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
        )
        try:
            await asyncio.wait_for(proc.wait(), timeout=15.0)
        except asyncio.TimeoutError:
            proc.kill()
            return None

        if proc.returncode != 0 or not out_file.exists():
            return None
        if out_file.stat().st_size < 8192:
            out_file.unlink(missing_ok=True)
            return None
        return out_file, ts

    @staticmethod
    def _can_use_vaapi() -> bool:
        """检查当前进程是否有权限访问 Intel VAAPI 硬件渲染节点。"""
        dri = Path("/dev/dri/renderD128")
        return dri.exists() and os.access(dri, os.R_OK | os.W_OK)

    def _build_live_hls_cmd(
        self,
        stream_name: str,
        playlist: Path,
        seg_pattern: str,
        segment_sec: int,
        use_vaapi: bool,
        width: int,
        height: int,
        fps: int,
        bitrate_kbps: int,
    ) -> list[str]:
        base = ["ffmpeg", "-y", "-rtsp_transport", "tcp"]
        if use_vaapi:
            base.extend(["-vaapi_device", "/dev/dri/renderD128"])
        base.extend(["-i", f"{self.rtsp_base}/{stream_name}", "-an"])

        gop = max(fps * 2, 10)
        maxrate = int(bitrate_kbps * 1.3)
        bufsize = bitrate_kbps * 2

        if use_vaapi:
            # 【经验教训备注】Ubuntu 22.04 + FFmpeg 4.4 在 N100 上使用 scale_vaapi 会报
            # "Failed to configure output pad"，必须先 scale + format=nv12 再 hwupload 给 h264_vaapi。
            base.extend([
                "-vf",
                f"scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,format=nv12,hwupload",
                "-c:v",
                "h264_vaapi",
                "-b:v",
                f"{bitrate_kbps}k",
                "-maxrate",
                f"{maxrate}k",
                "-bufsize",
                f"{bufsize}k",
            ])
        else:
            base.extend([
                "-vf",
                f"scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2",
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-tune",
                "zerolatency",
                "-b:v",
                f"{bitrate_kbps}k",
                "-maxrate",
                f"{maxrate}k",
                "-bufsize",
                f"{bufsize}k",
            ])

        base.extend([
            "-r",
            str(fps),
            "-g",
            str(gop),
            "-f",
            "hls",
            "-hls_time",
            str(segment_sec),
            "-hls_list_size",
            "6",
            "-hls_flags",
            "delete_segments+append_list+temp_file",
            "-strftime",
            "1",
            "-hls_segment_filename",
            seg_pattern,
            str(playlist),
        ])
        return base

    async def start_live_hls(
        self,
        cam_id: str,
        stream_name: str | None = None,
        segment_sec: int = 4,
        hw_accel: bool = True,
        width: int = 1280,
        height: int = 720,
        fps: int = 12,
        bitrate_kbps: int = 1500,
    ) -> None:
        """
        启动按需 HLS 切片进程（将海康 H.265 码流转为浏览器兼容 H.264，强制 -an）。
        注意：进程表 key 与输出目录固定使用规范 cam_id（不带 -HD），确保心跳状态与 D1 入库一致；
        若指定 -HD 主码流拉流失败，自动降级回子码流 cam_id。
        """
        if self.is_live_active(cam_id):
            return

        hls_dir = self.ram_dir / "hls" / cam_id
        hls_dir.mkdir(parents=True, exist_ok=True)
        for old_file in hls_dir.iterdir():
            if old_file.is_file() and old_file.suffix in (".ts", ".m3u8"):
                old_file.unlink(missing_ok=True)

        playlist = hls_dir / "live.m3u8"
        seg_pattern = str(hls_dir / "%Y%m%dT%H%M%SZ.ts")
        use_vaapi = hw_accel and self._can_use_vaapi()
        target_stream = stream_name or cam_id

        cmd = self._build_live_hls_cmd(
            target_stream, playlist, seg_pattern, segment_sec, use_vaapi, width, height, fps, bitrate_kbps
        )
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
        )
        self._live_procs[cam_id] = proc
        logger.info(
            "Started live HLS: cam=%s stream=%s encoder=%s %dx%d@%dfps",
            cam_id,
            target_stream,
            "h264_vaapi" if use_vaapi else "libx264",
            width,
            height,
            fps,
        )

        # 若拉取 -HD 主码流在 2.5s 内即异常退出（如该机位未配置 -HD），自动降级子码流
        if target_stream != cam_id:
            await asyncio.sleep(2.5)
            if proc.returncode is not None:
                logger.warning("Live stream %s exited early (%s), falling back to %s", target_stream, proc.returncode, cam_id)
                fb_cmd = self._build_live_hls_cmd(
                    cam_id, playlist, seg_pattern, segment_sec, use_vaapi, width, height, fps, bitrate_kbps
                )
                fb_proc = await asyncio.create_subprocess_exec(
                    *fb_cmd,
                    stdout=asyncio.subprocess.DEVNULL,
                    stderr=asyncio.subprocess.DEVNULL,
                )
                self._live_procs[cam_id] = fb_proc

    async def stop_live_hls(self, cam_id: str) -> None:
        """停止按需 HLS 切片进程并清理内存盘临时清单。"""
        proc = self._live_procs.pop(cam_id, None)
        if proc and proc.returncode is None:
            proc.terminate()
            try:
                await asyncio.wait_for(proc.wait(), timeout=5.0)
            except asyncio.TimeoutError:
                proc.kill()


class RtspFrameBuffer:
    """
    面向门禁高频盯防机位的常驻 RTSP 内存帧缓冲器（零进程冷启动延迟、零 SSD 写入）。

    经验教训备注：
    1. 每次 fork ffmpeg 拉取一帧需要 ~1.13s 冷启动，极易错过 0.5s 短暂停留；常驻连接可实现 <50ms 取帧。
    2. 必须设置 rtsp_transport;tcp 防止局域网偶发 UDP 丢包花屏，并通过独立线程持续 cap.grab() 清空
       FFmpeg 内部接收缓冲，否则读取到的永远是几秒前的积压旧帧。
    """

    def __init__(self, rtsp_base: str, cam_id: str, prefer_hd: bool = True, refresh_interval_sec: float = 0.15) -> None:
        self.rtsp_base = rtsp_base.rstrip("/")
        self.cam_id = cam_id
        self.prefer_hd = prefer_hd
        self.refresh_interval_sec = refresh_interval_sec
        self._lock = threading.Lock()
        self._latest_jpeg: bytes | None = None
        self._latest_ts: str = ""
        self._latest_mono: float = 0.0
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._run_loop, name=f"rtsp-buf-{self.cam_id}", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()

    def get_latest(self, max_age_sec: float = 2.0) -> tuple[bytes, str] | None:
        with self._lock:
            if self._latest_jpeg is None:
                return None
            if (time.monotonic() - self._latest_mono) > max_age_sec:
                return None
            return self._latest_jpeg, self._latest_ts

    def _run_loop(self) -> None:
        os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")
        streams = [f"{self.cam_id}-HD", self.cam_id] if self.prefer_hd else [self.cam_id]
        stream_idx = 0

        while not self._stop_event.is_set():
            stream_name = streams[stream_idx % len(streams)]
            url = f"{self.rtsp_base}/{stream_name}"
            cap = cv2.VideoCapture(url, cv2.CAP_FFMPEG)
            if not cap.isOpened():
                cap.release()
                stream_idx += 1
                time.sleep(2.0)
                continue

            logger.info("RtspFrameBuffer connected: %s", stream_name)
            last_decode = 0.0
            fail_streak = 0
            try:
                while not self._stop_event.is_set():
                    ok = cap.grab()
                    if not ok:
                        fail_streak += 1
                        if fail_streak >= 15:
                            logger.warning("RtspFrameBuffer stream stalled (%s), reconnecting...", stream_name)
                            break
                        time.sleep(0.05)
                        continue
                    fail_streak = 0
                    now_mono = time.monotonic()
                    if (now_mono - last_decode) < self.refresh_interval_sec:
                        continue
                    ok_ret, frame = cap.retrieve()
                    if not ok_ret or frame is None or frame.size == 0:
                        continue
                    ok_enc, buf = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
                    if ok_enc and len(buf) >= 8192:
                        ts = utc_now_iso()
                        with self._lock:
                            self._latest_jpeg = buf.tobytes()
                            self._latest_ts = ts
                            self._latest_mono = now_mono
                        last_decode = now_mono
            except Exception as exc:
                logger.warning("RtspFrameBuffer error (%s): %s", stream_name, exc)
            finally:
                cap.release()
            time.sleep(1.5)


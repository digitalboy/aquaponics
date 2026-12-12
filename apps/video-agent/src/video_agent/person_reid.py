"""基于 OSNet (ONNX Runtime) 的当天人体衣着外观重识别（Person ReID）模块。

设计目标与防误判原则（2026-12-12 实验验证）：
1. 解决员工进厂后戴遮阳帽、戴口罩、低头作业时纯人脸无法识别的问题；
2. 采用“当天动态衣着底库”（DailyAppearanceGallery）：仅当某员工当天被高置信度人脸识别
   （similarity >= 0.55）确认到厂后，才绑定/刷新其最新衣着特征（支持进厂后换穿围裙/雨鞋）；
3. 未到厂或休息请假人员不在当天底库中，因此 ReID 绝对不会把未到厂人员误判为到厂；
4. 跨人 Margin 保护：若当天多位员工穿着相似工服导致 Top-1 与 Top-2 分差 < 0.08，
   直接拒认，宁可不标也绝不张冠李戴。
"""

from dataclasses import dataclass
import logging
from pathlib import Path
import threading
import time
from typing import Protocol

import cv2
import numpy as np
import onnxruntime as ort

logger = logging.getLogger("video_agent.reid")

_IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
_IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


class PersonBoxLike(Protocol):
    @property
    def x1(self) -> int: ...
    @property
    def y1(self) -> int: ...
    @property
    def x2(self) -> int: ...
    @property
    def y2(self) -> int: ...


@dataclass(frozen=True)
class ReIDMatch:
    name: str
    similarity: float
    x1: int
    y1: int
    x2: int
    y2: int


class PersonReID:
    """加载 OSNet ONNX 提取 512 维人体外观特征，并维护按上下午半天班次（YYYY-MM-DD#am/pm）自动重置的衣着库。"""

    def __init__(
        self,
        model_path: Path,
        sim_threshold: float = 0.70,
        margin_threshold: float = 0.08,
        min_bind_face_sim: float = 0.55,
        min_box_w: int = 28,
        min_box_h: int = 64,
    ) -> None:
        self.model_path = model_path
        self.sim_threshold = sim_threshold
        self.margin_threshold = margin_threshold
        self.min_bind_face_sim = min_bind_face_sim
        self.min_box_w = min_box_w
        self.min_box_h = min_box_h

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2
        opts.inter_op_num_threads = 1
        self.session = ort.InferenceSession(
            str(model_path),
            sess_options=opts,
            providers=["CPUExecutionProvider"],
        )
        inp = self.session.get_inputs()[0]
        self.input_name = inp.name
        # 兼容固定 batch=16 与动态/batch=1 模型
        self._fixed_batch = int(inp.shape[0]) if isinstance(inp.shape[0], int) and inp.shape[0] > 1 else 1

        self._lock = threading.Lock()
        self._current_date: str = ""
        self._daily_gallery: dict[str, tuple[np.ndarray, float]] = {}

    def _reset_if_new_day(self, date_str: str) -> None:
        if self._current_date != date_str:
            self._current_date = date_str
            self._daily_gallery.clear()
            logger.info("Daily ReID appearance gallery reset for %s", date_str)

    def extract_embedding_from_bgr(self, img_bgr: np.ndarray, box: PersonBoxLike) -> np.ndarray | None:
        h, w = img_bgr.shape[:2]
        x1 = max(0, int(box.x1))
        y1 = max(0, int(box.y1))
        x2 = min(w, int(box.x2))
        y2 = min(h, int(box.y2))
        if (x2 - x1) < self.min_box_w or (y2 - y1) < self.min_box_h:
            return None

        crop = img_bgr[y1:y2, x1:x2]
        resized = cv2.resize(crop, (128, 256), interpolation=cv2.INTER_LINEAR)
        rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
        normed = (rgb - _IMAGENET_MEAN) / _IMAGENET_STD
        blob = np.transpose(normed, (2, 0, 1))[None, ...].astype(np.float32)
        if self._fixed_batch > 1:
            blob = np.repeat(blob, self._fixed_batch, axis=0)

        out = self.session.run(None, {self.input_name: blob})[0]
        vec = np.asarray(out[0], dtype=np.float32).reshape(-1)
        norm = float(np.linalg.norm(vec))
        if norm <= 1e-6:
            return None
        return vec / norm

    def decode_bgr(self, image_bytes: bytes) -> np.ndarray | None:
        arr = np.frombuffer(image_bytes, dtype=np.uint8)
        return cv2.imdecode(arr, cv2.IMREAD_COLOR)

    def bind_appearance(
        self,
        date_str: str,
        person_name: str,
        vec: np.ndarray,
        face_similarity: float,
    ) -> bool:
        """高置信度人脸识别成功时，绑定或平滑刷新该员工当天的最新衣着特征。"""
        if face_similarity < self.min_bind_face_sim:
            return False
        now_mono = time.monotonic()
        with self._lock:
            self._reset_if_new_day(date_str)
            prev = self._daily_gallery.get(person_name)
            if prev is None:
                merged = vec
            else:
                # 0.75 新特征 + 0.25 旧特征，既能平滑姿态变化，又能快速适应换装（如穿上围裙）
                raw = 0.75 * vec + 0.25 * prev[0]
                n = float(np.linalg.norm(raw))
                merged = raw / n if n > 1e-6 else vec
            self._daily_gallery[person_name] = (merged, now_mono)
            return True

    def match_box(self, date_str: str, vec: np.ndarray, box: PersonBoxLike) -> ReIDMatch | None:
        """在当天已到厂人员的衣着库中匹配，带阈值与跨人 Margin 双重保护。"""
        with self._lock:
            self._reset_if_new_day(date_str)
            if not self._daily_gallery:
                return None
            items = [(name, entry[0]) for name, entry in self._daily_gallery.items()]

        scores: list[tuple[float, str]] = []
        for name, ref_vec in items:
            if ref_vec.shape[0] != vec.shape[0]:
                continue
            scores.append((float(np.dot(vec, ref_vec)), name))

        if not scores:
            return None
        scores.sort(reverse=True)
        best_sim, best_name = scores[0]
        second_sim = scores[1][0] if len(scores) > 1 else 0.0

        if best_sim < self.sim_threshold:
            return None
        if len(scores) > 1 and (best_sim - second_sim) < self.margin_threshold:
            logger.debug(
                "ReID match rejected by margin: top1=%s(%.3f) top2=%s(%.3f)",
                best_name,
                best_sim,
                scores[1][1],
                second_sim,
            )
            return None

        return ReIDMatch(
            name=best_name,
            similarity=best_sim,
            x1=int(box.x1),
            y1=int(box.y1),
            x2=int(box.x2),
            y2=int(box.y2),
        )

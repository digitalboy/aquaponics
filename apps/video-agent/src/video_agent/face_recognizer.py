"""基于 ONNX Runtime + InsightFace (SCRFD + ArcFace) 的本地人脸检测与 1:N 身份识别模块。

经验教训备注：
1. 不直接引入 insightface Python 包，避免在倍控 N100 上触发 Cython/C++ 编译与冗余依赖，
   直接使用 onnxruntime + opencv-python-headless 加载官方 det_10g.onnx 与 w600k_r50.onnx。
2. 监控 2560x1440 大图直接缩放到 640x640 送入人脸检测会导致远景人脸像素过小而漏检；
   优先按 YOLO PersonBox 裁剪上半身（头部+肩部）高分辨率 ROI 再检测人脸，可显著提升召回率。
3. ArcFace 输出 512 维特征，与旧版 SFace 128 维特征不兼容；reload_gallery 时必须严格校验维度。
"""

from dataclasses import dataclass
import json
import logging
from pathlib import Path
import threading
from typing import Protocol

import cv2
import numpy as np
import onnxruntime as ort

logger = logging.getLogger("video_agent.face")

# ArcFace 标准 112x112 仿射对齐 5 点模板坐标（左眼、右眼、鼻尖、左嘴角、右嘴角）
_ARCFACE_DST = np.array(
    [
        [38.2946, 51.6963],
        [73.5318, 51.5014],
        [56.0252, 71.7366],
        [41.5493, 92.3655],
        [70.7299, 92.2041],
    ],
    dtype=np.float32,
)


class BoxLike(Protocol):
    @property
    def x1(self) -> int: ...
    @property
    def y1(self) -> int: ...
    @property
    def x2(self) -> int: ...
    @property
    def y2(self) -> int: ...


@dataclass(frozen=True)
class FaceMatch:
    name: str | None
    similarity: float
    x1: int
    y1: int
    x2: int
    y2: int


def _decode_bgr(image_bytes: bytes, max_side: int = 2560) -> np.ndarray | None:
    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        return None
    h, w = img.shape[:2]
    longest = max(h, w)
    if longest > max_side:
        scale = max_side / float(longest)
        img = cv2.resize(img, (int(round(w * scale)), int(round(h * scale))), interpolation=cv2.INTER_AREA)
    return img


def _nms(dets: np.ndarray, iou_thres: float = 0.40) -> list[int]:
    if len(dets) == 0:
        return []
    x1, y1, x2, y2, scores = dets[:, 0], dets[:, 1], dets[:, 2], dets[:, 3], dets[:, 4]
    areas = np.maximum(0.0, x2 - x1 + 1.0) * np.maximum(0.0, y2 - y1 + 1.0)
    order = scores.argsort()[::-1]
    keep: list[int] = []
    while order.size > 0:
        i = int(order[0])
        keep.append(i)
        if order.size == 1:
            break
        xx1 = np.maximum(x1[i], x1[order[1:]])
        yy1 = np.maximum(y1[i], y1[order[1:]])
        xx2 = np.minimum(x2[i], x2[order[1:]])
        yy2 = np.minimum(y2[i], y2[order[1:]])
        inter = np.maximum(0.0, xx2 - xx1 + 1.0) * np.maximum(0.0, yy2 - yy1 + 1.0)
        iou = inter / np.maximum(areas[i] + areas[order[1:]] - inter, 1e-6)
        order = order[1:][iou <= iou_thres]
    return keep


def _box_iou(a: tuple[int, int, int, int], b: tuple[int, int, int, int]) -> float:
    xx1 = max(a[0], b[0])
    yy1 = max(a[1], b[1])
    xx2 = min(a[2], b[2])
    yy2 = min(a[3], b[3])
    inter = max(0, xx2 - xx1) * max(0, yy2 - yy1)
    if inter <= 0:
        return 0.0
    area_a = max(1, a[2] - a[0]) * max(1, a[3] - a[1])
    area_b = max(1, b[2] - b[0]) * max(1, b[3] - b[1])
    return inter / float(area_a + area_b - inter)


class FaceRecognizer:
    """加载 InsightFace SCRFD 人脸检测 + ArcFace 人脸识别 ONNX，支持 ROI 裁剪与本地 1:N 身份匹配。

    防误判经验备注（2026-12-12 复盘）：
    1. 远景极小人脸（宽高 < 36px）强行双线性插值拉伸到 112x112 会丢失五官纹理，极易在 0.38~0.48 区间串人；
       因此增加 min_face_px 门控直接丢弃过小人脸。
    2. 低置信度区间（< 0.58）容易出现“A 和 B 分数接近（如 0.43 vs 0.40）”的模棱两可误认；
       增加 Top-1 与 Top-2 不同人之间的 Margin（差值）校验，摇摆不定则宁可判为陌生人。
    """

    def __init__(
        self,
        det_model_path: Path,
        rec_model_path: Path,
        gallery_path: Path,
        cos_threshold: float = 0.38,
        det_threshold: float = 0.60,
        det_input_size: int = 640,
        min_face_px: int = 36,
        margin_threshold: float = 0.10,
        margin_bypass_sim: float = 0.85,
        strong_margin_min_sim: float = 0.32,
        strong_margin_diff: float = 0.14,
        strong_margin_min_det: float = 0.70,
    ) -> None:
        self.det_model_path = det_model_path
        self.rec_model_path = rec_model_path
        self.gallery_path = gallery_path
        self.cos_threshold = cos_threshold
        self.det_threshold = det_threshold
        self.det_input_size = det_input_size
        self.min_face_px = min_face_px
        self.margin_threshold = margin_threshold
        self.margin_bypass_sim = margin_bypass_sim
        self.strong_margin_min_sim = strong_margin_min_sim
        self.strong_margin_diff = strong_margin_diff
        self.strong_margin_min_det = strong_margin_min_det

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2
        opts.inter_op_num_threads = 1

        self.det_session = ort.InferenceSession(
            str(det_model_path),
            sess_options=opts,
            providers=["CPUExecutionProvider"],
        )
        self.det_input_name = self.det_session.get_inputs()[0].name
        det_shape = self.det_session.get_inputs()[0].shape
        if isinstance(det_shape[2], int) and det_shape[2] > 0:
            self.det_input_size = int(det_shape[2])

        self.rec_session = ort.InferenceSession(
            str(rec_model_path),
            sess_options=opts,
            providers=["CPUExecutionProvider"],
        )
        self.rec_input_name = self.rec_session.get_inputs()[0].name
        rec_out_shape = self.rec_session.get_outputs()[0].shape
        self.embedding_dim = int(rec_out_shape[-1]) if isinstance(rec_out_shape[-1], int) else 512

        self._anchor_cache: dict[tuple[int, int, int, int], np.ndarray] = {}
        self._lock = threading.Lock()
        self.gallery: dict[str, list[np.ndarray]] = {}
        self.reload_gallery()

    def reload_gallery(self) -> int:
        with self._lock:
            self.gallery.clear()
            if not self.gallery_path.exists():
                return 0
            raw = json.loads(self.gallery_path.read_text(encoding="utf-8"))
            skipped_mismatch = 0
            for name, vecs in raw.items():
                valid_vecs: list[np.ndarray] = []
                for v in vecs:
                    arr = np.asarray(v, dtype=np.float32).reshape(-1)
                    if arr.shape[0] != self.embedding_dim:
                        skipped_mismatch += 1
                        continue
                    norm = float(np.linalg.norm(arr))
                    if norm > 1e-6:
                        arr = arr / norm
                    valid_vecs.append(arr)
                if valid_vecs:
                    self.gallery[name] = valid_vecs
            if skipped_mismatch > 0:
                logger.warning(
                    "Ignored %d gallery vectors whose dimension != %d (likely legacy SFace 128-d vectors; please re-extract).",
                    skipped_mismatch,
                    self.embedding_dim,
                )
            return sum(len(v) for v in self.gallery.values())

    def update_gallery_dict(self, faces: dict[str, list[list[float]]]) -> int:
        """热更新并持久化云端同步下来的人脸特征底库。"""
        self.gallery_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = self.gallery_path.with_suffix(".tmp")
        tmp_path.write_text(json.dumps(faces, ensure_ascii=False), encoding="utf-8")
        tmp_path.replace(self.gallery_path)
        return self.reload_gallery()

    def _get_anchor_centers(self, height: int, width: int, stride: int, num_anchors: int) -> np.ndarray:
        key = (height, width, stride, num_anchors)
        cached = self._anchor_cache.get(key)
        if cached is not None:
            return cached
        y, x = np.mgrid[:height, :width]
        centers = np.stack([x, y], axis=-1).reshape(-1, 2).astype(np.float32) * float(stride)
        if num_anchors > 1:
            centers = np.stack([centers] * num_anchors, axis=1).reshape(-1, 2)
        self._anchor_cache[key] = centers
        return centers

    def _detect_faces_bgr(self, img_bgr: np.ndarray, top_k: int = 20) -> tuple[np.ndarray, np.ndarray]:
        """运行 SCRFD 检测，返回 (boxes_with_score[N,5], keypoints[N,5,2])，均为 img_bgr 像素坐标。"""
        h, w = img_bgr.shape[:2]
        if h == 0 or w == 0:
            return np.empty((0, 5), dtype=np.float32), np.empty((0, 5, 2), dtype=np.float32)

        size = self.det_input_size
        im_ratio = h / float(w)
        if im_ratio > 1.0:
            new_h = size
            new_w = max(1, int(round(new_h / im_ratio)))
        else:
            new_w = size
            new_h = max(1, int(round(new_w * im_ratio)))
        det_scale = new_h / float(h)

        resized = cv2.resize(img_bgr, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
        canvas = np.zeros((size, size, 3), dtype=np.uint8)
        canvas[:new_h, :new_w, :] = resized

        blob = cv2.dnn.blobFromImage(
            canvas,
            1.0 / 128.0,
            (size, size),
            (127.5, 127.5, 127.5),
            swapRB=True,
        )
        outputs = self.det_session.run(None, {self.det_input_name: blob})

        # 兼容不同 SCRFD 导出：按最后一维长度分组 (1=score, 4=bbox, 10=kps)
        score_outs = [o for o in outputs if o.shape[-1] == 1]
        bbox_outs = [o for o in outputs if o.shape[-1] == 4]
        kps_outs = [o for o in outputs if o.shape[-1] == 10]
        fmc = len(score_outs)
        if fmc == 0 or len(bbox_outs) != fmc:
            return np.empty((0, 5), dtype=np.float32), np.empty((0, 5, 2), dtype=np.float32)

        strides = [8, 16, 32] if fmc == 3 else [8, 16, 32, 64, 128][:fmc]
        scores_list: list[np.ndarray] = []
        bboxes_list: list[np.ndarray] = []
        kps_list: list[np.ndarray] = []

        for idx, stride in enumerate(strides):
            scores = score_outs[idx].reshape(-1)
            bbox_preds = bbox_outs[idx].reshape(-1, 4) * float(stride)
            fm_h = size // stride
            fm_w = size // stride
            num_anchors = max(1, len(scores) // max(1, fm_h * fm_w))
            centers = self._get_anchor_centers(fm_h, fm_w, stride, num_anchors)
            if len(centers) != len(scores):
                continue

            pos_inds = np.where(scores >= self.det_threshold)[0]
            if len(pos_inds) == 0:
                continue

            pos_centers = centers[pos_inds]
            pos_bbox = bbox_preds[pos_inds]
            x1 = pos_centers[:, 0] - pos_bbox[:, 0]
            y1 = pos_centers[:, 1] - pos_bbox[:, 1]
            x2 = pos_centers[:, 0] + pos_bbox[:, 2]
            y2 = pos_centers[:, 1] + pos_bbox[:, 3]
            boxes = np.stack([x1, y1, x2, y2], axis=1) / det_scale
            bboxes_list.append(boxes)
            scores_list.append(scores[pos_inds])

            if idx < len(kps_outs):
                kps_preds = kps_outs[idx].reshape(-1, 10)[pos_inds] * float(stride)
                kps_xy = np.empty((len(pos_inds), 5, 2), dtype=np.float32)
                for p in range(5):
                    kps_xy[:, p, 0] = (pos_centers[:, 0] + kps_preds[:, p * 2]) / det_scale
                    kps_xy[:, p, 1] = (pos_centers[:, 1] + kps_preds[:, p * 2 + 1]) / det_scale
                kps_list.append(kps_xy)

        if not scores_list:
            return np.empty((0, 5), dtype=np.float32), np.empty((0, 5, 2), dtype=np.float32)

        all_scores = np.concatenate(scores_list, axis=0)
        all_bboxes = np.concatenate(bboxes_list, axis=0)
        all_bboxes[:, 0] = np.clip(all_bboxes[:, 0], 0, w)
        all_bboxes[:, 1] = np.clip(all_bboxes[:, 1], 0, h)
        all_bboxes[:, 2] = np.clip(all_bboxes[:, 2], 0, w)
        all_bboxes[:, 3] = np.clip(all_bboxes[:, 3], 0, h)

        dets = np.hstack([all_bboxes, all_scores[:, None]]).astype(np.float32)
        keep = _nms(dets, iou_thres=0.40)[:top_k]
        dets = dets[keep]
        if kps_list:
            all_kps = np.concatenate(kps_list, axis=0)[keep]
        else:
            all_kps = np.empty((len(dets), 0, 2), dtype=np.float32)
        return dets, all_kps

    def _align_and_extract(self, img_bgr: np.ndarray, box: np.ndarray, kps: np.ndarray | None) -> np.ndarray:
        """基于 5 点关键点仿射对齐至 112x112 并提取 L2 归一化 ArcFace 特征向量。"""
        aligned: np.ndarray | None = None
        if kps is not None and kps.shape == (5, 2):
            m, _ = cv2.estimateAffinePartial2D(kps.astype(np.float32), _ARCFACE_DST, method=cv2.LMEDS)
            if m is not None:
                aligned = cv2.warpAffine(img_bgr, m, (112, 112), borderValue=0.0)

        if aligned is None:
            x1, y1, x2, y2 = int(box[0]), int(box[1]), int(box[2]), int(box[3])
            crop = img_bgr[max(0, y1) : max(1, y2), max(0, x1) : max(1, x2)]
            aligned = cv2.resize(crop, (112, 112), interpolation=cv2.INTER_LINEAR)

        blob = cv2.dnn.blobFromImage(
            aligned,
            1.0 / 127.5,
            (112, 112),
            (127.5, 127.5, 127.5),
            swapRB=True,
        )
        feat = self.rec_session.run(None, {self.rec_input_name: blob})[0]
        vec = np.asarray(feat, dtype=np.float32).reshape(-1)
        norm = float(np.linalg.norm(vec))
        if norm > 1e-6:
            vec = vec / norm
        return vec

    def _match_embedding(
        self,
        vec: np.ndarray,
        cos_threshold_override: float | None = None,
        det_score: float = 1.0,
    ) -> tuple[str | None, float]:
        """在底库中做 1:N 余弦相似度匹配，带防单张脏底库碰瓷校验与阶梯 Margin 防串人校验。

        经验教训备注（2026-12-12 ~ 12-13 复盘）：
        1. 若某员工底库中混入 1~2 张离群照，陌生人路过时可能与该离群照碰出高分，
           但与该员工其余正常照片相似度很低（top1 - top2 > 0.16 且 top2 < 0.25）。
        2. 远景清晰正脸（det_score >= 0.70）在 edgeface_xxs 下绝对分常落在 0.32~0.44 区间，
           只要与第二名员工分差高达 >= 0.14（强领先），即可安全放行并交由云端 10 分钟双确认。
        """
        threshold = self.cos_threshold if cos_threshold_override is None else cos_threshold_override
        per_person_best: list[tuple[str, float, float]] = []
        with self._lock:
            gallery_items = list(self.gallery.items())
        for name, ref_vecs in gallery_items:
            sims: list[float] = []
            for ref in ref_vecs:
                if ref.shape[0] != vec.shape[0]:
                    continue
                sims.append(float(np.dot(vec, ref)))
            if not sims:
                continue

            sims.sort(reverse=True)
            top1 = sims[0]
            if len(sims) >= 3:
                top2 = sims[1]
                # 单张离群样本防碰瓷：若第 2 高分 < 0.25 或断崖暴跌 > 0.16，降权取前三均值，不让孤立高分过线
                if top2 < 0.25 or (top1 - top2) > 0.16:
                    effective_sim = float(sum(sims[:3]) / 3.0)
                    logger.debug(
                        "Outlier gallery hit suppressed for %s: top3=%s -> effective=%.3f",
                        name,
                        [round(s, 3) for s in sims[:3]],
                        effective_sim,
                    )
                else:
                    effective_sim = top1
            else:
                effective_sim = top1

            per_person_best.append((name, effective_sim, top1))

        if not per_person_best:
            return None, 0.0

        per_person_best.sort(key=lambda item: item[1], reverse=True)
        best_name, best_sim, best_raw_top1 = per_person_best[0]
        second_sim = per_person_best[1][1] if len(per_person_best) > 1 else 0.0
        # 同时检查第二高原始分（防止其他人在防碰瓷降权后，反而拉大了与第一名的“假分差”）
        other_raw_top1 = max((item[2] for item in per_person_best[1:]), default=0.0)
        eff_gap = best_sim - second_sim
        raw_gap = best_raw_top1 - other_raw_top1

        if best_sim < threshold:
            # 阶梯放行区：清晰人脸（det_score >= 0.70）、有效分 >= 0.32 且与第二名强领先 >= 0.14
            is_strong_margin = (
                det_score >= self.strong_margin_min_det
                and best_sim >= self.strong_margin_min_sim
                and (len(per_person_best) == 1 or (eff_gap >= self.strong_margin_diff and raw_gap >= self.strong_margin_diff))
            )
            if not is_strong_margin:
                return None, max(0.0, best_sim)
            logger.debug(
                "Face match accepted by strong margin: top1=%s(%.3f) det=%.3f gap=%.3f",
                best_name,
                best_sim,
                det_score,
                min(eff_gap, raw_gap),
            )
            return best_name, max(0.0, best_sim)

        # 低/中置信度区间内（< margin_bypass_sim），若与第二名（含原始最高分）差距过小，说明遮挡/模糊易串人，宁可判为陌生人
        if (
            len(per_person_best) > 1
            and best_sim < self.margin_bypass_sim
            and (eff_gap < self.margin_threshold or raw_gap < self.margin_threshold)
        ):
            logger.debug(
                "Face match rejected by margin guard: top1=%s(%.3f, raw=%.3f) second=%.3f other_raw=%.3f",
                best_name,
                best_sim,
                best_raw_top1,
                second_sim,
                other_raw_top1,
            )
            return None, max(0.0, best_sim)

        return best_name, max(0.0, best_sim)

    def check_sample_consistency(
        self,
        person_name: str,
        vec: np.ndarray,
        min_avg_sim: float = 0.25,
    ) -> tuple[bool, float]:
        """新底库照入库前与该员工已有底库做一致性校验（已有 >= 3 张时生效），防止戴帽/口罩/传错人污染底库。"""
        with self._lock:
            ref_vecs = list(self.gallery.get(person_name, []))
        if len(ref_vecs) < 3:
            return True, 1.0
        sims = [float(np.dot(vec, r)) for r in ref_vecs if r.shape[0] == vec.shape[0]]
        if not sims:
            return True, 1.0
        avg_sim = float(sum(sims) / len(sims))
        return avg_sim >= min_avg_sim, avg_sim

    def extract_largest_feature(self, image_bytes: bytes) -> np.ndarray | None:
        img = _decode_bgr(image_bytes, max_side=1600)
        if img is None:
            return None
        dets, kps = self._detect_faces_bgr(img)
        if len(dets) == 0:
            return None
        best_idx = int(np.argmax((dets[:, 2] - dets[:, 0]) * (dets[:, 3] - dets[:, 1])))
        best_kps = kps[best_idx] if len(kps) > best_idx else None
        return self._align_and_extract(img, dets[best_idx], best_kps)

    def build_gallery_from_raw_dir(self, raw_dir: Path) -> dict[str, int]:
        """扫描 raw_dir/<姓名>/*.jpg 提取并保存所有人脸特征向量。"""
        data: dict[str, list[list[float]]] = {}
        counts: dict[str, int] = {}
        if not raw_dir.exists():
            return counts

        for person_dir in sorted(raw_dir.iterdir()):
            if not person_dir.is_dir():
                continue
            name = person_dir.name.strip()
            vecs: list[list[float]] = []
            for img_path in sorted(person_dir.iterdir()):
                if img_path.suffix.lower() not in (".jpg", ".jpeg", ".png", ".webp"):
                    continue
                feat = self.extract_largest_feature(img_path.read_bytes())
                if feat is not None:
                    vecs.append(feat.flatten().tolist())
            if vecs:
                data[name] = vecs
                counts[name] = len(vecs)

        self.gallery_path.parent.mkdir(parents=True, exist_ok=True)
        self.gallery_path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        self.reload_gallery()
        return counts

    def _compute_upper_body_rois(self, img_w: int, img_h: int, person_boxes: list[BoxLike]) -> list[tuple[int, int, int, int]]:
        """根据 YOLO PersonBox 计算包含头部与肩部的上半身 ROI（带边界留白）。"""
        rois: list[tuple[int, int, int, int]] = []
        for box in person_boxes:
            bw = max(1, box.x2 - box.x1)
            bh = max(1, box.y2 - box.y1)
            rx1 = max(0, box.x1 - int(round(bw * 0.20)))
            rx2 = min(img_w, box.x2 + int(round(bw * 0.20)))
            ry1 = max(0, box.y1 - int(round(bh * 0.12)))
            ry2 = min(img_h, box.y1 + int(round(bh * 0.58)))
            if (rx2 - rx1) >= 24 and (ry2 - ry1) >= 24:
                rois.append((rx1, ry1, rx2, ry2))
        return rois

    def identify_bytes(
        self,
        image_bytes: bytes,
        person_boxes: list[BoxLike] | None = None,
        cos_threshold_override: float | None = None,
    ) -> list[FaceMatch]:
        img = _decode_bgr(image_bytes, max_side=2560)
        if img is None:
            return []
        h, w = img.shape[:2]

        rois: list[tuple[int, int, int, int]] = []
        if person_boxes:
            rois = self._compute_upper_body_rois(w, h, person_boxes)
        if not rois:
            # 未传入人体框（或人体框无效）时降级为全图扫描
            rois = [(0, 0, w, h)]

        matches: list[FaceMatch] = []
        for rx1, ry1, rx2, ry2 in rois:
            crop = img[ry1:ry2, rx1:rx2]
            dets, kps = self._detect_faces_bgr(crop)
            for idx in range(len(dets)):
                box = dets[idx]
                # 过滤远景极小模糊人脸，避免低像素强行拉伸导致误认
                if min(float(box[2] - box[0]), float(box[3] - box[1])) < self.min_face_px:
                    continue
                # 过滤全黑帽兜/后脑勺误检（2026-12-12 13:57 复盘：gray_mean=41.6 的黑帽兜被误框为人脸）
                bx1, by1, bx2, by2 = max(0, int(box[0])), max(0, int(box[1])), int(box[2]), int(box[3])
                face_patch = crop[by1:by2, bx1:bx2]
                if face_patch.size > 0:
                    gray_patch = cv2.cvtColor(face_patch, cv2.COLOR_BGR2GRAY)
                    if float(gray_patch.mean()) < 48.0 and float(gray_patch.std()) < 40.0:
                        continue
                face_kps = kps[idx] if len(kps) > idx else None
                vec = self._align_and_extract(crop, box, face_kps)
                matched_name, best_sim = self._match_embedding(
                    vec,
                    cos_threshold_override=cos_threshold_override,
                    det_score=float(box[4]),
                )

                fx1 = max(0, min(w, rx1 + int(round(box[0]))))
                fy1 = max(0, min(h, ry1 + int(round(box[1]))))
                fx2 = max(fx1 + 1, min(w, rx1 + int(round(box[2]))))
                fy2 = max(fy1 + 1, min(h, ry1 + int(round(box[3]))))

                candidate = FaceMatch(
                    name=matched_name,
                    similarity=best_sim,
                    x1=fx1,
                    y1=fy1,
                    x2=fx2,
                    y2=fy2,
                )
                # 多个重叠 ROI 扫到同一张人脸时去重，保留相似度更高者
                dup_idx = next(
                    (
                        i
                        for i, prev in enumerate(matches)
                        if _box_iou((prev.x1, prev.y1, prev.x2, prev.y2), (fx1, fy1, fx2, fy2)) >= 0.45
                    ),
                    None,
                )
                if dup_idx is None:
                    matches.append(candidate)
                elif candidate.similarity > matches[dup_idx].similarity:
                    matches[dup_idx] = candidate

        return matches


def draw_face_boxes(jpeg_bytes: bytes, matches: list[FaceMatch]) -> bytes:
    """在抓拍图上绘制人脸识别框（已知人员绿色、陌生人脸橙红色），返回 JPEG 字节流。"""
    arr = np.frombuffer(jpeg_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        return jpeg_bytes
    for m in matches:
        color = (34, 197, 94) if m.name else (0, 140, 255)  # BGR: 绿色(熟人) / 橙色(陌生人)
        cv2.rectangle(img, (m.x1, m.y1), (m.x2, m.y2), color, 3)
        # OpenCV putText 不支持中文字符，图片内标注英文状态+置信度，具体中文姓名在飞书卡片正文展示
        label = f"KNOWN {m.similarity:.0%}" if m.name else f"STRANGER {m.similarity:.0%}"
        ty = max(20, m.y1 - 8)
        cv2.putText(img, label, (m.x1, ty), cv2.FONT_HERSHEY_SIMPLEX, 0.7, color, 2, cv2.LINE_AA)
    ok, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
    return buf.tobytes() if ok else jpeg_bytes


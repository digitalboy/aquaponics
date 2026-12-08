# ADR-0003：视频一期 snapshot 与夜间 yolo26n 人脸识别架构演进

> **状态**：`Accepted` | **生效时间**：`2026-12-08T02:30:00.000Z`  
> **关联文档**：👉 [09_video_streaming_service/README.md](../04_subsystems/09_video_streaming_service/README.md)

## 背景
早期一期仅计划做“每 10 分钟定时抓拍 + 180 秒按需直播唤醒（不跑 AI）”。但在实际运行中，夜间安防与门口人员到访识别需求强烈，同时用户需要更丰富连贯的历史回看画面。

## 决策
1. **多源时间线融合回看**：将 10 分钟定时快照、15 秒实时抓拍、夜间人体检测报警帧合并到最近 12h / 24h 统一时间线播放。
2. **边缘轻量化 AI 演进**：在 N100 上启用 `yolo26n.onnx` 做人体检测；人脸识别由早期 `YuNet + SFace`（128 维）升级为纯 ONNX Runtime 驱动的 **InsightFace（SCRFD `det_10g.onnx` + ArcFace `w600k_r50.onnx`，512 维）**，并先按 YOLO `PersonBox` 裁剪上半身 ROI 再送入人脸检测。
3. **全天候人员轨迹、考勤打卡与正门门禁接口**：所有激活摄像头全天候识别员工人脸并写入云端 D1 `face_sightings`，提供 `/api/internal/faces/sightings`、`/api/internal/faces/attendance` 考勤聚合接口，并为正门外机位（`B3-CAM-GATE-OUT-01`）预留本地/云端门禁 Webhook 接口。
4. **正式域名与 UI 统一**：正式启用 `https://video.guoshu.dev`（弃用临时 `beikee.org` 规划），前端组件统一沉淀到 `@aquaponics/ui`（Shadcn UI + Tailwind v4）。

## 后果与经验备注
* AI 检测仅在设定夜间时段或重点门口机位运行，兼顾 4G 流量控制与 N100 CPU 负载余量。

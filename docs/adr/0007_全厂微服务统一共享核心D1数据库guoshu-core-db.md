# ADR-0007：全厂微服务统一共享核心 D1 数据库 (`guoshu-core-db`)

> **状态**：Accepted（已完成三服务统一切换与数据迁移） | **最后校准时间**：2026-12-06T02:52:00.000Z (ISO 8601 UTC)

## 1. 背景与问题

早期 `video-gateway`、`agri-intel` 各自创建了独立 D1 数据库（`aquaponics-video-db`、`aquaponics-agri-intel-db`），新建 `procurement-hub` 时也一度单独建库。但随着基地数字化业务展开，各子系统之间存在强关联（例如：摄像头抓拍到设备损坏 → 关联资产台账 → 自动发起采购澄清与审批 → 计入月度折旧）。

Cloudflare D1 基于单库 SQLite，**不支持跨库 `JOIN` 与跨库分布式事务**；拆成多个 D1 库会导致跨业务联查被迫依赖低效的 Worker 间 HTTP 拼装。

## 2. 决策

全厂各域名微服务（`video-gw.guoshu.dev`、`intel.guoshu.dev`、`buy.guoshu.dev` 及后续新微服务）**统一共享同一个 APAC 核心业务 D1 数据库 `guoshu-core-db`**（UUID: `e16dddc5-ad63-4dd6-8f79-82af5bac37ff`）。

## 3. 共享单库的三条治理铁律

1. **表名按业务域加前缀（逻辑隔离）**：
   * 采购域：`proc_*`（`proc_sessions`、`proc_messages`、`proc_inquiry_queue`）
   * 视频与告警域：`cameras`、`snapshots`、`alert_states`、`video_events`、`agent_commands`、`hls_segments`、`staff_faces`、`staff_face_samples`
   * 情报域：`intel_*`（`intel_articles`、`intel_runs`）
   * 未来资产与财务域：`assets`、`asset_spatial`、`asset_finance`
2. **跨模块只读 `JOIN`，写入权归属单一服务**：
   * 任意微服务均可通过 `SELECT ... JOIN` 直接关联查询其他域的数据（例如采购服务直连视频告警与资产表）；
   * **严禁**一个微服务直接 `INSERT / UPDATE / DELETE` 另一个域的表，写操作必须归属唯一责任服务。
3. **高频流水隔离边界**：未来若出现极高频设备心跳/调试日志表，不塞入 `guoshu-core-db`，仅保留核心业务主数据与状态表在主库中。

## 4. 统一 R2 媒体存储与一物多图约定

* **统一媒体存储桶**：全厂各微服务统一复用现有私有 R2 存储桶 **`aquaponics-video-media`**（禁止开启整桶公网直连，统一由各服务 Worker 鉴权代理读取）。
* **一级目录前缀硬隔离（防误删铁律）**：
  * `video/...`：监控视频流切片与抓拍快照（允许配置定期过期或清理）。
  * `assets/<asset_id>/<uuid>.<ext>`：实物资产照片、铭牌特写、损坏现场照与说明书（**永久保留，严禁任何清理脚本或全局过期规则触碰**）。
  * `procurement/<session_id>/<uuid>.<ext>`：淘宝询价凭证与采购发票备份（**永久保留**）。
* **一物多图数据库关联**：在 `guoshu-core-db` 中通过独立 `asset_media` 表（1 对多关联 `assets.id`）记录 `media_type`、`r2_bucket`、`r2_key`、`caption` 与上传人，禁止在 `assets` 主表中硬编码 `photo_1` / `photo_2` 等固定列。

## 5. 迁移与备份备注

2026-12-06 已将 `aquaponics-video-db`（33,983 条 SQL）与 `aquaponics-agri-intel-db`（498 条 SQL）完整导出并导入 `guoshu-core-db`，三个微服务已全部切换绑定并重新部署上线；空库 `aquaponics-procurement-db` 已清理，原 `aquaponics-video-db` 与 `aquaponics-agri-intel-db` 暂时保留作冷备份，稳定运行数日后可由管理员手动删除。

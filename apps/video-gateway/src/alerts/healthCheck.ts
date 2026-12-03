import { type CameraRow, type Env, nowIsoUtc } from "../types";
import {
  type AlertPayload,
  type ChannelResult,
  DEFAULT_COOLDOWN_SEC,
  dispatchAlertNotifications,
  formatBeijingTime,
  formatDurationSec,
  parsePositiveInt,
} from "./channels";

interface AlertStateRow {
  alert_key: string;
  status: "ok" | "firing";
  last_triggered_at: string | null;
  last_notified_at: string | null;
  last_resolved_at: string | null;
  last_message: string | null;
}

export interface HealthCheckReport {
  checkedAt: string;
  activeCameras: number;
  triggered: number;
  resolved: number;
  notificationsSent: number;
  results: Array<{ alertKey: string; action: string; channels: ChannelResult[] }>;
}

const DEFAULT_HEARTBEAT_TIMEOUT_SEC = 300;
const DEFAULT_SNAPSHOT_STALE_SEC = 1500;

export async function getAlertState(db: D1Database, alertKey: string): Promise<AlertStateRow | null> {
  return db
    .prepare(
      `SELECT alert_key, status, last_triggered_at, last_notified_at, last_resolved_at, last_message
       FROM alert_states WHERE alert_key = ?1`,
    )
    .bind(alertKey)
    .first<AlertStateRow>();
}

export async function upsertAlertState(
  db: D1Database,
  params: {
    alertKey: string;
    siteId: string;
    camId?: string;
    alertType: string;
    status: "ok" | "firing";
    lastTriggeredAt: string | null;
    lastNotifiedAt: string | null;
    lastResolvedAt: string | null;
    lastMessage: string;
    updatedAt: string;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO alert_states
       (alert_key, site_id, cam_id, alert_type, status, last_triggered_at, last_notified_at, last_resolved_at, last_message, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
       ON CONFLICT(alert_key) DO UPDATE SET
         status = excluded.status,
         last_triggered_at = excluded.last_triggered_at,
         last_notified_at = excluded.last_notified_at,
         last_resolved_at = excluded.last_resolved_at,
         last_message = excluded.last_message,
         updated_at = excluded.updated_at`,
    )
    .bind(
      params.alertKey,
      params.siteId,
      params.camId ?? null,
      params.alertType,
      params.status,
      params.lastTriggeredAt,
      params.lastNotifiedAt,
      params.lastResolvedAt,
      params.lastMessage,
      params.updatedAt,
    )
    .run();
}

async function evaluateAlertCondition(
  env: Env,
  opts: {
    alertKey: string;
    siteId: string;
    camId: string;
    camName: string;
    alertType: string;
    isFiring: boolean;
    cooldownSec: number;
    nowIso: string;
    nowMs: number;
    firingPayload: () => AlertPayload;
    resolvedPayload: () => AlertPayload;
  },
): Promise<{ action: "none" | "fired" | "reminded" | "resolved"; channels: ChannelResult[] }> {
  const prev = await getAlertState(env.VIDEO_DB, opts.alertKey);

  if (opts.isFiring) {
    const isNew = !prev || prev.status === "ok";
    const lastNotifiedMs = prev?.last_notified_at ? Date.parse(prev.last_notified_at) : 0;
    const cooldownElapsed = !lastNotifiedMs || opts.nowMs - lastNotifiedMs >= opts.cooldownSec * 1000;

    if (isNew || cooldownElapsed) {
      const payload = opts.firingPayload();
      const channels = await dispatchAlertNotifications(env, payload);
      await upsertAlertState(env.VIDEO_DB, {
        alertKey: opts.alertKey,
        siteId: opts.siteId,
        camId: opts.camId,
        alertType: opts.alertType,
        status: "firing",
        lastTriggeredAt: isNew ? opts.nowIso : (prev?.last_triggered_at ?? opts.nowIso),
        lastNotifiedAt: opts.nowIso,
        lastResolvedAt: prev?.last_resolved_at ?? null,
        lastMessage: payload.summary,
        updatedAt: opts.nowIso,
      });
      return { action: isNew ? "fired" : "reminded", channels };
    }

    return { action: "none", channels: [] };
  }

  if (prev && prev.status === "firing") {
    const payload = opts.resolvedPayload();
    const channels = await dispatchAlertNotifications(env, payload);
    await upsertAlertState(env.VIDEO_DB, {
      alertKey: opts.alertKey,
      siteId: opts.siteId,
      camId: opts.camId,
      alertType: opts.alertType,
      status: "ok",
      lastTriggeredAt: prev.last_triggered_at,
      lastNotifiedAt: opts.nowIso,
      lastResolvedAt: opts.nowIso,
      lastMessage: payload.summary,
      updatedAt: opts.nowIso,
    });
    return { action: "resolved", channels };
  }

  return { action: "none", channels: [] };
}

/**
 * 定时健康巡检（由 Cloudflare Worker Cron Trigger 每 2 分钟调用）：
 * 1. 整站全部机位心跳超时时合并为 1 条 N100 失联/断网告警并抑制单机位刷屏
 * 2. N100 在线时，精准区分单路摄像头离线 (offline)、拉流失败 (degraded) 与抓拍停滞 (snapshot_stale)
 * 3. 状态变更时写入 D1 alert_states 防抖并推送飞书 + 邮件
 */
export async function runHealthCheckAndAlert(env: Env): Promise<HealthCheckReport> {
  const nowIso = nowIsoUtc();
  const nowMs = Date.parse(nowIso);
  const heartbeatTimeoutSec = parsePositiveInt(env.HEARTBEAT_TIMEOUT_SEC, DEFAULT_HEARTBEAT_TIMEOUT_SEC);
  const snapshotStaleSec = parsePositiveInt(env.SNAPSHOT_STALE_SEC, DEFAULT_SNAPSHOT_STALE_SEC);
  const cooldownSec = parsePositiveInt(env.ALERT_COOLDOWN_SEC, DEFAULT_COOLDOWN_SEC);

  const camerasRes = await env.VIDEO_DB.prepare(
    `SELECT cam_id, site_id, name, zone, visibility, ip_address, rtsp_channel,
            stream_mode, audio_enabled, online_status, last_seen_at, last_viewed_at, created_at, updated_at
     FROM cameras
     WHERE stream_mode != 'disabled'
     ORDER BY cam_id ASC`,
  ).all<CameraRow>();

  const cameras = camerasRes.results ?? [];
  const report: HealthCheckReport = {
    checkedAt: nowIso,
    activeCameras: cameras.length,
    triggered: 0,
    resolved: 0,
    notificationsSent: 0,
    results: [],
  };

  const camerasBySite = new Map<string, CameraRow[]>();
  for (const cam of cameras) {
    const list = camerasBySite.get(cam.site_id) ?? [];
    list.push(cam);
    camerasBySite.set(cam.site_id, list);
  }

  const siteOfflineMap = new Map<string, boolean>();
  for (const [siteId, siteCams] of camerasBySite.entries()) {
    const offlineFlags = siteCams.map((c) => {
      const ms = c.last_seen_at ? Date.parse(c.last_seen_at) : 0;
      const age = ms > 0 ? Math.max(0, (nowMs - ms) / 1000) : Number.POSITIVE_INFINITY;
      return !ms || age > heartbeatTimeoutSec;
    });
    const allOffline = siteCams.length > 0 && offlineFlags.every(Boolean);
    siteOfflineMap.set(siteId, allOffline);

    const latestSiteSeenMs = siteCams.reduce((max, c) => {
      const ms = c.last_seen_at ? Date.parse(c.last_seen_at) : 0;
      return ms > max ? ms : max;
    }, 0);
    const siteOfflineSec =
      latestSiteSeenMs > 0 ? Math.max(0, (nowMs - latestSiteSeenMs) / 1000) : Number.POSITIVE_INFINITY;
    const latestSiteSeenIso = latestSiteSeenMs > 0 ? new Date(latestSiteSeenMs).toISOString() : "";

    const siteKey = `site_agent_offline:${siteId}`;
    const siteEval = await evaluateAlertCondition(env, {
      alertKey: siteKey,
      siteId,
      camId: "N100-HOST",
      camName: "倍控 N100 工控机",
      alertType: "camera_offline",
      isFiring: allOffline,
      cooldownSec,
      nowIso,
      nowMs,
      firingPayload: () => ({
        alertKey: siteKey,
        siteId,
        severity: "critical",
        title: `🚨 边缘主机(N100)失联或现场断网：${siteId}`,
        summary: `基地「${siteId}」全部 ${siteCams.length} 路机位均已超过 ${formatDurationSec(heartbeatTimeoutSec)} 未上报心跳。\n可能原因：**现场停电、光纤宽带断网、或倍控 N100 死机 / video-agent 服务异常退出**（恢复前暂无法检测单个摄像头状态）。`,
        occurredAtUtc: nowIso,
        details: [
          {
            label: "失联时长",
            value: Number.isFinite(siteOfflineSec) ? formatDurationSec(siteOfflineSec) : "从未上报心跳",
          },
          {
            label: "最后心跳",
            value: latestSiteSeenIso ? formatBeijingTime(latestSiteSeenIso) : "无记录",
          },
          { label: "受影响机位", value: `${siteCams.length} 路全部失联` },
        ],
      }),
      resolvedPayload: () => ({
        alertKey: siteKey,
        siteId,
        severity: "resolved",
        title: `✅ 边缘主机(N100)已恢复在线：${siteId}`,
        summary: `基地「${siteId}」边缘工控机 N100 已重新恢复心跳与网络连接。`,
        occurredAtUtc: nowIso,
        details: [{ label: "恢复时间", value: formatBeijingTime(nowIso) }],
      }),
    });

    if (siteEval.action !== "none") {
      if (siteEval.action === "resolved") report.resolved += 1;
      else report.triggered += 1;
      report.notificationsSent += siteEval.channels.filter((c) => c.ok).length;
      report.results.push({ alertKey: siteKey, action: siteEval.action, channels: siteEval.channels });
    }
  }

  for (const cam of cameras) {
    const siteAllOffline = siteOfflineMap.get(cam.site_id) ?? false;
    const lastSeenMs = cam.last_seen_at ? Date.parse(cam.last_seen_at) : 0;
    const offlineSec = lastSeenMs > 0 ? Math.max(0, (nowMs - lastSeenMs) / 1000) : Number.POSITIVE_INFINITY;
    const heartbeatExpired = !lastSeenMs || offlineSec > heartbeatTimeoutSec;
    const reportedOffline = cam.online_status === "offline";
    const reportedDegraded = cam.online_status === "degraded";

    if (heartbeatExpired && cam.online_status !== "offline") {
      await env.VIDEO_DB.prepare(
        `UPDATE cameras SET online_status = 'offline', updated_at = ?1 WHERE cam_id = ?2`,
      )
        .bind(nowIso, cam.cam_id)
        .run();
    }

    const isCamProblem = !siteAllOffline && (heartbeatExpired || reportedOffline || reportedDegraded);
    const offlineKey = `camera_offline:${cam.site_id}:${cam.cam_id}`;
    const offlineEval = await evaluateAlertCondition(env, {
      alertKey: offlineKey,
      siteId: cam.site_id,
      camId: cam.cam_id,
      camName: cam.name,
      alertType: "camera_offline",
      isFiring: isCamProblem,
      cooldownSec,
      nowIso,
      nowMs,
      firingPayload: () => {
        if (reportedOffline && !heartbeatExpired) {
          return {
            alertKey: offlineKey,
            siteId: cam.site_id,
            camId: cam.cam_id,
            camName: cam.name,
            severity: "critical",
            title: `🚨 摄像头离线（网线/电源异常）：${cam.name}`,
            summary: `**N100 工控机与现场宽带正常在线**，但无法连接摄像头「${cam.name}」（${cam.ip_address}:554 端口不可达）。\n可能原因：**该摄像头断电、PoE 网线松动/损坏，或摄像头设备死机**。`,
            occurredAtUtc: nowIso,
            details: [
              { label: "摄像头 IP", value: cam.ip_address },
              { label: "工控机状态", value: "N100 在线正常" },
              { label: "检测方式", value: "RTSP 554 端口不可达" },
            ],
          };
        }
        if (reportedDegraded && !heartbeatExpired) {
          return {
            alertKey: offlineKey,
            siteId: cam.site_id,
            camId: cam.cam_id,
            camName: cam.name,
            severity: "warning",
            title: `⚠️ 摄像头流异常（拉流/解码失败）：${cam.name}`,
            summary: `**N100 在线且摄像头 ${cam.ip_address}:554 端口可通**，但连续抓拍视频帧失败。\n可能原因：**摄像头 RTSP 服务异常、密码变更或画面黑屏/灰屏**。`,
            occurredAtUtc: nowIso,
            details: [
              { label: "摄像头 IP", value: cam.ip_address },
              { label: "工控机状态", value: "N100 在线正常" },
            ],
          };
        }
        return {
          alertKey: offlineKey,
          siteId: cam.site_id,
          camId: cam.cam_id,
          camName: cam.name,
          severity: "critical",
          title: `🚨 监控机位失联：${cam.name}`,
          summary: `其他机位正常，但机位「${cam.name}」心跳已超时（可能配置未包含在 N100 激活列表中）。`,
          occurredAtUtc: nowIso,
          details: [
            {
              label: "失联时长",
              value: Number.isFinite(offlineSec) ? formatDurationSec(offlineSec) : "从未上报心跳",
            },
            {
              label: "最后在线",
              value: cam.last_seen_at ? formatBeijingTime(cam.last_seen_at) : "无记录",
            },
            { label: "告警阈值", value: `${formatDurationSec(heartbeatTimeoutSec)}无心跳` },
          ],
        };
      },
      resolvedPayload: () => ({
        alertKey: offlineKey,
        siteId: cam.site_id,
        camId: cam.cam_id,
        camName: cam.name,
        severity: "resolved",
        title: `✅ 摄像头已恢复正常：${cam.name}`,
        summary: `机位「${cam.name}」（${cam.ip_address}）已重新恢复在线与正常拉流。`,
        occurredAtUtc: nowIso,
        details: [{ label: "恢复时间", value: formatBeijingTime(nowIso) }],
      }),
    });

    if (offlineEval.action !== "none") {
      if (offlineEval.action === "resolved") report.resolved += 1;
      else report.triggered += 1;
      report.notificationsSent += offlineEval.channels.filter((c) => c.ok).length;
      report.results.push({ alertKey: offlineKey, action: offlineEval.action, channels: offlineEval.channels });
    }

    const latestSnap = await env.VIDEO_DB.prepare(
      `SELECT captured_at FROM snapshots WHERE site_id = ?1 AND cam_id = ?2 ORDER BY captured_at DESC LIMIT 1`,
    )
      .bind(cam.site_id, cam.cam_id)
      .first<{ captured_at: string }>();

    const snapMs = latestSnap?.captured_at ? Date.parse(latestSnap.captured_at) : 0;
    const snapAgeSec = snapMs > 0 ? Math.max(0, (nowMs - snapMs) / 1000) : Number.POSITIVE_INFINITY;
    const isSnapshotStale =
      !siteAllOffline && !heartbeatExpired && !reportedOffline && !reportedDegraded && snapMs > 0 && snapAgeSec > snapshotStaleSec;

    const snapKey = `snapshot_stale:${cam.site_id}:${cam.cam_id}`;
    const snapEval = await evaluateAlertCondition(env, {
      alertKey: snapKey,
      siteId: cam.site_id,
      camId: cam.cam_id,
      camName: cam.name,
      alertType: "snapshot_stale",
      isFiring: isSnapshotStale,
      cooldownSec,
      nowIso,
      nowMs,
      firingPayload: () => ({
        alertKey: snapKey,
        siteId: cam.site_id,
        camId: cam.cam_id,
        camName: cam.name,
        severity: "warning",
        title: `⚠️ 画面抓拍停滞：${cam.name}`,
        summary: `工控机在线，但机位「${cam.name}」已超过 ${formatDurationSec(snapAgeSec)} 未上传新画面（可能摄像头断流或连续灰屏被过滤）。`,
        occurredAtUtc: nowIso,
        details: [
          {
            label: "最后画面",
            value: latestSnap?.captured_at ? formatBeijingTime(latestSnap.captured_at) : "无记录",
          },
          { label: "告警阈值", value: `${formatDurationSec(snapshotStaleSec)}无新画面` },
        ],
      }),
      resolvedPayload: () => ({
        alertKey: snapKey,
        siteId: cam.site_id,
        camId: cam.cam_id,
        camName: cam.name,
        severity: "resolved",
        title: `✅ 画面抓拍已恢复：${cam.name}`,
        summary: `机位「${cam.name}」已恢复正常快照上传。`,
        occurredAtUtc: nowIso,
      }),
    });

    if (snapEval.action !== "none") {
      if (snapEval.action === "resolved") report.resolved += 1;
      else report.triggered += 1;
      report.notificationsSent += snapEval.channels.filter((c) => c.ok).length;
      report.results.push({ alertKey: snapKey, action: snapEval.action, channels: snapEval.channels });
    }
  }

  return report;
}

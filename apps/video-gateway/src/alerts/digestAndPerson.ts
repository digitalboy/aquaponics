import { type CameraRow, type Env, nowIsoUtc, resolveSecret } from "../types";
import {
  type AlertImageItem,
  type AlertPayload,
  type ChannelResult,
  DEFAULT_COOLDOWN_SEC,
  fetchFeishuTenantToken,
  hasFeishuTarget,
  parsePositiveInt,
  sendEmailAlert,
  sendFeishuAlert,
  sendGenericWebhook,
  uploadImageToFeishu,
} from "./channels";
import { getAlertState, upsertAlertState } from "./healthCheck";

export interface FeishuDigestResult {
  sent: boolean;
  skippedReason?: string;
  imagesCount: number;
  channel?: ChannelResult;
}

/**
 * 定时向飞书群发送带实拍图片的监控简报（仅推送飞书，不发邮件）
 * 需配置 FEISHU_APP_ID + FEISHU_APP_SECRET，以及 FEISHU_CHAT_ID 或 FEISHU_WEBHOOK_URL
 */
export async function runPeriodicFeishuDigest(
  env: Env,
  force = false,
): Promise<FeishuDigestResult> {
  const appId = env.FEISHU_APP_ID?.trim();
  const appSecret = await resolveSecret(env.FEISHU_APP_SECRET);
  if (!appId || !appSecret || !hasFeishuTarget(env)) {
    return {
      sent: false,
      skippedReason: "FEISHU_APP_ID/FEISHU_APP_SECRET or target (FEISHU_CHAT_ID / FEISHU_WEBHOOK_URL) not configured",
      imagesCount: 0,
    };
  }

  const nowIso = nowIsoUtc();
  const nowMs = Date.parse(nowIso);
  const siteId = env.DEFAULT_SITE_ID || "guangming-01";
  const digestIntervalSec = parsePositiveInt(env.DIGEST_INTERVAL_SEC, DEFAULT_COOLDOWN_SEC);
  const digestKey = `feishu_digest:${siteId}`;

  if (!force) {
    const prev = await getAlertState(env.VIDEO_DB, digestKey);
    const lastMs = prev?.last_notified_at ? Date.parse(prev.last_notified_at) : 0;
    if (lastMs > 0 && nowMs - lastMs < digestIntervalSec * 1000) {
      return {
        sent: false,
        skippedReason: `cooldown active (${Math.round((nowMs - lastMs) / 1000)}s < ${digestIntervalSec}s)`,
        imagesCount: 0,
      };
    }
  }

  const camerasRes = await env.VIDEO_DB.prepare(
    `SELECT cam_id, site_id, name, online_status, last_seen_at
     FROM cameras
     WHERE site_id = ?1 AND stream_mode != 'disabled'
     ORDER BY cam_id ASC`,
  )
    .bind(siteId)
    .all<Pick<CameraRow, "cam_id" | "site_id" | "name" | "online_status" | "last_seen_at">>();

  const cameras = camerasRes.results ?? [];
  if (cameras.length === 0) {
    return { sent: false, skippedReason: "no active cameras", imagesCount: 0 };
  }

  const tenantToken = await fetchFeishuTenantToken(appId, appSecret);
  const images: AlertImageItem[] = [];
  const statusLines: Array<{ label: string; value: string }> = [];

  const bjtDate = new Date(nowMs + 8 * 3600 * 1000);
  const bjtMinutes = bjtDate.getUTCHours() * 60 + bjtDate.getUTCMinutes();
  const isDaytimeWorkWindow = bjtMinutes >= 390 && bjtMinutes < 1110;

  let cardTitle = "📸 国数AI农业 · 现场实时画面简报";
  let cardSummary = "";

  if (isDaytimeWorkWindow) {
    const sinceIso = new Date(nowMs - Math.max(digestIntervalSec, 3900) * 1000).toISOString();
    let activeWorkCams = 0;

    for (const cam of cameras) {
      const res = await env.VIDEO_DB.prepare(
        `SELECT r2_key, captured_at, size_bytes, person_count
         FROM snapshots
         WHERE site_id = ?1 AND cam_id = ?2 AND captured_at >= ?3 AND person_count > 0
         ORDER BY captured_at ASC`,
      )
        .bind(cam.site_id, cam.cam_id, sinceIso)
        .all<{ r2_key: string; captured_at: string; size_bytes: number; person_count: number }>();

      const rows = res.results ?? [];
      if (rows.length === 0) continue;

      const picked = [rows[0]];
      const lastRow = rows[rows.length - 1];
      if (rows.length > 1 && Date.parse(lastRow.captured_at) - Date.parse(rows[0].captured_at) >= 5 * 60 * 1000) {
        picked.push(lastRow);
      }

      let uploadedForCam = 0;
      for (const snap of picked) {
        const r2Obj = await env.VIDEO_R2.get(snap.r2_key);
        if (!r2Obj) continue;
        const bytes = await r2Obj.arrayBuffer();
        const imageKey = await uploadImageToFeishu(tenantToken, bytes, `${cam.cam_id}.jpg`);
        images.push({
          label: cam.name,
          imageKey,
          capturedAtUtc: snap.captured_at,
        });
        uploadedForCam += 1;
      }
      if (uploadedForCam > 0) activeWorkCams += 1;
    }

    if (images.length > 0) {
      cardTitle = "👷 国数AI农业 · 白天作业简报 (光明 B3)";
      cardSummary = `过去 1 小时共有 ${activeWorkCams} 路机位记录到现场作业（每路精选最多 2 帧）。`;
    } else {
      const fallbackCam = cameras.find((c) => c.cam_id === "B3-CAM-FISH-PAN-01") ?? cameras[0];
      const snap = await env.VIDEO_DB.prepare(
        `SELECT r2_key, captured_at, size_bytes
         FROM snapshots
         WHERE site_id = ?1 AND cam_id = ?2
         ORDER BY captured_at DESC
         LIMIT 1`,
      )
        .bind(fallbackCam.site_id, fallbackCam.cam_id)
        .first<{ r2_key: string; captured_at: string; size_bytes: number }>();

      if (snap) {
        const r2Obj = await env.VIDEO_R2.get(snap.r2_key);
        if (r2Obj) {
          const bytes = await r2Obj.arrayBuffer();
          const imageKey = await uploadImageToFeishu(tenantToken, bytes, `${fallbackCam.cam_id}.jpg`);
          images.push({
            label: fallbackCam.name,
            imageKey,
            capturedAtUtc: snap.captured_at,
          });
        }
      }
      cardTitle = "👷 国数AI农业 · 白天作业简报 (光明 B3)";
      cardSummary = "过去 1 小时各作业区未检测到人员活动，以下为现场最新实景。";
    }
  } else {
    for (const cam of cameras) {
      const snap = await env.VIDEO_DB.prepare(
        `SELECT r2_key, captured_at, size_bytes
         FROM snapshots
         WHERE site_id = ?1 AND cam_id = ?2
         ORDER BY captured_at DESC
         LIMIT 1`,
      )
        .bind(cam.site_id, cam.cam_id)
        .first<{ r2_key: string; captured_at: string; size_bytes: number }>();

      if (!snap) {
        statusLines.push({ label: cam.name, value: "暂无快照" });
        continue;
      }

      const r2Obj = await env.VIDEO_R2.get(snap.r2_key);
      if (!r2Obj) {
        statusLines.push({ label: cam.name, value: "快照文件缺失" });
        continue;
      }

      const bytes = await r2Obj.arrayBuffer();
      const imageKey = await uploadImageToFeishu(tenantToken, bytes, `${cam.cam_id}.jpg`);
      images.push({
        label: cam.name,
        imageKey,
        capturedAtUtc: snap.captured_at,
      });
    }
    cardSummary = `为您同步 ${images.length} 路监控机位最新实拍画面（每 ${Math.round(digestIntervalSec / 60)} 分钟自动推送）。`;
  }

  if (images.length === 0) {
    return { sent: false, skippedReason: "no snapshot images available in R2", imagesCount: 0 };
  }

  const channel = await sendFeishuAlert(env, {
    alertKey: digestKey,
    siteId,
    severity: "resolved",
    title: cardTitle,
    summary: cardSummary,
    occurredAtUtc: nowIso,
    hideOccurredAt: true,
    hideImageCaption: true,
    details: statusLines,
    images,
  });

  if (channel.ok) {
    await upsertAlertState(env.VIDEO_DB, {
      alertKey: digestKey,
      siteId,
      alertType: "feishu_digest",
      status: "ok",
      lastTriggeredAt: nowIso,
      lastNotifiedAt: nowIso,
      lastResolvedAt: nowIso,
      lastMessage: `sent ${images.length} images`,
      updatedAt: nowIso,
    });
  }

  return {
    sent: channel.ok,
    imagesCount: images.length,
    channel,
  };
}

export interface PersonAlertFrame {
  label: string;
  r2Key: string;
  capturedAtUtc: string;
}

export interface PersonAlertInput {
  eventId: string;
  siteId: string;
  camId: string;
  camName: string;
  r2Key: string;
  detectedAtUtc: string;
  personCount: number;
  maxConfidence: number;
  scheduleNote?: string;
  frames?: PersonAlertFrame[];
  recognizedNames?: string[];
  faceSimilarity?: number;
}

/**
 * 处理边缘 N100 上报的夜间人形检测事件：
 * - 若匹配到本地人脸底库：飞书推送蓝色熟人识别卡片（直接标出姓名），不发警告邮件
 * - 若未匹配到已知人脸：飞书推送红色未知人员告警卡片 + 发送告警邮件
 */
export async function handlePersonDetectionAlert(
  env: Env,
  input: PersonAlertInput,
): Promise<ChannelResult[]> {
  const images: AlertImageItem[] = [];
  const appId = env.FEISHU_APP_ID?.trim();
  const appSecret = await resolveSecret(env.FEISHU_APP_SECRET);
  const frameList: PersonAlertFrame[] =
    input.frames && input.frames.length > 0
      ? input.frames.slice(0, 3)
      : [{ label: `${input.camName} · 现场抓拍`, r2Key: input.r2Key, capturedAtUtc: input.detectedAtUtc }];

  if (appId && appSecret && hasFeishuTarget(env)) {
    try {
      const token = await fetchFeishuTenantToken(appId, appSecret);
      for (let i = 0; i < frameList.length; i += 1) {
        const frame = frameList[i]!;
        const obj = await env.VIDEO_R2.get(frame.r2Key);
        if (!obj) continue;
        const bytes = await obj.arrayBuffer();
        const imageKey = await uploadImageToFeishu(token, bytes, `${input.eventId}-${i + 1}.jpg`);
        images.push({
          label: `${input.camName} · ${frame.label}`,
          imageKey,
          capturedAtUtc: frame.capturedAtUtc,
        });
      }
    } catch (err) {
      console.warn("Person alert image upload to Feishu failed:", err);
    }
  }

  const confidencePct = `${Math.round(input.maxConfidence * 100)}%`;
  const knownNames = (input.recognizedNames ?? []).filter(Boolean);
  const isKnown = knownNames.length > 0;
  const simPct = input.faceSimilarity ? `${Math.round(input.faceSimilarity * 100)}%` : undefined;

  const basePayload: AlertPayload = isKnown
    ? {
        alertKey: `person_alert:${input.eventId}`,
        siteId: input.siteId,
        camId: input.camId,
        camName: input.camName,
        severity: "info",
        title: `👋 夜间识别到熟人：${knownNames.join("、")}（${input.camName}）`,
        summary: `夜间在「${input.camName}」画面中识别到已登记人员：**${knownNames.join("、")}**${simPct ? `（人脸相似度 ${simPct}）` : ""}。`,
        occurredAtUtc: input.detectedAtUtc,
        details: [
          { label: "识别身份", value: knownNames.join("、") },
          ...(simPct ? [{ label: "人脸相似度", value: simPct }] : []),
          { label: "人体置信度", value: confidencePct },
          ...(input.scheduleNote ? [{ label: "布防时段", value: input.scheduleNote }] : []),
        ],
      }
    : {
        alertKey: `person_alert:${input.eventId}`,
        siteId: input.siteId,
        camId: input.camId,
        camName: input.camName,
        severity: "critical",
        title: `🚨 夜间未知人员告警：${input.camName}`,
        summary: `夜间布防期间在「${input.camName}」画面中检测到 ${input.personCount} 名未知人员（最高置信度 ${confidencePct}）。`,
        occurredAtUtc: input.detectedAtUtc,
        details: [
          { label: "检测人数", value: `${input.personCount} 人` },
          { label: "最高置信度", value: confidencePct },
          ...(input.scheduleNote ? [{ label: "布防时段", value: input.scheduleNote }] : []),
        ],
      };

  if (isKnown) {
    return Promise.all([
      sendFeishuAlert(env, { ...basePayload, images }),
      sendGenericWebhook(env, basePayload),
    ]);
  }

  return Promise.all([
    sendFeishuAlert(env, { ...basePayload, images }),
    sendEmailAlert(env, basePayload),
    sendGenericWebhook(env, basePayload),
  ]);
}

export interface FaceSightingAlertInput {
  sightingId: string;
  siteId: string;
  camId: string;
  camName: string;
  personName: string | null;
  similarity: number;
  isKnown: boolean;
  eventKind: "sighting" | "gate_access" | "night_alert";
  gateAction: "none" | "grant" | "deny";
  r2Key: string | null;
  detectedAtUtc: string;
}

/**
 * 全天候人脸识别即时飞书卡片通知：
 * - 已知人员（如张扬）：推送蓝色熟人识别/门禁放行卡片（附现场抓拍图）
 * - 陌生人脸：推送橙色陌生人脸提醒卡片（附现场抓拍图）
 */
export async function handleFaceSightingAlert(
  env: Env,
  input: FaceSightingAlertInput,
): Promise<ChannelResult[]> {
  if (!hasFeishuTarget(env)) {
    return [];
  }

  const images: AlertImageItem[] = [];
  const appId = env.FEISHU_APP_ID?.trim();
  const appSecret = await resolveSecret(env.FEISHU_APP_SECRET);
  if (input.r2Key && appId && appSecret) {
    try {
      const obj = await env.VIDEO_R2.get(input.r2Key);
      if (obj) {
        const token = await fetchFeishuTenantToken(appId, appSecret);
        const bytes = await obj.arrayBuffer();
        const imageKey = await uploadImageToFeishu(token, bytes, `${input.sightingId}.jpg`);
        images.push({
          label: `${input.camName} · 人脸抓拍`,
          imageKey,
          capturedAtUtc: input.detectedAtUtc,
        });
      }
    } catch (err) {
      console.warn("Face sighting image upload to Feishu failed:", err);
    }
  }

  const simPct = `${Math.round(input.similarity * 100)}%`;
  const isGate = input.eventKind === "gate_access";

  const payload: AlertPayload = input.isKnown && input.personName
    ? {
        alertKey: `face_sighting:${input.sightingId}`,
        siteId: input.siteId,
        camId: input.camId,
        camName: input.camName,
        severity: "info",
        title: isGate
          ? `🚪 门禁识别放行：${input.personName}（${input.camName}）`
          : `👤 识别到员工：${input.personName}（${input.camName}）`,
        summary: isGate
          ? `在「${input.camName}」门禁机位识别到 **${input.personName}**（相似度 ${simPct}），已触发放行记录。`
          : `在「${input.camName}」画面中识别到 **${input.personName}**（相似度 ${simPct}），已记入行动轨迹与考勤流水。`,
        occurredAtUtc: input.detectedAtUtc,
        details: [
          { label: "识别身份", value: input.personName },
          { label: "人脸相似度", value: simPct },
          { label: "所在位置", value: input.camName },
          { label: "事件类型", value: isGate ? "正门门禁识别" : "轨迹 / 考勤识别" },
        ],
        images,
      }
    : {
        alertKey: `face_sighting:${input.sightingId}`,
        siteId: input.siteId,
        camId: input.camId,
        camName: input.camName,
        severity: "warning",
        title: isGate
          ? `⚠️ 门禁检测到陌生人脸（${input.camName}）`
          : `⚠️ 检测到陌生人脸（${input.camName}）`,
        summary: `在「${input.camName}」画面中检测到未登记的陌生人脸（最高底库相似度 ${simPct}），请注意核实。`,
        occurredAtUtc: input.detectedAtUtc,
        details: [
          { label: "识别结果", value: "陌生人脸（未登记）" },
          { label: "最高匹配分", value: simPct },
          { label: "所在位置", value: input.camName },
          { label: "事件类型", value: isGate ? "正门门禁拦截" : "全天候人脸巡检" },
        ],
        images,
      };

  return [await sendFeishuAlert(env, payload)];
}

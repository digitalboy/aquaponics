import { type Env, resolveSecret } from "../types";

export type AlertSeverity = "critical" | "warning" | "resolved" | "info";

export interface AlertImageItem {
  label: string;
  imageKey: string;
  capturedAtUtc?: string;
}

export interface AlertPayload {
  alertKey: string;
  siteId: string;
  camId?: string;
  camName?: string;
  severity: AlertSeverity;
  title: string;
  summary: string;
  occurredAtUtc: string;
  hideOccurredAt?: boolean;
  hideImageCaption?: boolean;
  details?: Array<{ label: string; value: string }>;
  images?: AlertImageItem[];
}

export interface ChannelResult {
  channel: "email" | "feishu" | "webhook";
  ok: boolean;
  skipped?: boolean;
  detail: string;
}

export const DEFAULT_COOLDOWN_SEC = 1800;
const DASHBOARD_URL = "https://video.guoshu.dev";

export function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** 将 ISO UTC 时间格式化为北京时间 (UTC+8) 便于告警阅读 */
export function formatBeijingTime(isoUtc: string): string {
  const ms = Date.parse(isoUtc);
  if (Number.isNaN(ms)) return isoUtc;
  const cst = new Date(ms + 8 * 3600 * 1000);
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${cst.getUTCFullYear()}-${pad(cst.getUTCMonth() + 1)}-${pad(cst.getUTCDate())} ${pad(cst.getUTCHours())}:${pad(cst.getUTCMinutes())}:${pad(cst.getUTCSeconds())} (北京时间)`;
}

export function formatDurationSec(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} 秒`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins} 分钟`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours} 小时 ${remMins} 分钟` : `${hours} 小时`;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 飞书自定义机器人签名校验 (key = `${timestamp}\n${secret}`, message = "") */
async function signFeishuWebhook(secret: string, timestampSec: string): Promise<string> {
  const keyData = new TextEncoder().encode(`${timestampSec}\n${secret}`);
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyData,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, new Uint8Array(0));
  const bytes = new Uint8Array(sig);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function feishuTemplateBySeverity(severity: AlertSeverity): string {
  if (severity === "critical") return "red";
  if (severity === "warning") return "orange";
  if (severity === "resolved") return "green";
  return "blue";
}

/** 获取飞书自建应用 tenant_access_token */
export async function fetchFeishuTenantToken(appId: string, appSecret: string): Promise<string> {
  const res = await fetch("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
  });
  const data = (await res.json()) as {
    code?: number;
    msg?: string;
    tenant_access_token?: string;
  };
  if (!res.ok || data.code !== 0 || !data.tenant_access_token) {
    throw new Error(`Feishu token error (${data.code ?? res.status}): ${data.msg ?? "unknown"}`);
  }
  return data.tenant_access_token;
}

/** 调用 POST /open-apis/im/v1/images 上传图片换取 image_key */
export async function uploadImageToFeishu(
  tenantToken: string,
  imageBytes: ArrayBuffer,
  filename: string,
): Promise<string> {
  const form = new FormData();
  form.append("image_type", "message");
  form.append("image", new Blob([imageBytes], { type: "image/jpeg" }), filename);

  const res = await fetch("https://open.feishu.cn/open-apis/im/v1/images", {
    method: "POST",
    headers: { Authorization: `Bearer ${tenantToken}` },
    body: form,
  });
  const data = (await res.json()) as {
    code?: number;
    msg?: string;
    data?: { image_key?: string };
  };
  if (!res.ok || data.code !== 0 || !data.data?.image_key) {
    throw new Error(`Feishu image upload error (${data.code ?? res.status}): ${data.msg ?? "unknown"}`);
  }
  return data.data.image_key;
}

function hasFeishuAppTarget(env: Env): boolean {
  return Boolean(env.FEISHU_CHAT_ID?.trim() && env.FEISHU_APP_ID?.trim() && env.FEISHU_APP_SECRET);
}

export function hasFeishuTarget(env: Env): boolean {
  return hasFeishuAppTarget(env) || Boolean(env.FEISHU_WEBHOOK_URL?.trim());
}

function parseFeishuPostResult(res: Response, text: string): ChannelResult {
  if (!res.ok) {
    return { channel: "feishu", ok: false, detail: `HTTP ${res.status}: ${text}` };
  }
  try {
    const parsed = JSON.parse(text) as { code?: number; msg?: string; StatusCode?: number };
    const code = parsed.code ?? parsed.StatusCode ?? 0;
    if (code !== 0) {
      return { channel: "feishu", ok: false, detail: `Feishu error ${code}: ${parsed.msg ?? text}` };
    }
  } catch {
    // 非 JSON 忽略
  }
  return { channel: "feishu", ok: true, detail: "sent" };
}

/**
 * 发送飞书交互式卡片：
 * - 优先走企业自建应用机器人（FEISHU_CHAT_ID + FEISHU_APP_ID + FEISHU_APP_SECRET -> im/v1/messages）
 * - 未配置 FEISHU_CHAT_ID 时兼容回退至旧版自定义群机器人 Webhook（FEISHU_WEBHOOK_URL）
 */
export async function sendFeishuAlert(env: Env, payload: AlertPayload): Promise<ChannelResult> {
  const useAppBot = hasFeishuAppTarget(env);
  const webhookUrl = env.FEISHU_WEBHOOK_URL?.trim();
  if (!useAppBot && !webhookUrl) {
    return {
      channel: "feishu",
      ok: false,
      skipped: true,
      detail: "FEISHU_CHAT_ID (with APP_ID/APP_SECRET) or FEISHU_WEBHOOK_URL not configured",
    };
  }

  const lines = [
    `**${payload.summary}**`,
    `- **基地**：${payload.siteId}`,
    ...(payload.camName ? [`- **机位**：${payload.camName} (${payload.camId ?? ""})`] : []),
    ...(!payload.hideOccurredAt ? [`- **时间**：${formatBeijingTime(payload.occurredAtUtc)}`] : []),
    ...(payload.details ?? []).map((d) => `- **${d.label}**：${d.value}`),
  ];

  const elements: Array<Record<string, unknown>> = [
    { tag: "markdown", content: lines.join("\n") },
  ];

  if (payload.images && payload.images.length > 0) {
    for (const img of payload.images) {
      if (!payload.hideImageCaption) {
        elements.push({
          tag: "markdown",
          content: `**${img.label}**${img.capturedAtUtc ? ` · 拍摄于 ${formatBeijingTime(img.capturedAtUtc)}` : ""}`,
        });
      }
      elements.push({
        tag: "img",
        img_key: img.imageKey,
        alt: { tag: "plain_text", content: img.label },
        mode: "fit_horizontal",
        preview: true,
      });
    }
  }

  elements.push({
    tag: "action",
    actions: [
      {
        tag: "button",
        text: { tag: "plain_text", content: "查看实时监控页面" },
        type: "primary",
        url: DASHBOARD_URL,
      },
    ],
  });

  const card = {
    config: { wide_screen_mode: true },
    header: {
      template: feishuTemplateBySeverity(payload.severity),
      title: { tag: "plain_text", content: payload.title },
    },
    elements,
  };

  try {
    if (useAppBot) {
      const appSecret = await resolveSecret(env.FEISHU_APP_SECRET);
      const token = await fetchFeishuTenantToken(
        env.FEISHU_APP_ID!.trim(),
        appSecret,
      );
      const res = await fetch(
        "https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=chat_id",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            receive_id: env.FEISHU_CHAT_ID!.trim(),
            msg_type: "interactive",
            content: JSON.stringify(card),
          }),
        },
      );
      const text = await res.text();
      return parseFeishuPostResult(res, text);
    }

    const body: Record<string, unknown> = {
      msg_type: "interactive",
      card,
    };

    if (env.FEISHU_WEBHOOK_SECRET?.trim()) {
      const timestampSec = String(Math.floor(Date.now() / 1000));
      body.timestamp = timestampSec;
      body.sign = await signFeishuWebhook(env.FEISHU_WEBHOOK_SECRET.trim(), timestampSec);
    }

    const res = await fetch(webhookUrl!, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    return parseFeishuPostResult(res, text);
  } catch (err) {
    return { channel: "feishu", ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

/** 发送通用 JSON Webhook（可选预留） */
export async function sendGenericWebhook(env: Env, payload: AlertPayload): Promise<ChannelResult> {
  const url = env.ALERT_WEBHOOK_URL?.trim();
  if (!url) {
    return { channel: "webhook", ok: false, skipped: true, detail: "ALERT_WEBHOOK_URL not configured" };
  }
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        source: "aquaponics-video-gateway",
        ...payload,
        occurredAtBeijing: formatBeijingTime(payload.occurredAtUtc),
        dashboardUrl: DASHBOARD_URL,
      }),
    });
    return {
      channel: "webhook",
      ok: res.ok,
      detail: res.ok ? "sent" : `HTTP ${res.status}`,
    };
  } catch (err) {
    return { channel: "webhook", ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

/** 通过 Cloudflare Email Service Binding 发送邮件告警 */
export async function sendEmailAlert(env: Env, payload: AlertPayload): Promise<ChannelResult> {
  const to = env.ALERT_EMAIL_TO?.trim();
  if (!env.EMAIL || !to) {
    return { channel: "email", ok: false, skipped: true, detail: "EMAIL binding or ALERT_EMAIL_TO not configured" };
  }
  const fromEmail = env.ALERT_EMAIL_FROM?.trim() || "video-alert@guoshu.dev";
  const bjt = formatBeijingTime(payload.occurredAtUtc);
  const detailLines = (payload.details ?? []).map((d) => `${d.label}: ${d.value}`);

  const text = [
    payload.title,
    "",
    payload.summary,
    `基地: ${payload.siteId}`,
    ...(payload.camName ? [`机位: ${payload.camName} (${payload.camId ?? ""})`] : []),
    `时间: ${bjt} (UTC: ${payload.occurredAtUtc})`,
    ...detailLines,
    "",
    `查看监控: ${DASHBOARD_URL}`,
  ].join("\n");

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e5e7eb; border-radius: 10px;">
      <h2 style="margin: 0 0 12px; color: ${payload.severity === "resolved" ? "#15803d" : "#b91c1c"};">${escapeHtml(payload.title)}</h2>
      <p style="font-size: 15px; color: #111827; margin: 0 0 16px;">${escapeHtml(payload.summary)}</p>
      <table style="width: 100%; border-collapse: collapse; font-size: 14px; color: #374151;">
        <tr><td style="padding: 6px 0; font-weight: 600; width: 110px;">基地</td><td>${escapeHtml(payload.siteId)}</td></tr>
        ${payload.camName ? `<tr><td style="padding: 6px 0; font-weight: 600;">机位</td><td>${escapeHtml(payload.camName)} (${escapeHtml(payload.camId ?? "")})</td></tr>` : ""}
        <tr><td style="padding: 6px 0; font-weight: 600;">发生时间</td><td>${escapeHtml(bjt)}<br><small style="color:#6b7280;">${escapeHtml(payload.occurredAtUtc)}</small></td></tr>
        ${(payload.details ?? []).map((d) => `<tr><td style="padding: 6px 0; font-weight: 600;">${escapeHtml(d.label)}</td><td>${escapeHtml(d.value)}</td></tr>`).join("")}
      </table>
      <div style="margin-top: 20px;">
        <a href="${DASHBOARD_URL}" style="display: inline-block; padding: 10px 18px; background: #059669; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: 600;">打开监控页面</a>
      </div>
    </div>
  `.trim();

  try {
    const result = await env.EMAIL.send({
      from: { email: fromEmail, name: "国数AI农业监控" },
      to,
      subject: `[国数AI农业] ${payload.title}`,
      html,
      text,
    });
    return { channel: "email", ok: true, detail: `messageId=${result.messageId}` };
  } catch (err) {
    return { channel: "email", ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

/** 并发投递至已配置的所有告警通道 */
export async function dispatchAlertNotifications(
  env: Env,
  payload: AlertPayload,
): Promise<ChannelResult[]> {
  return Promise.all([
    sendFeishuAlert(env, payload),
    sendEmailAlert(env, payload),
    sendGenericWebhook(env, payload),
  ]);
}

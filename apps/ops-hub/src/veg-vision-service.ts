import {
  AI_MODEL_PROFILES,
  createGeminiClient,
  extractUsageFromGenerateContent,
  recordAiUsage,
} from "@aquaponics/ai";
import {
  type AuthUser,
  type Env,
  addDaysToDateStr,
  getBeijingDateStr,
  nowIsoUtc,
} from "./types";

interface VegCameraSpec {
  camId: string;
  label: string;
  refKey: string;
  spatialHint: string;
}

const VEG_CAMERAS: VegCameraSpec[] = [
  {
    camId: "B3-CAM-SEEDLING-01",
    label: "育苗花盆区",
    refKey: "veg-refs/B3-CAM-SEEDLING-01.jpg",
    spatialHint:
      "参考图方位：下方为正东、上方为正西、左侧为正南、右侧为正北。区域从东往西依次为：东边散放区、东边第一排至第七排、西边区域。请忽略绿色塑料花盆本身，按“第几排南侧/北侧”汇报出苗密度、新空出的盆或明显枯萎变化。",
  },
  {
    camId: "B3-CAM-HYDRO-PAN-01",
    label: "西北菜池全景（向西）",
    refKey: "veg-refs/B3-CAM-HYDRO-PAN-01.jpg",
    spatialHint:
      "参考图方位：右侧最北边(NORTH)、左侧最南边(SOUTH)、远端向西(WEST)、近端向东(EAST)。从右往左依次为 NW-01 至 NW-10。请严格对照彩色框线和编号，逐条汇报 NW-01~NW-10 的空池变化、新铺浮板或发黄缺苗情况。",
  },
  {
    camId: "B3-CAM-HYDRO-SW-01",
    label: "西南菜池与基质区（向东）",
    refKey: "veg-refs/B3-CAM-HYDRO-SW-01.jpg",
    spatialHint:
      "参考图方位：近端向西、远端向东，左侧正北、右侧正南。主过道左侧为 NW-08~NW-10；主过道右侧由北向南依次为 SW-01(第1条)、SW-02(第2条)、SW-03(第3条)、SW-04(第4条，注：参考图中SW-04标签略偏左，实际位于第3条与最南侧短池之间)、SW-05(第5条最南短池)，最右侧为基质架。请汇报各池新增定植、采收空缺或异常。",
  },
  {
    camId: "B3-CAM-HYDRO-NW-01",
    label: "西北菜池西段补充视角（向东北）",
    refKey: "veg-refs/B3-CAM-HYDRO-NW-01.jpg",
    spatialHint:
      "参考图方位：左下为西方(0m)，右上为东方(35m)。本视角重点补充西段到中段近景：从上往下依次为 NW-06、NW-07、NW-08、NW-09 及右下角 NW-10(带浮板)。上方 NW-01~05 受池壁遮挡由全景机位负责，本机位只需重点汇报 NW-06~NW-10 的西段稀疏缺苗、新压西洋菜或局部黄叶。",
  },
];

/**
 * 踩坑备注：Cloudflare Workers 中对超过 ~64KB 的 Uint8Array 直接调用 String.fromCharCode(...bytes)
 * 会触发 RangeError: Maximum call stack size exceeded，必须按 32KB 分块转换再 btoa。
 */
function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(""));
}

/** 将北京时间 YYYY-MM-DD HH:mm 转成严格 UTC ISO 范围 */
function beijingTimeToUtcIso(dateStr: string, hourBjt: number, minuteBjt: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const utcMs = Date.UTC(y, m - 1, d, hourBjt - 8, minuteBjt, 0, 0);
  return new Date(utcMs).toISOString();
}

async function findNoonSnapshot(
  env: Env,
  camId: string,
  dateStr: string,
): Promise<{ r2Key: string; capturedAt: string } | null> {
  // 优先取北京时间 11:30 ~ 12:30 之间离 12:00 最近的一张
  const winStart = beijingTimeToUtcIso(dateStr, 11, 30);
  const winEnd = beijingTimeToUtcIso(dateStr, 12, 30);
  const noonTarget = beijingTimeToUtcIso(dateStr, 12, 0);
  const noonRow = await env.CORE_DB.prepare(
    `SELECT r2_key, captured_at
     FROM snapshots
     WHERE cam_id = ? AND captured_at >= ? AND captured_at <= ?
     ORDER BY ABS(julianday(captured_at) - julianday(?)) ASC
     LIMIT 1`,
  )
    .bind(camId, winStart, winEnd, noonTarget)
    .first<Record<string, unknown>>();
  if (noonRow?.r2_key) {
    return {
      r2Key: String(noonRow.r2_key),
      capturedAt: String(noonRow.captured_at),
    };
  }

  // 若中午恰好断网，兜底取当天白天 08:30 ~ 17:30 最新的一张
  const dayStart = beijingTimeToUtcIso(dateStr, 8, 30);
  const dayEnd = beijingTimeToUtcIso(dateStr, 17, 30);
  const dayRow = await env.CORE_DB.prepare(
    `SELECT r2_key, captured_at
     FROM snapshots
     WHERE cam_id = ? AND captured_at >= ? AND captured_at <= ?
     ORDER BY captured_at DESC
     LIMIT 1`,
  )
    .bind(camId, dayStart, dayEnd)
    .first<Record<string, unknown>>();
  if (dayRow?.r2_key) {
    return {
      r2Key: String(dayRow.r2_key),
      capturedAt: String(dayRow.captured_at),
    };
  }
  return null;
}

async function fetchR2Base64(env: Env, key: string): Promise<string | null> {
  if (!env.VIDEO_R2) return null;
  const obj = await env.VIDEO_R2.get(key);
  if (!obj) return null;
  const buf = await obj.arrayBuffer();
  return arrayBufferToBase64(buf);
}

export interface CameraVisionResult {
  camId: string;
  label: string;
  todayCapturedAt: string | null;
  prevCapturedAt: string | null;
  reportText: string;
  hasAlert: boolean;
}

export interface VegVisionReportRow {
  id: string;
  siteCode: string;
  reportDate: string;
  prevDate: string;
  status: string;
  summaryMd: string;
  cameraResults: CameraVisionResult[];
  feishuSentAtUtc: string | null;
  feishuStatus: string;
  feishuDetail: string;
  createdAtUtc: string;
  updatedAtUtc: string;
}

async function inspectOneCamera(params: {
  env: Env;
  spec: VegCameraSpec;
  reportDate: string;
  prevDate: string;
  actor: { openId: string; name: string };
}): Promise<CameraVisionResult> {
  const { env, spec, reportDate, prevDate, actor } = params;
  const [todaySnap, prevSnap, refB64] = await Promise.all([
    findNoonSnapshot(env, spec.camId, reportDate),
    findNoonSnapshot(env, spec.camId, prevDate),
    fetchR2Base64(env, spec.refKey),
  ]);

  if (!todaySnap) {
    return {
      camId: spec.camId,
      label: spec.label,
      todayCapturedAt: null,
      prevCapturedAt: prevSnap?.capturedAt ?? null,
      reportText: "今日白天暂无抓拍画面，无法比对。",
      hasAlert: false,
    };
  }

  const [todayB64, prevB64] = await Promise.all([
    fetchR2Base64(env, todaySnap.r2Key),
    prevSnap ? fetchR2Base64(env, prevSnap.r2Key) : Promise.resolve(null),
  ]);

  if (!todayB64) {
    return {
      camId: spec.camId,
      label: spec.label,
      todayCapturedAt: todaySnap.capturedAt,
      prevCapturedAt: prevSnap?.capturedAt ?? null,
      reportText: "今日抓拍图像读取失败，跳过本机位。",
      hasAlert: false,
    };
  }

  const apiKey = await env.GEMINI_API_KEY_SECRET.get();
  const ai = createGeminiClient({
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
    gatewayName: env.AI_GATEWAY_NAME || "beike",
    apiKey,
  });

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  if (refB64) {
    parts.push({ text: "【图1：带编号参考地图】" });
    parts.push({ inlineData: { mimeType: "image/jpeg", data: refB64 } });
  }
  if (prevB64) {
    parts.push({ text: `【对比基准：${prevDate} 实拍原图】` });
    parts.push({ inlineData: { mimeType: "image/jpeg", data: prevB64 } });
  }
  parts.push({ text: `【今日最新：${reportDate} 实拍原图】` });
  parts.push({ inlineData: { mimeType: "image/jpeg", data: todayB64 } });

  const prompt = [
    `你是现代化农业工厂的大棚植物巡检助手，正在查看「${spec.label}」。`,
    `空间指引：${spec.spatialHint}`,
    prevB64
      ? `请严格对照参考图上的编号，对比「${prevDate}」和「${reportDate}」两张实拍图，用通俗简练的中文（不超过140字）输出 3 点：`
      : `当前仅有「${reportDate}」单日画面，请对照参考图上的编号，用通俗简练的中文（不超过120字）输出 2 点：`,
    "1) 目前有哪些池/排在长菜、哪些是空池/空盆；",
    prevB64
      ? "2) 相比昨天有什么真实变化（如新铺浮板、疑似采收变空、明显长密或现场搬动），没变化就直接写“与昨日基本一致，无明显变动”，绝对不要编造；"
      : "2) 整体长势与是否有明显异常；",
    prevB64 ? "3) 是否有大面积发黄、枯萎或异常（无异常就写“未见明显异常”）。" : "",
    "注意：只写肉眼确定看到的，禁止输出任何英文技术词或猜测数字。",
  ]
    .filter(Boolean)
    .join("\n");
  parts.push({ text: prompt });

  const model = AI_MODEL_PROFILES.balanced;
  const started = Date.now();
  const res = await ai.models.generateContent({
    model,
    contents: [{ role: "user", parts }],
  });

  const usage = extractUsageFromGenerateContent(res);
  await recordAiUsage(
    {
      db: env.CORE_DB,
      service: "ops-hub",
      scenario: "veg_vision_daily_digest",
      actorType: actor.openId === "system_cron" ? "system" : "user",
      actorOpenId: actor.openId,
      actorName: actor.name,
    },
    {
      engine: "generate_content",
      model,
      usage,
      status: "ok",
      latencyMs: Date.now() - started,
    },
  );

  const reportText = (res.text ?? "").trim() || "模型未返回有效描述。";
  const hasAlert = /黄|枯萎|死苗|烂|异常(?!：?无|：?未见)|缺水|倒伏/.test(reportText) && !/未见明显异常|无明显异常/.test(reportText);

  return {
    camId: spec.camId,
    label: spec.label,
    todayCapturedAt: todaySnap.capturedAt,
    prevCapturedAt: prevSnap?.capturedAt ?? null,
    reportText,
    hasAlert,
  };
}

async function sendFeishuVegCard(
  webhookUrl: string | undefined,
  reportDate: string,
  prevDate: string,
  summaryMd: string,
  hasAnyAlert: boolean,
): Promise<{ status: "sent" | "skipped" | "error"; detail: string }> {
  const url = webhookUrl?.trim();
  if (!url) {
    return { status: "skipped", detail: "VEG_FEISHU_WEBHOOK_URL 未配置" };
  }
  const cardPayload = {
    msg_type: "interactive",
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: hasAnyAlert ? "orange" : "green",
        title: {
          tag: "plain_text",
          content: `🌱 光明厂区 · 每日蔬菜巡检简报 (${reportDate} vs ${prevDate})`,
        },
      },
      elements: [
        {
          tag: "markdown",
          content: summaryMd,
        },
        {
          tag: "note",
          elements: [
            {
              tag: "plain_text",
              content: "如有新定植、采收或局部病虫害，请顺手在「蔬菜台账 (ops.guoshu.dev/veg)」记一笔。",
            },
          ],
        },
      ],
    },
  };

  try {
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(cardPayload),
    });
    const text = await resp.text();
    if (!resp.ok) {
      return { status: "error", detail: `HTTP ${resp.status}: ${text.slice(0, 180)}` };
    }
    let parsed: { code?: number; msg?: string } | null = null;
    try {
      parsed = JSON.parse(text) as { code?: number; msg?: string };
    } catch {
      parsed = null;
    }
    if (parsed && parsed.code !== undefined && parsed.code !== 0) {
      return { status: "error", detail: `Feishu code=${parsed.code}: ${parsed.msg ?? text}` };
    }
    return { status: "sent", detail: "ok" };
  } catch (err) {
    return { status: "error", detail: err instanceof Error ? err.message : String(err) };
  }
}

export async function runVegVisionDigest(
  env: Env,
  siteCode: string,
  options?: {
    reportDate?: string;
    prevDate?: string;
    actor?: AuthUser;
    sendFeishu?: boolean;
  },
): Promise<VegVisionReportRow> {
  const reportDate = options?.reportDate?.trim() || getBeijingDateStr();
  const prevDate = options?.prevDate?.trim() || addDaysToDateStr(reportDate, -1);
  const actor = options?.actor
    ? { openId: options.actor.openId, name: options.actor.name }
    : { openId: "system_cron", name: "系统定时巡检" };

  const results: CameraVisionResult[] = [];
  for (const spec of VEG_CAMERAS) {
    const item = await inspectOneCamera({ env, spec, reportDate, prevDate, actor });
    results.push(item);
  }

  const hasAnyAlert = results.some((r) => r.hasAlert);
  const summaryMd = results
    .map((r) => `**${r.label}**\n${r.reportText}`)
    .join("\n\n---\n\n");

  const webhookUrl = env.VEG_FEISHU_WEBHOOK_SECRET
    ? await env.VEG_FEISHU_WEBHOOK_SECRET.get().catch(() => "")
    : "";
  const feishuRes =
    options?.sendFeishu === false
      ? { status: "skipped" as const, detail: "skip requested" }
      : await sendFeishuVegCard(
          webhookUrl,
          reportDate,
          prevDate,
          summaryMd,
          hasAnyAlert,
        );

  const now = nowIsoUtc();
  const id = `vvr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const feishuSentAt = feishuRes.status === "sent" ? now : null;

  await env.CORE_DB.prepare(
    `INSERT INTO veg_vision_reports (
       id, site_code, report_date, prev_date, status, summary_md, camera_results_json,
       feishu_sent_at_utc, feishu_status, feishu_detail, created_at_utc, updated_at_utc
     ) VALUES (?, ?, ?, ?, 'ok', ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(site_code, report_date) DO UPDATE SET
       prev_date = excluded.prev_date,
       status = excluded.status,
       summary_md = excluded.summary_md,
       camera_results_json = excluded.camera_results_json,
       feishu_sent_at_utc = COALESCE(excluded.feishu_sent_at_utc, veg_vision_reports.feishu_sent_at_utc),
       feishu_status = excluded.feishu_status,
       feishu_detail = excluded.feishu_detail,
       updated_at_utc = excluded.updated_at_utc`,
  )
    .bind(
      id,
      siteCode,
      reportDate,
      prevDate,
      summaryMd,
      JSON.stringify(results),
      feishuSentAt,
      feishuRes.status,
      feishuRes.detail,
      now,
      now,
    )
    .run();

  const row = await env.CORE_DB.prepare(
    `SELECT * FROM veg_vision_reports WHERE site_code = ? AND report_date = ? LIMIT 1`,
  )
    .bind(siteCode, reportDate)
    .first<Record<string, unknown>>();

  return {
    id: String(row!.id),
    siteCode: String(row!.site_code),
    reportDate: String(row!.report_date),
    prevDate: String(row!.prev_date),
    status: String(row!.status),
    summaryMd: String(row!.summary_md),
    cameraResults: JSON.parse(String(row!.camera_results_json)) as CameraVisionResult[],
    feishuSentAtUtc: row!.feishu_sent_at_utc ? String(row!.feishu_sent_at_utc) : null,
    feishuStatus: String(row!.feishu_status),
    feishuDetail: String(row!.feishu_detail ?? ""),
    createdAtUtc: String(row!.created_at_utc),
    updatedAtUtc: String(row!.updated_at_utc),
  };
}

export async function listVegVisionReports(
  env: Env,
  siteCode: string,
): Promise<VegVisionReportRow[]> {
  const res = await env.CORE_DB.prepare(
    `SELECT * FROM veg_vision_reports WHERE site_code = ? ORDER BY report_date DESC LIMIT 14`,
  )
    .bind(siteCode)
    .all<Record<string, unknown>>();
  return (res.results ?? []).map((row) => ({
    id: String(row.id),
    siteCode: String(row.site_code),
    reportDate: String(row.report_date),
    prevDate: String(row.prev_date),
    status: String(row.status),
    summaryMd: String(row.summary_md),
    cameraResults: JSON.parse(String(row.camera_results_json || "[]")) as CameraVisionResult[],
    feishuSentAtUtc: row.feishu_sent_at_utc ? String(row.feishu_sent_at_utc) : null,
    feishuStatus: String(row.feishu_status),
    feishuDetail: String(row.feishu_detail ?? ""),
    createdAtUtc: String(row.created_at_utc),
    updatedAtUtc: String(row.updated_at_utc),
  }));
}

/**
 * 在 ops-hub 每分钟 scheduled 中调用：北京时间 12:05 ~ 12:25 之间若今日尚未生成，自动跑一次每日蔬菜巡检。
 */
export async function maybeRunScheduledVegVisionDigest(env: Env): Promise<void> {
  const bjt = new Date(Date.now() + 8 * 3600 * 1000);
  const hour = bjt.getUTCHours();
  const minute = bjt.getUTCMinutes();
  if (hour !== 12 || minute < 5 || minute > 25) {
    return;
  }
  const siteCode = env.DEFAULT_SITE_CODE || "GM01";
  const today = bjt.toISOString().slice(0, 10);
  const exists = await env.CORE_DB.prepare(
    `SELECT id FROM veg_vision_reports WHERE site_code = ? AND report_date = ? LIMIT 1`,
  )
    .bind(siteCode, today)
    .first<Record<string, unknown>>();
  if (exists) {
    return;
  }
  await runVegVisionDigest(env, siteCode);
}

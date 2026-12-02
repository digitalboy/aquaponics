import { fetchFeishuTenantToken } from "./feishu";
import { type Env, nowIsoUtc } from "./types";

const GM01_FISH_TABLE_ID = "tblGNDrKwOf3rr1Y";
const GM01_VEG_TABLE_ID = "tblPuMl0SuoH6opr";
const BJT_OFFSET_MS = 8 * 3600 * 1000;

const ALL_FISH_PONDS = [
  "B3-10米小鱼池-1号",
  "B3-10米小鱼池-2号",
  "B3-3米鱼池-1号",
  "B3-3米鱼池-2号",
  "B3-3米鱼池-3号",
  "B3-3米鱼池-4号",
  "B3-3米鱼池-5号",
  "B3-3米鱼池-6号",
];

interface BitableRecord {
  record_id: string;
  fields: Record<string, unknown>;
}

function toBjtDateStr(utcMs: number): string {
  const bjt = new Date(utcMs + BJT_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${bjt.getUTCFullYear()}-${pad(bjt.getUTCMonth() + 1)}-${pad(bjt.getUTCDate())}`;
}

/** 兼容飞书 Bitable 文本 / 富文本数组 / 公式返回值提取纯字符串 */
function extractText(val: unknown): string {
  if (val == null) return "";
  if (typeof val === "string") return val.trim();
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  if (Array.isArray(val)) {
    return val
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "text" in item) {
          return String((item as { text?: unknown }).text ?? "");
        }
        return extractText(item);
      })
      .join("")
      .trim();
  }
  if (typeof val === "object" && "value" in val) {
    return extractText((val as { value?: unknown }).value);
  }
  return "";
}

function extractNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  const s = extractText(val);
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** 将 Bitable 日期字段（毫秒时间戳或日期字符串）归一化为北京时间 YYYY-MM-DD */
function extractBjtDate(val: unknown): string {
  if (typeof val === "number" && Number.isFinite(val)) {
    return toBjtDateStr(val);
  }
  const s = extractText(val);
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (/^\d{13}$/.test(s)) return toBjtDateStr(Number(s));
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? "" : toBjtDateStr(ms);
}

function parseBowlCount(raw: string): number {
  switch (raw) {
    case "1":
      return 1;
    case "1/2":
      return 0.5;
    case "1/3":
      return 1 / 3;
    case "1/4":
      return 0.25;
    default:
      return 0;
  }
}

async function fetchAllRecords(
  token: string,
  baseToken: string,
  tableId: string,
): Promise<BitableRecord[]> {
  const all: BitableRecord[] = [];
  let pageToken = "";

  do {
    const qs = new URLSearchParams({ page_size: "500" });
    if (pageToken) qs.set("page_token", pageToken);
    const url = `https://open.feishu.cn/open-apis/bitable/v1/apps/${baseToken}/tables/${tableId}/records?${qs.toString()}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = (await res.json()) as {
      code?: number;
      msg?: string;
      data?: {
        items?: BitableRecord[];
        has_more?: boolean;
        page_token?: string;
      };
    };
    if (!res.ok || data.code !== 0) {
      throw new Error(`Feishu bitable error (${data.code ?? res.status}): ${data.msg ?? "unknown"}`);
    }
    if (data.data?.items) {
      all.push(...data.data.items);
    }
    pageToken = data.data?.has_more && data.data.page_token ? data.data.page_token : "";
  } while (pageToken);

  return all;
}

function buildFishSummaryLines(records: BitableRecord[], targetDate: string): string[] {
  const todayRows = records.filter((r) => extractBjtDate(r.fields["业务日期"]) === targetDate);
  if (todayRows.length === 0) {
    return ["• 今日暂无鱼池巡检记录（早/晚班 0/8 池）"];
  }

  const amSet = new Set<string>();
  const pmSet = new Set<string>();
  let totalDeaths = 0;
  const deathNotes: string[] = [];
  const phs: number[] = [];
  const temps: number[] = [];
  let totalBowls = 0;
  const fishNotes: string[] = [];

  for (const r of todayRows) {
    const pond = extractText(r.fields["鱼池名称"]) || "未命名鱼池";
    const shift = extractText(r.fields["归属班次"]);
    if (shift === "早班") amSet.add(pond);
    if (shift === "晚班") pmSet.add(pond);

    const deaths = extractNumber(r.fields["死亡数量"]) ?? 0;
    if (deaths > 0) {
      totalDeaths += deaths;
      deathNotes.push(`${pond} ${deaths}条`);
    }

    const ph = extractNumber(r.fields["pH值"]);
    if (ph !== null) phs.push(ph);

    const temp = extractNumber(r.fields["水温(℃)"]);
    if (temp !== null) temps.push(temp);

    const feedStr = extractText(r.fields["鱼粮用量(碗)"]);
    totalBowls += parseBowlCount(feedStr);

    const note = extractText(r.fields["巡检流水备注"]);
    if (note) {
      fishNotes.push(`  - ${pond}${shift ? `(${shift})` : ""}：${note}`);
    }
  }

  const missingAm = ALL_FISH_PONDS.filter((p) => !amSet.has(p));
  const missingPm = ALL_FISH_PONDS.filter((p) => !pmSet.has(p));

  const lines: string[] = [
    `• **巡检进度**：早班 ${amSet.size}/8 池、晚班 ${pmSet.size}/8 池`,
  ];
  if (missingAm.length > 0 && missingAm.length < ALL_FISH_PONDS.length) {
    lines.push(`• **早班漏填**：${missingAm.join("、")}`);
  }
  if (missingPm.length > 0 && missingPm.length < ALL_FISH_PONDS.length) {
    lines.push(`• **晚班漏填**：${missingPm.join("、")}`);
  }

  lines.push(
    totalDeaths > 0
      ? `• **死鱼情况**：累计 **${totalDeaths} 条**（${deathNotes.join("、")}）`
      : "• **死鱼情况**：全池零死亡",
  );

  const phStr =
    phs.length > 0 ? `${Math.min(...phs).toFixed(2)} ~ ${Math.max(...phs).toFixed(2)}` : "暂无";
  const tempStr =
    temps.length > 0 ? `${Math.min(...temps).toFixed(1)} ~ ${Math.max(...temps).toFixed(1)}℃` : "暂无";
  lines.push(`• **水质与投喂**：pH ${phStr} ｜ 水温 ${tempStr} ｜ 总投喂 ${totalBowls.toFixed(2)} 碗`);

  if (fishNotes.length > 0) {
    lines.push("• **鱼池备注**：", ...fishNotes);
  }
  return lines;
}

interface ResolvedVegBed {
  bed: string;
  date: string;
  updatedAt: number;
  v1: string;
  q1: number | null;
  harvest1: number | null;
  hasSecond: string;
  v2: string;
  q2: number | null;
  harvest2: number | null;
  note: string;
  linkIds: string[];
}

function extractLinkIds(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  const ids: string[] = [];
  for (const item of val) {
    if (typeof item === "string" && item.startsWith("rec")) {
      ids.push(item);
    } else if (item && typeof item === "object") {
      if ("link_record_ids" in item && Array.isArray((item as { link_record_ids?: unknown }).link_record_ids)) {
        for (const id of (item as { link_record_ids: unknown[] }).link_record_ids) {
          if (typeof id === "string") ids.push(id);
        }
      } else if ("id" in item && typeof (item as { id?: unknown }).id === "string") {
        ids.push((item as { id: string }).id);
      }
    }
  }
  return ids;
}

function extractTimestampMs(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  const s = extractText(val);
  if (!s) return null;
  if (/^\d{13}$/.test(s)) return Number(s);
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * 按菜池聚合截至 targetDate（含）的最新有效状态，若当日记录留空品种/数量则自动向前继承历史最近值
 */
function resolveVegBedStates(records: BitableRecord[], targetDate: string): Map<string, ResolvedVegBed> {
  const byBedRows = new Map<string, Array<{ date: string; updatedAt: number; fields: Record<string, unknown> }>>();

  for (const r of records) {
    const bed = extractText(r.fields["菜池名称"]);
    if (!bed) continue;
    const date = extractBjtDate(r.fields["业务日期"]);
    if (!date || date > targetDate) continue;
    const updatedAt = extractNumber(r.fields["最后更新时间"]) ?? 0;
    const list = byBedRows.get(bed) ?? [];
    list.push({ date, updatedAt, fields: r.fields });
    byBedRows.set(bed, list);
  }

  const resolved = new Map<string, ResolvedVegBed>();
  for (const [bed, rows] of byBedRows.entries()) {
    rows.sort((a, b) => (a.date !== b.date ? b.date.localeCompare(a.date) : b.updatedAt - a.updatedAt));
    const latest = rows[0]!;
    let v1 = extractText(latest.fields["蔬菜种类"]);
    let q1 = extractNumber(latest.fields["数量"]);
    let harvest1 = extractTimestampMs(latest.fields["预计采收日期"]);
    let hasSecond = extractText(latest.fields["是否有第2种蔬菜"]);
    let v2 = extractText(latest.fields["蔬菜种类2"]);
    let q2 = extractNumber(latest.fields["数量2"]);
    let harvest2 = extractTimestampMs(latest.fields["预计采收日期2"]);
    const linkIds = extractLinkIds(latest.fields["菜池"]);

    // 若当天只写了备注未填数量/品种，向历史记录继承最近一次非空数据
    for (let i = 1; i < rows.length && (!v1 || q1 === null); i++) {
      const hist = rows[i]!;
      if (!v1) v1 = extractText(hist.fields["蔬菜种类"]);
      if (q1 === null) q1 = extractNumber(hist.fields["数量"]);
      if (harvest1 === null) harvest1 = extractTimestampMs(hist.fields["预计采收日期"]);
      if (!hasSecond) hasSecond = extractText(hist.fields["是否有第2种蔬菜"]);
      if (!v2) v2 = extractText(hist.fields["蔬菜种类2"]);
      if (q2 === null) q2 = extractNumber(hist.fields["数量2"]);
      if (harvest2 === null) harvest2 = extractTimestampMs(hist.fields["预计采收日期2"]);
    }

    const note = latest.date === targetDate ? extractText(latest.fields["每日备注"]) : "";
    resolved.set(bed, {
      bed,
      date: latest.date,
      updatedAt: latest.updatedAt,
      v1,
      q1,
      harvest1,
      hasSecond,
      v2,
      q2,
      harvest2,
      note,
      linkIds,
    });
  }
  return resolved;
}

function buildVegSummaryLines(records: BitableRecord[], targetDate: string): string[] {
  const states = resolveVegBedStates(records, targetDate);
  if (states.size === 0) {
    return ["• 今日暂无菜池盘点记录"];
  }

  const varietyTotals = new Map<string, number>();
  const bedNotes: Array<{ bed: string; note: string }> = [];
  let plantedCount = 0;

  for (const [bed, state] of [...states.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const q1 = state.q1 ?? 0;
    const isSecond = state.hasSecond === "是";
    const q2 = isSecond ? (state.q2 ?? 0) : 0;

    if ((state.v1 && q1 > 0) || (isSecond && state.v2 && q2 > 0)) {
      plantedCount += 1;
    }
    if (state.v1 && q1 > 0) {
      varietyTotals.set(state.v1, (varietyTotals.get(state.v1) ?? 0) + q1);
    }
    if (isSecond && state.v2 && q2 > 0) {
      varietyTotals.set(state.v2, (varietyTotals.get(state.v2) ?? 0) + q2);
    }

    if (state.note && state.note !== "初始基线") {
      bedNotes.push({ bed, note: state.note });
    }
  }

  const varietySummary =
    varietyTotals.size > 0
      ? [...varietyTotals.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([name, qty]) => `${name} ${qty}`)
          .join(" ｜ ")
      : "暂无存量数据";

  const lines: string[] = [
    `• **在种情况**：${plantedCount}/15 池（其余暂未种菜）`,
    `• **品种存量**：${varietySummary}`,
  ];

  if (bedNotes.length > 0) {
    lines.push("• **⚠️ 今日菜池备注/异常**：");
    for (const item of bedNotes) {
      lines.push(`  - **${item.bed}**：${item.note}`);
    }
  } else {
    lines.push("• **今日备注**：无异常备注");
  }

  return lines;
}

/**
 * 每晚 21:00 汇总光明基地(GM01)鱼池与菜池数据，通过 Webhook 推送日报卡片
 */
export async function runGm01DailySummary(
  env: Env,
  force = false,
): Promise<{ ok: boolean; skipped?: boolean; runKey: string; detail: string }> {
  const startedAt = nowIsoUtc();
  const dateStr = toBjtDateStr(Date.parse(startedAt));
  const runKey = `gm01_daily:${dateStr}`;

  if (!force) {
    const existing = await env.INTEL_DB.prepare(
      `SELECT run_key, status FROM intel_runs WHERE run_key = ?1`,
    )
      .bind(runKey)
      .first<{ run_key: string; status: string }>();
    if (existing && existing.status === "ok") {
      return { ok: true, skipped: true, runKey, detail: `already sent ${runKey}` };
    }
  }

  const appId = env.FEISHU_APP_ID?.trim();
  const appSecret = env.FEISHU_APP_SECRET?.trim();
  const baseToken = env.GM01_BASE_TOKEN?.trim() || "JiwabfeCgaMA8ksr9vOc8gvGnVg";
  const webhookUrl = env.GM01_WEBHOOK_URL?.trim();

  if (!appId || !appSecret || !webhookUrl) {
    return {
      ok: false,
      runKey,
      detail: "FEISHU_APP_ID, FEISHU_APP_SECRET or GM01_WEBHOOK_URL not configured",
    };
  }

  try {
    const token = await fetchFeishuTenantToken(appId, appSecret);
    const [fishRecords, vegRecords] = await Promise.all([
      fetchAllRecords(token, baseToken, GM01_FISH_TABLE_ID),
      fetchAllRecords(token, baseToken, GM01_VEG_TABLE_ID),
    ]);

    const fishLines = buildFishSummaryLines(fishRecords, dateStr);
    const vegLines = buildVegSummaryLines(vegRecords, dateStr);

    const cardPayload = {
      msg_type: "interactive",
      card: {
        header: {
          template: "indigo",
          title: {
            tag: "plain_text",
            content: `📊 光明基地(GM01) B3 每日生产日报 · ${dateStr}`,
          },
        },
        elements: [
          {
            tag: "div",
            text: {
              tag: "lark_md",
              content: `**🐟 鱼池巡检与投喂**\n${fishLines.join("\n")}`,
            },
          },
          { tag: "hr" },
          {
            tag: "div",
            text: {
              tag: "lark_md",
              content: `**🌱 B3 菜池存量与备注**\n${vegLines.join("\n")}`,
            },
          },
          {
            tag: "action",
            actions: [
              {
                tag: "button",
                text: { tag: "plain_text", content: "补填鱼池" },
                type: "default",
                url: "https://vcnumicnjn61.feishu.cn/share/base/shrcn6uYG0AroFrq1G7Uf47sdHe",
              },
              {
                tag: "button",
                text: { tag: "plain_text", content: "修改/补填菜池" },
                type: "default",
                url: "https://vcnumicnjn61.feishu.cn/share/base/shrcnF1N1ZeHYT4LEMuJZYj79kc",
              },
            ],
          },
        ],
      },
    };

    const hookRes = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(cardPayload),
    });
    const hookData = (await hookRes.json()) as { code?: number; msg?: string; StatusCode?: number };
    const isOk = hookRes.ok && (hookData.code === 0 || hookData.StatusCode === 0 || hookData.code === undefined);
    const detail = isOk ? "sent" : `webhook error (${hookData.code ?? hookRes.status}): ${hookData.msg ?? "unknown"}`;

    if (!force) {
      await env.INTEL_DB.prepare(
        `INSERT OR REPLACE INTO intel_runs (
          run_key, edition, fetched_count, new_count, selected_count, sent_count, status, detail, started_at, finished_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
      )
        .bind(
          runKey,
          "gm01_daily",
          fishRecords.length + vegRecords.length,
          0,
          0,
          isOk ? 1 : 0,
          isOk ? "ok" : "error",
          detail,
          startedAt,
          nowIsoUtc(),
        )
        .run();
    }

    return { ok: isOk, runKey, detail };
  } catch (err) {
    const detail = `[app=${appId.slice(0, 10)}] ${err instanceof Error ? err.message : String(err)}`;
    console.error("runGm01DailySummary failed:", detail);
    if (!force) {
      try {
        await env.INTEL_DB.prepare(
          `INSERT OR REPLACE INTO intel_runs (
            run_key, edition, fetched_count, new_count, selected_count, sent_count, status, detail, started_at, finished_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
        )
          .bind(runKey, "gm01_daily", 0, 0, 0, 0, "error", detail, startedAt, nowIsoUtc())
          .run();
      } catch (dbErr) {
        console.error("Failed to persist gm01_daily error to intel_runs:", dbErr);
      }
    }
    return { ok: false, runKey, detail };
  }
}

/**
 * 每日凌晨 00:30 将前一日所有在种菜池的品种、数量、预计采收日期批量延续到今日（突破飞书 Loop 5条上限并自动去重）
 */
export async function runGm01VegBaselineRollover(
  env: Env,
  force = false,
): Promise<{ ok: boolean; skipped?: boolean; runKey: string; createdCount: number; detail: string }> {
  const startedAt = nowIsoUtc();
  const nowMs = Date.parse(startedAt);
  const todayStr = toBjtDateStr(nowMs);
  const yesterdayStr = toBjtDateStr(nowMs - 24 * 3600 * 1000);
  const runKey = `gm01_veg_rollover:${todayStr}`;

  if (!force) {
    const existing = await env.INTEL_DB.prepare(
      `SELECT run_key, status FROM intel_runs WHERE run_key = ?1`,
    )
      .bind(runKey)
      .first<{ run_key: string; status: string }>();
    if (existing && existing.status === "ok") {
      return { ok: true, skipped: true, runKey, createdCount: 0, detail: `already rolled over ${runKey}` };
    }
  }

  const appId = env.FEISHU_APP_ID?.trim();
  const appSecret = env.FEISHU_APP_SECRET?.trim();
  const baseToken = env.GM01_BASE_TOKEN?.trim() || "JiwabfeCgaMA8ksr9vOc8gvGnVg";
  if (!appId || !appSecret) {
    return { ok: false, runKey, createdCount: 0, detail: "FEISHU_APP_ID or FEISHU_APP_SECRET not configured" };
  }

  try {
    const token = await fetchFeishuTenantToken(appId, appSecret);
    const records = await fetchAllRecords(token, baseToken, GM01_VEG_TABLE_ID);

    // 统计今日已经存在的菜池，避免重复生成
    const existingTodayBeds = new Set<string>();
    for (const r of records) {
      if (extractBjtDate(r.fields["业务日期"]) === todayStr) {
        const bed = extractText(r.fields["菜池名称"]);
        if (bed) existingTodayBeds.add(bed);
      }
    }

    const prevStates = resolveVegBedStates(records, yesterdayStr);
    const [y, m, d] = todayStr.split("-").map(Number);
    const todayBjtMidnightMs = Date.UTC(y!, m! - 1, d!, 0, 0, 0) - BJT_OFFSET_MS;

    const toCreate: Array<{ fields: Record<string, unknown> }> = [];
    for (const [bed, state] of [...prevStates.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (existingTodayBeds.has(bed)) continue;
      const q1 = state.q1 ?? 0;
      const isSecond = state.hasSecond === "是";
      const q2 = isSecond ? (state.q2 ?? 0) : 0;
      if ((!state.v1 || q1 <= 0) && (!isSecond || !state.v2 || q2 <= 0)) continue;

      const fields: Record<string, unknown> = {
        菜池名称: bed,
        业务日期: todayBjtMidnightMs,
      };
      if (state.linkIds.length > 0) fields["菜池"] = state.linkIds;
      if (state.v1) fields["蔬菜种类"] = state.v1;
      if (state.q1 !== null) fields["数量"] = state.q1;
      if (state.harvest1 !== null) fields["预计采收日期"] = state.harvest1;
      if (state.hasSecond) fields["是否有第2种蔬菜"] = state.hasSecond;
      if (isSecond && state.v2) fields["蔬菜种类2"] = state.v2;
      if (isSecond && state.q2 !== null) fields["数量2"] = state.q2;
      if (isSecond && state.harvest2 !== null) fields["预计采收日期2"] = state.harvest2;

      toCreate.push({ fields });
    }

    if (toCreate.length > 0) {
      const url = `https://open.feishu.cn/open-apis/bitable/v1/apps/${baseToken}/tables/${GM01_VEG_TABLE_ID}/records/batch_create`;
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json; charset=utf-8",
        },
        body: JSON.stringify({ records: toCreate }),
      });
      const data = (await res.json()) as { code?: number; msg?: string };
      if (!res.ok || data.code !== 0) {
        throw new Error(`Feishu bitable batch_create error (${data.code ?? res.status}): ${data.msg ?? "unknown"}`);
      }
    }

    const detail = `created ${toCreate.length} rows for ${todayStr}`;
    if (!force) {
      await env.INTEL_DB.prepare(
        `INSERT OR REPLACE INTO intel_runs (
          run_key, edition, fetched_count, new_count, selected_count, sent_count, status, detail, started_at, finished_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
      )
        .bind(runKey, "gm01_veg_rollover", prevStates.size, toCreate.length, 0, toCreate.length, "ok", detail, startedAt, nowIsoUtc())
        .run();
    }
    return { ok: true, runKey, createdCount: toCreate.length, detail };
  } catch (err) {
    const detail = `[app=${appId.slice(0, 10)}] ${err instanceof Error ? err.message : String(err)}`;
    console.error("runGm01VegBaselineRollover failed:", detail);
    if (!force) {
      try {
        await env.INTEL_DB.prepare(
          `INSERT OR REPLACE INTO intel_runs (
            run_key, edition, fetched_count, new_count, selected_count, sent_count, status, detail, started_at, finished_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
        )
          .bind(runKey, "gm01_veg_rollover", 0, 0, 0, 0, "error", detail, startedAt, nowIsoUtc())
          .run();
      } catch (dbErr) {
        console.error("Failed to persist gm01_veg_rollover error:", dbErr);
      }
    }
    return { ok: false, runKey, createdCount: 0, detail };
  }
}

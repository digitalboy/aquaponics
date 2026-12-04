import { fetchFeishuTenantToken } from "./feishu";
import { type Env, nowIsoUtc } from "./types";

const GM01_FISH_TABLE_ID = "tblGNDrKwOf3rr1Y";
const GM01_VEG_TABLE_ID = "tblPuMl0SuoH6opr";
export const GM01_LABOR_TABLE_ID = "tbluLPpm550yefxQ";
const GM01_LABOR_FORM_URL = "https://vcnumicnjn61.feishu.cn/share/base/shrcnk8EmDNvF1KoqbGC9aaFa8b";
export const BJT_OFFSET_MS = 8 * 3600 * 1000;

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

export interface BitableRecord {
  record_id: string;
  fields: Record<string, unknown>;
}

export function toBjtDateStr(utcMs: number): string {
  const bjt = new Date(utcMs + BJT_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${bjt.getUTCFullYear()}-${pad(bjt.getUTCMonth() + 1)}-${pad(bjt.getUTCDate())}`;
}

/** 兼容飞书 Bitable 文本 / 富文本数组 / 公式返回值提取纯字符串 */
export function extractText(val: unknown): string {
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

export function extractMultiSelect(val: unknown): string[] {
  if (!Array.isArray(val)) {
    const s = extractText(val);
    return s ? [s] : [];
  }
  return val.map((item) => extractText(item)).filter(Boolean);
}

async function postWebhookCard(
  webhookUrl: string,
  cardPayload: Record<string, unknown>,
): Promise<{ ok: boolean; detail: string }> {
  const hookRes = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(cardPayload),
  });
  const hookData = (await hookRes.json()) as { code?: number; msg?: string; StatusCode?: number };
  const isOk = hookRes.ok && (hookData.code === 0 || hookData.StatusCode === 0 || hookData.code === undefined);
  const detail = isOk ? "sent" : `webhook error (${hookData.code ?? hookRes.status}): ${hookData.msg ?? "unknown"}`;
  return { ok: isOk, detail };
}

export function extractNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  const s = extractText(val);
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** 将 Bitable 日期字段（毫秒时间戳或日期字符串）归一化为北京时间 YYYY-MM-DD */
export function extractBjtDate(val: unknown): string {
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

export async function fetchAllRecords(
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

  const hasAnyHarvest = [...states.values()].some(
    (s) => ((s.q1 ?? 0) > 0 && s.harvest1 !== null) || (s.hasSecond === "是" && (s.q2 ?? 0) > 0 && s.harvest2 !== null),
  );
  if (plantedCount > 0 && !hasAnyHarvest) {
    lines.push("• **💡 管理盲区**：当前在种菜池均未填写「预计采收日期」");
  }

  return lines;
}

interface LaborAuditResult {
  hasRecord: boolean;
  totalHeadcount: number;
  names: string[];
  mismatchAlerts: string[];
  workLines: string[];
  tomorrowHasPlan: boolean;
  tomorrowTotalPeople: number | null;
  tomorrowPlans: string[];
  tomorrowIssues: string[];
}

function analyzeLaborForDate(records: BitableRecord[], targetDate: string): LaborAuditResult {
  const rows = records.filter((r) => extractBjtDate(r.fields["用工日期"]) === targetDate);
  if (rows.length === 0) {
    return {
      hasRecord: false,
      totalHeadcount: 0,
      names: [],
      mismatchAlerts: [],
      workLines: [],
      tomorrowHasPlan: false,
      tomorrowTotalPeople: null,
      tomorrowPlans: [],
      tomorrowIssues: ["当日未填报临时工用工记录，也未安排次日工作计划"],
    };
  }

  let totalHeadcount = 0;
  const nameSet = new Set<string>();
  const mismatchAlerts: string[] = [];
  const workLines: string[] = [];
  let tomorrowTotalPeople: number | null = null;
  const tomorrowPlans: string[] = [];
  const tomorrowIssues: string[] = [];

  for (const r of rows) {
    const selectedNames = extractMultiSelect(r.fields["出勤临时工姓名"]);
    const hasOtherFlag = selectedNames.includes("其他临时工");
    const knownNames = selectedNames.filter((n) => n !== "其他临时工");
    const newName = extractText(r.fields["新增临时工姓名"]);

    const rowNames = [...knownNames];
    if (newName) rowNames.push(`${newName}(新)`);
    for (const n of rowNames) nameSet.add(n);

    const headcount = extractNumber(r.fields["实际出勤人数"]) ?? 0;
    totalHeadcount += headcount;

    if (hasOtherFlag && !newName) {
      mismatchAlerts.push("勾选了「其他临时工」但未填写新增临时工姓名");
    }
    if (headcount > 0 && rowNames.length !== headcount) {
      mismatchAlerts.push(`填报出勤 ${headcount} 人，但名单仅核实 ${rowNames.length} 人（${rowNames.join("、") || "无"}）`);
    }

    const rawArea = extractText(r.fields["工作区域"]);
    const otherArea = extractText(r.fields["其他工作区域说明"]);
    const area = (rawArea === "其他区域" && otherArea ? otherArea : rawArea) || "未注明区域";
    const duration = extractText(r.fields["用工时长"]);
    const hours = extractNumber(r.fields["小时数"]);
    const durationText =
      duration === "按小时/加班" && hours !== null ? `${duration} ${hours}小时` : duration;
    const detail = extractText(r.fields["工作内容详细说明"]) || extractText(r.fields["其他工作内容说明"]);
    const tags = extractMultiSelect(r.fields["工作内容标签"]).filter((t) => t !== "其他");
    const summaryText = detail || tags.join("、") || "⚠️ 未填写具体工作内容";
    workLines.push(
      `  - [${area}${durationText ? `/${durationText}` : ""}] ${rowNames.join("、") || `${headcount}人`}：${summaryText}`,
    );

    const tPeople = extractNumber(r.fields["明日预计需要人数"]);
    if (tPeople !== null) {
      tomorrowTotalPeople = (tomorrowTotalPeople ?? 0) + tPeople;
    }
    const tPlan = extractText(r.fields["明日大概工作内容"]);
    if (tPlan) {
      tomorrowPlans.push(tPlan);
    } else if (tPeople !== null && tPeople > 0) {
      tomorrowIssues.push(`预计明日用工 ${tPeople} 人，但**未填写具体工作内容**`);
    }
  }

  const tomorrowHasPlan =
    tomorrowTotalPeople !== null && (tomorrowTotalPeople === 0 || tomorrowPlans.length > 0);
  if (tomorrowTotalPeople === null) {
    tomorrowIssues.push("未填写「明日预计需要人数」与工作安排");
  }

  return {
    hasRecord: true,
    totalHeadcount,
    names: [...nameSet],
    mismatchAlerts,
    workLines,
    tomorrowHasPlan,
    tomorrowTotalPeople,
    tomorrowPlans,
    tomorrowIssues,
  };
}

function buildLaborSummaryLines(records: BitableRecord[], targetDate: string): string[] {
  const audit = analyzeLaborForDate(records, targetDate);
  if (!audit.hasRecord) {
    return [
      "• **今日用工**：⚠️ 暂无今日临时工填报记录（若今日未用工可忽略）",
      "• **🚨 明日派工审计**：**今天并未安排明天的工作！** 请主管确认明日是否用工及具体派工清单。",
    ];
  }

  const lines: string[] = [
    `• **今日出勤**：共 **${audit.totalHeadcount} 人次**（${audit.names.join("、") || "未点选名单"}）`,
    ...audit.workLines,
  ];

  if (audit.mismatchAlerts.length > 0) {
    lines.push(`• **⚠️ 名单/人数核对异常**：${audit.mismatchAlerts.join("；")}`);
  }

  if (audit.tomorrowTotalPeople === 0 && audit.tomorrowPlans.length === 0) {
    lines.push("• **明日派工计划**：已确认明日暂不需要临时工（0 人）");
  } else if (audit.tomorrowHasPlan) {
    lines.push(
      `• **📋 明日派工计划**：预计 **${audit.tomorrowTotalPeople} 人** — ${audit.tomorrowPlans.join("；")}`,
    );
  } else {
    lines.push(
      `• **🚨 明日派工审计**：**今天并未安排明天的工作！**（${audit.tomorrowIssues.join("；")}）`,
    );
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
  const laborBaseToken = env.GM01_LABOR_BASE_TOKEN?.trim() || "T4E4b9le9atu9Qsxh4ccKhcVn4z";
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
    const [fishRecords, vegRecords, laborRecords] = await Promise.all([
      fetchAllRecords(token, baseToken, GM01_FISH_TABLE_ID),
      fetchAllRecords(token, baseToken, GM01_VEG_TABLE_ID),
      fetchAllRecords(token, laborBaseToken, GM01_LABOR_TABLE_ID),
    ]);

    const fishLines = buildFishSummaryLines(fishRecords, dateStr);
    const vegLines = buildVegSummaryLines(vegRecords, dateStr);
    const laborLines = buildLaborSummaryLines(laborRecords, dateStr);

    const cardPayload = {
      msg_type: "interactive",
      card: {
        header: {
          template: "indigo",
          title: {
            tag: "plain_text",
            content: `📊 光明基地(GM01) 每日生产与用工审计 · ${dateStr}`,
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
          { tag: "hr" },
          {
            tag: "div",
            text: {
              tag: "lark_md",
              content: `**👷 临时工用工与明日派工审计**\n${laborLines.join("\n")}`,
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
              {
                tag: "button",
                text: { tag: "plain_text", content: "补填用工/安排明日派工" },
                type: "primary",
                url: GM01_LABOR_FORM_URL,
              },
            ],
          },
        ],
      },
    };

    const { ok: isOk, detail } = await postWebhookCard(webhookUrl, cardPayload);

    if (!force) {
      await env.INTEL_DB.prepare(
        `INSERT OR REPLACE INTO intel_runs (
          run_key, edition, fetched_count, new_count, selected_count, sent_count, status, detail, started_at, finished_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
      )
        .bind(
          runKey,
          "gm01_daily",
          fishRecords.length + vegRecords.length + laborRecords.length,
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

/**
 * 每日早 08:00 晨间派工审计：播报昨日安排的今日临时工任务；若未安排则直接红牌预警暴露管理问题
 */
export async function runGm01MorningDispatch(
  env: Env,
  force = false,
): Promise<{ ok: boolean; skipped?: boolean; runKey: string; detail: string }> {
  const startedAt = nowIsoUtc();
  const nowMs = Date.parse(startedAt);
  const todayStr = toBjtDateStr(nowMs);
  const yesterdayStr = toBjtDateStr(nowMs - 24 * 3600 * 1000);
  const runKey = `gm01_morning_dispatch:${todayStr}`;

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
  const laborBaseToken = env.GM01_LABOR_BASE_TOKEN?.trim() || "T4E4b9le9atu9Qsxh4ccKhcVn4z";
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
    const laborRecords = await fetchAllRecords(token, laborBaseToken, GM01_LABOR_TABLE_ID);
    const yestAudit = analyzeLaborForDate(laborRecords, yesterdayStr);

    const isExplicitZero =
      yestAudit.hasRecord && yestAudit.tomorrowTotalPeople === 0 && yestAudit.tomorrowPlans.length === 0;
    const isMissingPlan = !yestAudit.tomorrowHasPlan;

    const cardPayload = isExplicitZero
      ? {
          msg_type: "interactive",
          card: {
            header: {
              template: "grey",
              title: {
                tag: "plain_text",
                content: `☀️ 光明基地(GM01) 晨间派工播报 · ${todayStr}`,
              },
            },
            elements: [
              {
                tag: "div",
                text: {
                  tag: "lark_md",
                  content: `**今日无人派工**（昨日已确认今日暂不需要临时工）。\n如现场临时增派人手，请于今日 **17:00** 如实填报。`,
                },
              },
            ],
          },
        }
      : isMissingPlan
        ? {
            msg_type: "interactive",
            card: {
              header: {
                template: "red",
                title: {
                  tag: "plain_text",
                  content: `🚨 晨间派工预警 · ${todayStr}：今日无人派工`,
                },
              },
              elements: [
                {
                  tag: "div",
                  text: {
                    tag: "lark_md",
                    content: `**今日无人派工**（昨日 ${yesterdayStr} 未录入今日派工计划：${yestAudit.tomorrowIssues.join("；")}）。\n如今天实际有用工需求，**请现场主管立即在群内明确分工**，避免“先干活、下班后再回忆补账”。`,
                  },
                },
                {
                  tag: "action",
                  actions: [
                    {
                      tag: "button",
                      text: { tag: "plain_text", content: "今日 17:00 填报用工与明日计划" },
                      type: "primary",
                      url: GM01_LABOR_FORM_URL,
                    },
                  ],
                },
              ],
            },
          }
        : {
            msg_type: "interactive",
            card: {
              header: {
                template: "blue",
                title: {
                  tag: "plain_text",
                  content: `☀️ 光明基地(GM01) 今日临时工派工单 · ${todayStr}`,
                },
              },
              elements: [
                {
                  tag: "div",
                  text: {
                    tag: "lark_md",
                    content: `• **预计用工**：**${yestAudit.tomorrowTotalPeople} 人**\n• **今日工作内容**：${yestAudit.tomorrowPlans.join("；")}\n\n请现场带班按此分工推进，下午 **17:00** 对照验收并填报实际出勤与明日计划。`,
                  },
                },
              ],
            },
          };

    const { ok: isOk, detail } = await postWebhookCard(webhookUrl, cardPayload);
    if (!force) {
      await env.INTEL_DB.prepare(
        `INSERT OR REPLACE INTO intel_runs (
          run_key, edition, fetched_count, new_count, selected_count, sent_count, status, detail, started_at, finished_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
      )
        .bind(runKey, "gm01_morning_dispatch", laborRecords.length, 0, 0, isOk ? 1 : 0, isOk ? "ok" : "error", detail, startedAt, nowIsoUtc())
        .run();
    }
    return { ok: isOk, runKey, detail };
  } catch (err) {
    const detail = `[app=${appId.slice(0, 10)}] ${err instanceof Error ? err.message : String(err)}`;
    console.error("runGm01MorningDispatch failed:", detail);
    if (!force) {
      try {
        await env.INTEL_DB.prepare(
          `INSERT OR REPLACE INTO intel_runs (
            run_key, edition, fetched_count, new_count, selected_count, sent_count, status, detail, started_at, finished_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
        )
          .bind(runKey, "gm01_morning_dispatch", 0, 0, 0, 0, "error", detail, startedAt, nowIsoUtc())
          .run();
      } catch (dbErr) {
        console.error("Failed to persist gm01_morning_dispatch error:", dbErr);
      }
    }
    return { ok: false, runKey, detail };
  }
}

interface WorkerWeeklySummary {
  name: string;
  fullDays: number;
  halfDays: number;
  totalHours: number;
  details: string[];
}

/**
 * 每周一中午 12:00 汇总上一周（上周一至上周日，共 7 天）每位临时工的折算人天与每日工作明细，方便核算上周工资
 */
export async function runGm01WeeklyLaborReport(
  env: Env,
  force = false,
): Promise<{ ok: boolean; skipped?: boolean; runKey: string; detail: string }> {
  const startedAt = nowIsoUtc();
  const nowMs = Date.parse(startedAt);
  // 周一触发：结算上一周 [上周一, 上周日] = [today - 7d, today - 1d]
  const endDate = toBjtDateStr(nowMs - 1 * 24 * 3600 * 1000);
  const startDate = toBjtDateStr(nowMs - 7 * 24 * 3600 * 1000);
  const runKey = `gm01_weekly_labor:${endDate}`;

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
  const laborBaseToken = env.GM01_LABOR_BASE_TOKEN?.trim() || "T4E4b9le9atu9Qsxh4ccKhcVn4z";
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
    const records = await fetchAllRecords(token, laborBaseToken, GM01_LABOR_TABLE_ID);
    const weekRows = records
      .map((r) => ({ date: extractBjtDate(r.fields["用工日期"]), fields: r.fields }))
      .filter((r) => r.date >= startDate && r.date <= endDate)
      .sort((a, b) => a.date.localeCompare(b.date));

    const byWorker = new Map<string, WorkerWeeklySummary>();
    const auditNotes: string[] = [];

    for (const row of weekRows) {
      const selected = extractMultiSelect(row.fields["出勤临时工姓名"]).filter((n) => n !== "其他临时工");
      const newName = extractText(row.fields["新增临时工姓名"]);
      const workers = [...selected];
      if (newName) workers.push(`${newName}(新)`);

      const headcount = extractNumber(row.fields["实际出勤人数"]) ?? 0;
      if (headcount > 0 && workers.length !== headcount) {
        auditNotes.push(`${row.date.slice(5)}：填报 ${headcount} 人，名单仅核实 ${workers.length} 人`);
      }

      const duration = extractText(row.fields["用工时长"]);
      const hours = extractNumber(row.fields["小时数"]);
      const workDesc =
        extractText(row.fields["工作内容详细说明"]) ||
        extractText(row.fields["其他工作内容说明"]) ||
        extractMultiSelect(row.fields["工作内容标签"]).filter((t) => t !== "其他").join("、") ||
        "未注明工作内容";

      const shortDate = row.date.slice(5);
      const durLabel =
        duration === "按小时/加班"
          ? hours !== null
            ? `${hours}小时`
            : "按小时(未填小时数)"
          : duration || "未注明时长";

      for (const name of workers) {
        const cur = byWorker.get(name) ?? { name, fullDays: 0, halfDays: 0, totalHours: 0, details: [] };
        if (duration === "全天(1工)") cur.fullDays += 1;
        else if (duration === "半天(0.5工)") cur.halfDays += 1;
        else if (duration === "按小时/加班" && hours !== null) cur.totalHours += hours;

        cur.details.push(`${shortDate}(${durLabel})：${workDesc}`);
        byWorker.set(name, cur);
      }
    }

    const workerBlocks: string[] = [];
    if (byWorker.size === 0) {
      workerBlocks.push(`• 本周（${startDate} ~ ${endDate}）暂无临时工出勤记录`);
    } else {
      const sorted = [...byWorker.values()].sort((a, b) => {
        const scoreA = a.fullDays + a.halfDays * 0.5 + a.totalHours / 8;
        const scoreB = b.fullDays + b.halfDays * 0.5 + b.totalHours / 8;
        return scoreB - scoreA;
      });
      for (const w of sorted) {
        const rawManDays = w.fullDays + w.halfDays * 0.5 + w.totalHours / 8;
        const totalManDays = Number(rawManDays.toFixed(3));
        const hourHint = w.totalHours > 0 ? `，含 ${w.totalHours} 小时折算` : "";
        const summaryStr = totalManDays > 0 ? `**${totalManDays} 天**${hourHint}` : "时长待核";
        workerBlocks.push(`**${w.name}**（合计：${summaryStr}）\n${w.details.map((d) => `  - ${d}`).join("\n")}`);
      }
    }

    if (auditNotes.length > 0) {
      workerBlocks.push(`---\n**⚠️ 本周待核对记录（人数与名单不符）**：\n${auditNotes.map((n) => `  - ${n}`).join("\n")}`);
    }

    const cardPayload = {
      msg_type: "interactive",
      card: {
        header: {
          template: "wathet",
          title: {
            tag: "plain_text",
            content: `💰 光明基地(GM01) 上周临时工工时结算 (${startDate.slice(5)} ~ ${endDate.slice(5)})`,
          },
        },
        elements: [
          {
            tag: "div",
            text: {
              tag: "lark_md",
              content: workerBlocks.join("\n\n"),
            },
          },
          {
            tag: "action",
            actions: [
              {
                tag: "button",
                text: { tag: "plain_text", content: "补填/修正用工记录" },
                type: "default",
                url: GM01_LABOR_FORM_URL,
              },
            ],
          },
        ],
      },
    };

    const { ok: isOk, detail } = await postWebhookCard(webhookUrl, cardPayload);
    if (!force) {
      await env.INTEL_DB.prepare(
        `INSERT OR REPLACE INTO intel_runs (
          run_key, edition, fetched_count, new_count, selected_count, sent_count, status, detail, started_at, finished_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
      )
        .bind(runKey, "gm01_weekly_labor", weekRows.length, 0, 0, isOk ? 1 : 0, isOk ? "ok" : "error", detail, startedAt, nowIsoUtc())
        .run();
    }
    return { ok: isOk, runKey, detail };
  } catch (err) {
    const detail = `[app=${appId.slice(0, 10)}] ${err instanceof Error ? err.message : String(err)}`;
    console.error("runGm01WeeklyLaborReport failed:", detail);
    if (!force) {
      try {
        await env.INTEL_DB.prepare(
          `INSERT OR REPLACE INTO intel_runs (
            run_key, edition, fetched_count, new_count, selected_count, sent_count, status, detail, started_at, finished_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
        )
          .bind(runKey, "gm01_weekly_labor", 0, 0, 0, 0, "error", detail, startedAt, nowIsoUtc())
          .run();
      } catch (dbErr) {
        console.error("Failed to persist gm01_weekly_labor error:", dbErr);
      }
    }
    return { ok: false, runKey, detail };
  }
}

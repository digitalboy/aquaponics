import { fetchFeishuTenantToken } from "./feishu";
import {
  BJT_OFFSET_MS,
  type BitableRecord,
  extractBjtDate,
  extractMultiSelect,
  extractNumber,
  extractText,
  fetchAllRecords,
  GM01_LABOR_TABLE_ID,
  toBjtDateStr,
} from "./gm01DailySummary";
import { type Env, jsonResponse, nowIsoUtc } from "./types";

export interface LaborRecordItem {
  record_id: string;
  reporter: string;
  workers: string[];
  newWorkerName: string;
  newWorkerPhone: string;
  newWorkerIdCard: string;
  newWorkerSkills: string[];
  headcount: number;
  duration: string;
  hours: number | null;
  area: string;
  otherArea: string;
  workTags: string[];
  otherWork: string;
  workDetail: string;
  tomorrowPeople: number | null;
  tomorrowPlan: string;
  manDays: number | null;
  date: string;
}

interface BitableFieldMeta {
  field_name: string;
  property?: {
    options?: Array<{ name?: string }>;
  };
}

function isAuthorizedLabor(request: Request, env: Env, url: URL): boolean {
  const expected = env.GM01_LABOR_PASSCODE?.trim();
  if (!expected) return true;
  const headerKey = request.headers.get("X-Labor-Key")?.trim();
  const queryKey = url.searchParams.get("k")?.trim();
  return headerKey === expected || queryKey === expected;
}

function toRecordItem(r: BitableRecord): LaborRecordItem {
  return {
    record_id: r.record_id,
    reporter: extractText(r.fields["填写人"]),
    workers: extractMultiSelect(r.fields["出勤临时工姓名"]),
    newWorkerName: extractText(r.fields["新增临时工姓名"]),
    newWorkerPhone: extractText(r.fields["新增临时工电话"]),
    newWorkerIdCard: extractText(r.fields["新增临时工身份证"]),
    newWorkerSkills: extractMultiSelect(r.fields["新增临时工特殊技能"]),
    headcount: extractNumber(r.fields["实际出勤人数"]) ?? 0,
    duration: extractText(r.fields["用工时长"]),
    hours: extractNumber(r.fields["小时数"]),
    area: extractText(r.fields["工作区域"]),
    otherArea: extractText(r.fields["其他工作区域说明"]),
    workTags: extractMultiSelect(r.fields["工作内容标签"]),
    otherWork: extractText(r.fields["其他工作内容说明"]),
    workDetail: extractText(r.fields["工作内容详细说明"]),
    tomorrowPeople: extractNumber(r.fields["明日预计需要人数"]),
    tomorrowPlan: extractText(r.fields["明日大概工作内容"]),
    manDays: extractNumber(r.fields["总人天(人天)"]),
    date: extractBjtDate(r.fields["用工日期"]),
  };
}

async function fetchLaborFieldOptions(
  token: string,
  baseToken: string,
): Promise<Record<string, string[]>> {
  const url = `https://open.feishu.cn/open-apis/bitable/v1/apps/${baseToken}/tables/${GM01_LABOR_TABLE_ID}/fields?page_size=100`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await res.json()) as {
    code?: number;
    msg?: string;
    data?: { items?: BitableFieldMeta[] };
  };
  if (!res.ok || data.code !== 0) {
    throw new Error(`Feishu fields error (${data.code ?? res.status}): ${data.msg ?? "unknown"}`);
  }
  const map: Record<string, string[]> = {};
  for (const f of data.data?.items ?? []) {
    const opts = (f.property?.options ?? []).map((o) => o.name ?? "").filter(Boolean);
    if (opts.length > 0) {
      map[f.field_name] = opts;
    }
  }
  return map;
}

async function fetchSingleRecord(
  token: string,
  baseToken: string,
  recordId: string,
): Promise<BitableRecord | null> {
  const url = `https://open.feishu.cn/open-apis/bitable/v1/apps/${baseToken}/tables/${GM01_LABOR_TABLE_ID}/records/${recordId}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await res.json()) as { code?: number; data?: { record?: BitableRecord } };
  if (!res.ok || data.code !== 0 || !data.data?.record) return null;
  return data.data.record;
}

function buildBitableFieldsPayload(body: Partial<LaborRecordItem>, todayMidnightMs: number): Record<string, unknown> {
  const workers = Array.isArray(body.workers) ? body.workers.filter(Boolean) : [];
  const hasOtherWorker = workers.includes("其他临时工");
  const isHourly = body.duration === "按小时/加班";
  const isOtherArea = body.area === "其他区域";
  const workTags = Array.isArray(body.workTags) ? body.workTags.filter(Boolean) : [];
  const hasOtherWork = workTags.includes("其他");

  return {
    填写人: body.reporter?.trim() || null,
    出勤临时工姓名: workers,
    新增临时工姓名: hasOtherWorker ? (body.newWorkerName?.trim() || null) : null,
    新增临时工电话: hasOtherWorker ? (body.newWorkerPhone?.trim() || null) : null,
    新增临时工身份证: hasOtherWorker ? (body.newWorkerIdCard?.trim() || null) : null,
    新增临时工特殊技能: hasOtherWorker && Array.isArray(body.newWorkerSkills) ? body.newWorkerSkills : [],
    实际出勤人数: typeof body.headcount === "number" && Number.isFinite(body.headcount) ? body.headcount : 0,
    用工时长: body.duration?.trim() || null,
    小时数: isHourly && typeof body.hours === "number" && Number.isFinite(body.hours) ? body.hours : null,
    工作区域: body.area?.trim() || null,
    其他工作区域说明: isOtherArea ? (body.otherArea?.trim() || null) : null,
    工作内容标签: workTags,
    其他工作内容说明: hasOtherWork ? (body.otherWork?.trim() || null) : null,
    工作内容详细说明: body.workDetail?.trim() || "",
    明日预计需要人数:
      typeof body.tomorrowPeople === "number" && Number.isFinite(body.tomorrowPeople)
        ? body.tomorrowPeople
        : null,
    明日大概工作内容: body.tomorrowPlan?.trim() || null,
    用工日期: todayMidnightMs,
  };
}

export async function handleGm01LaborRequest(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response | null> {
  if (!url.pathname.startsWith("/api/gm01-labor/")) return null;

  if (!isAuthorizedLabor(request, env, url)) {
    return jsonResponse({ ok: false, error: "访问口令错误或未授权", needPasscode: true }, 401);
  }

  const appId = env.FEISHU_APP_ID?.trim();
  const appSecret = env.FEISHU_APP_SECRET?.trim();
  const baseToken = env.GM01_LABOR_BASE_TOKEN?.trim() || "T4E4b9le9atu9Qsxh4ccKhcVn4z";

  if (!appId || !appSecret) {
    return jsonResponse({ ok: false, error: "FEISHU_APP_ID or FEISHU_APP_SECRET not configured" }, 500);
  }

  const todayStr = toBjtDateStr(Date.parse(nowIsoUtc()));
  const [y, m, d] = todayStr.split("-").map(Number);
  const todayMidnightMs = Date.UTC(y!, m! - 1, d!, 0, 0, 0) - BJT_OFFSET_MS;

  try {
    const token = await fetchFeishuTenantToken(appId, appSecret);

    if (url.pathname === "/api/gm01-labor/today" && request.method === "GET") {
      const [options, records] = await Promise.all([
        fetchLaborFieldOptions(token, baseToken),
        fetchAllRecords(token, baseToken, GM01_LABOR_TABLE_ID),
      ]);
      const todayRecords = records
        .filter((r) => extractBjtDate(r.fields["用工日期"]) === todayStr)
        .map(toRecordItem);

      return jsonResponse({
        ok: true,
        today: todayStr,
        options: {
          reporters: options["填写人"] ?? [],
          workers: options["出勤临时工姓名"] ?? [],
          skills: options["新增临时工特殊技能"] ?? [],
          durations: options["用工时长"] ?? ["全天(1工)", "半天(0.5工)", "按小时/加班"],
          areas: options["工作区域"] ?? ["B3大棚", "B2大棚", "鱼池区", "其他区域"],
          workTags: options["工作内容标签"] ?? [],
        },
        records: todayRecords,
      });
    }

    if (url.pathname === "/api/gm01-labor/save" && request.method === "POST") {
      const body = (await request.json()) as Partial<LaborRecordItem>;
      if (!body.reporter?.trim()) {
        return jsonResponse({ ok: false, error: "请选择填写人" }, 400);
      }
      if (typeof body.headcount !== "number" || body.headcount < 0) {
        return jsonResponse({ ok: false, error: "请填写有效的实际出勤人数" }, 400);
      }
      if (!body.duration?.trim()) {
        return jsonResponse({ ok: false, error: "请选择用工时长" }, 400);
      }
      if (!body.area?.trim()) {
        return jsonResponse({ ok: false, error: "请选择工作区域" }, 400);
      }
      if (!body.workDetail?.trim()) {
        return jsonResponse({ ok: false, error: "请填写工作内容详细说明" }, 400);
      }

      const fields = buildBitableFieldsPayload(body, todayMidnightMs);

      if (body.record_id) {
        const existing = await fetchSingleRecord(token, baseToken, body.record_id);
        if (!existing) {
          return jsonResponse({ ok: false, error: "原记录不存在或已被删除" }, 404);
        }
        if (extractBjtDate(existing.fields["用工日期"]) !== todayStr) {
          return jsonResponse({ ok: false, error: "仅允许修改当日(24:00前)提交的记录，历史记录已锁定" }, 403);
        }

        const putUrl = `https://open.feishu.cn/open-apis/bitable/v1/apps/${baseToken}/tables/${GM01_LABOR_TABLE_ID}/records/${body.record_id}`;
        const res = await fetch(putUrl, {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json; charset=utf-8",
          },
          body: JSON.stringify({ fields }),
        });
        const data = (await res.json()) as { code?: number; msg?: string; data?: { record?: BitableRecord } };
        if (!res.ok || data.code !== 0) {
          throw new Error(`Feishu update error (${data.code ?? res.status}): ${data.msg ?? "unknown"}`);
        }
        return jsonResponse({
          ok: true,
          mode: "updated",
          record: data.data?.record ? toRecordItem(data.data.record) : null,
        });
      }

      const postUrl = `https://open.feishu.cn/open-apis/bitable/v1/apps/${baseToken}/tables/${GM01_LABOR_TABLE_ID}/records`;
      const res = await fetch(postUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json; charset=utf-8",
        },
        body: JSON.stringify({ fields }),
      });
      const data = (await res.json()) as { code?: number; msg?: string; data?: { record?: BitableRecord } };
      if (!res.ok || data.code !== 0) {
        throw new Error(`Feishu create error (${data.code ?? res.status}): ${data.msg ?? "unknown"}`);
      }
      return jsonResponse({
        ok: true,
        mode: "created",
        record: data.data?.record ? toRecordItem(data.data.record) : null,
      });
    }

    if (url.pathname === "/api/gm01-labor/record" && request.method === "DELETE") {
      const recordId = url.searchParams.get("id")?.trim();
      if (!recordId) {
        return jsonResponse({ ok: false, error: "缺少 record_id" }, 400);
      }
      const existing = await fetchSingleRecord(token, baseToken, recordId);
      if (!existing) {
        return jsonResponse({ ok: false, error: "记录不存在" }, 404);
      }
      if (extractBjtDate(existing.fields["用工日期"]) !== todayStr) {
        return jsonResponse({ ok: false, error: "仅允许删除当日(24:00前)的记录" }, 403);
      }
      const delUrl = `https://open.feishu.cn/open-apis/bitable/v1/apps/${baseToken}/tables/${GM01_LABOR_TABLE_ID}/records/${recordId}`;
      const res = await fetch(delUrl, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { code?: number; msg?: string };
      if (!res.ok || data.code !== 0) {
        throw new Error(`Feishu delete error (${data.code ?? res.status}): ${data.msg ?? "unknown"}`);
      }
      return jsonResponse({ ok: true, deleted: recordId });
    }

    return jsonResponse({ ok: false, error: "Not Found" }, 404);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return jsonResponse({ ok: false, error: message }, 500);
  }
}

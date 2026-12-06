import { judgeIntelArticle, summarizeIntelArticle } from "./ai";
import { hasDepartmentAccess, verifyAuthHubSession } from "@aquaponics/auth/server";
import { sendIntelCardToFeishu } from "./feishu";
import {
  runGm01DailySummary,
  runGm01MorningDispatch,
  runGm01VegBaselineRollover,
  runGm01WeeklyLaborReport,
} from "./gm01DailySummary";
import { handleGm01LaborRequest } from "./gm01LaborWebApi";
import { collectFreshArticles } from "./sources";
import {
  type Env,
  type IntelEdition,
  type JudgedIntelItem,
  type SummarizedIntelItem,
  jsonResponse,
  nowIsoUtc,
} from "./types";

const BJT_OFFSET_MS = 8 * 3600 * 1000;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function getBeijingTimeParts(utcMs: number): {
  dateStr: string;
  hour: number;
  minute: number;
  dayOfWeek: number;
} {
  const bjt = new Date(utcMs + BJT_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    dateStr: `${bjt.getUTCFullYear()}-${pad(bjt.getUTCMonth() + 1)}-${pad(bjt.getUTCDate())}`,
    hour: bjt.getUTCHours(),
    minute: bjt.getUTCMinutes(),
    dayOfWeek: bjt.getUTCDay(),
  };
}

/** 将北京时间 YYYY-MM 转为严格 ISO 8601 UTC 起止边界 [startUtc, endUtc) */
function getBeijingMonthUtcRange(monthStr: string): { month: string; startUtc: string; endUtc: string } {
  const valid = MONTH_RE.test(monthStr)
    ? monthStr
    : getBeijingTimeParts(Date.now()).dateStr.slice(0, 7);
  const [y, m] = valid.split("-").map(Number);
  const startUtc = new Date(Date.UTC(y!, m! - 1, 1, 0, 0, 0) - BJT_OFFSET_MS).toISOString();
  const endUtc = new Date(Date.UTC(y!, m!, 1, 0, 0, 0) - BJT_OFFSET_MS).toISOString();
  return { month: valid, startUtc, endUtc };
}

/** 将北京时间 YYYY-MM-DD 转为严格 ISO 8601 UTC 起止边界 [startUtc, endUtc) */
function getBeijingDateUtcRange(dateStr: string): { startUtc: string; endUtc: string } | null {
  if (!DATE_RE.test(dateStr)) return null;
  const [y, m, d] = dateStr.split("-").map(Number);
  const startMs = Date.UTC(y!, m! - 1, d!, 0, 0, 0) - BJT_OFFSET_MS;
  const startDate = new Date(startMs);
  // 校验日期未发生月份进位（例如 2026-02-31）
  const check = getBeijingTimeParts(startMs);
  if (check.dateStr !== dateStr) return null;
  return {
    startUtc: startDate.toISOString(),
    endUtc: new Date(startMs + 24 * 3600 * 1000).toISOString(),
  };
}

async function isAuthorizedInternal(request: Request, env: Env): Promise<boolean> {
  const expected = env.INTERNAL_API_KEY?.trim();
  const auth = request.headers.get("Authorization") ?? "";
  if (expected && auth === `Bearer ${expected}`) {
    return true;
  }
  const user = await verifyAuthHubSession(request);
  return hasDepartmentAccess(user, ["农艺部", "IT部", "管理中心"]);
}

function parseEditionParam(raw: string | null): IntelEdition {
  const v = (raw ?? "industry").trim();
  if (v === "academic" || v === "dataset" || v === "policy") return v;
  return "industry";
}

export async function runIntelPipeline(
  env: Env,
  edition: IntelEdition,
  force = false,
): Promise<Record<string, unknown>> {
  const startedAt = nowIsoUtc();
  const { dateStr } = getBeijingTimeParts(Date.parse(startedAt));
  const runKey = `${edition}:${dateStr}`;

  if (!force) {
    const existingRun = await env.INTEL_DB.prepare(
      `SELECT run_key, status FROM intel_runs WHERE run_key = ?1`,
    )
      .bind(runKey)
      .first<{ run_key: string; status: string }>();
    if (existingRun && existingRun.status === "ok") {
      return { ok: true, skipped: true, reason: `already completed ${runKey}` };
    }
  }

  const { totalFetched, freshItems, sourceReports } = await collectFreshArticles(env, edition);
  const minScore = Number(env.DECISION_MIN_SCORE) || 3.5;
  const maxItems = Math.min(Math.max(Number(env.MAX_DAILY_ITEMS) || 5, 1), 5);

  // Stage 2: 判定 AI（Decisions API），限制单轮最多评估 30 篇新条目控制延迟
  const toJudge = freshItems.slice(0, 30);
  const judged: JudgedIntelItem[] = [];
  const BATCH = 6;
  for (let i = 0; i < toJudge.length; i += BATCH) {
    const slice = toJudge.slice(i, i + BATCH);
    const res = await Promise.all(slice.map((item) => judgeIntelArticle(env, item)));
    judged.push(...res);
  }

  // 选出高分相关条目（按重要度降序取前 4~5 条）
  const passed = judged
    .filter((j) => j.relevant && j.category !== "irrelevant" && j.score >= minScore)
    .sort((a, b) => b.score - a.score || b.confidence - a.confidence)
    .slice(0, maxItems);
  const passedHashes = new Set(passed.map((p) => p.urlHash));

  // Stage 3: 仅对入选条目调用 gemini-3.5-flash-lite 生成中文标题、摘要、标签与元数据
  const summarized: SummarizedIntelItem[] = [];
  for (const item of passed) {
    summarized.push(await summarizeIntelArticle(env, item));
  }
  const summaryMap = new Map(summarized.map((s) => [s.urlHash, s]));

  // 推送飞书卡片（若当天无达标条目则静默跳过，避免水帖）
  let feishuResult: { ok: boolean; detail: string } = { ok: true, detail: "no_qualified_articles" };
  let sentAt: string | null = null;
  if (summarized.length > 0) {
    feishuResult = await sendIntelCardToFeishu(env, edition, dateStr, summarized);
    if (feishuResult.ok) {
      sentAt = nowIsoUtc();
    }
  }

  // 所有判定过的条目均写入 D1（用于永久去重），入选的附带中文摘要、标签、元数据与推送时间
  const createdAt = nowIsoUtc();
  for (const j of judged) {
    const sum = summaryMap.get(j.urlHash);
    const tagsJson = sum?.tags?.length ? JSON.stringify(sum.tags) : null;
    const metaObj = sum?.meta ?? j.meta;
    const metaJson = metaObj ? JSON.stringify(metaObj) : null;

    await env.INTEL_DB.prepare(
      `INSERT OR IGNORE INTO intel_articles (
        url_hash, edition, source_name, category, title_raw, title_zh, summary_zh,
        url, published_at, decision_relevant, decision_score, decision_confidence,
        sent_to_feishu_at, created_at, tags_json, meta_json
      ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)`,
    )
      .bind(
        j.urlHash,
        j.edition,
        j.sourceName,
        j.category,
        j.titleRaw,
        sum?.titleZh ?? null,
        sum?.summaryZh ?? null,
        j.url,
        j.publishedAtUtc,
        j.relevant ? 1 : 0,
        j.score,
        j.confidence,
        passedHashes.has(j.urlHash) ? sentAt : null,
        createdAt,
        tagsJson,
        metaJson,
      )
      .run();
  }

  const finishedAt = nowIsoUtc();
  const status = feishuResult.ok ? "ok" : "error";
  const runDetail = JSON.stringify({
    feishu: feishuResult.detail,
    sources: sourceReports,
  });

  if (!force) {
    await env.INTEL_DB.prepare(
      `INSERT OR REPLACE INTO intel_runs (
        run_key, edition, fetched_count, new_count, selected_count, sent_count, status, detail, started_at, finished_at
      ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    )
      .bind(
        runKey,
        edition,
        totalFetched,
        judged.length,
        summarized.length,
        sentAt ? summarized.length : 0,
        status,
        runDetail,
        startedAt,
        finishedAt,
      )
      .run();
  }

  return {
    ok: feishuResult.ok,
    edition,
    runKey,
    totalFetched,
    freshEvaluated: judged.length,
    selectedCount: summarized.length,
    sourceReports,
    feishu: feishuResult,
    articles: summarized.map((s) => ({
      titleZh: s.titleZh,
      category: s.category,
      score: s.score,
      sourceName: s.sourceName,
      tags: s.tags,
      meta: s.meta,
      url: s.url,
    })),
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return jsonResponse({ ok: true, service: "aquaponics-agri-intel", time: nowIsoUtc() });
    }

    const laborRes = await handleGm01LaborRequest(request, env, url);
    if (laborRes) return laborRes;

    if (url.pathname === "/api/internal/run" && request.method === "POST") {
      if (!(await isAuthorizedInternal(request, env))) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      const edition = parseEditionParam(url.searchParams.get("edition"));
      const result = await runIntelPipeline(env, edition, true);
      return jsonResponse(result, result.ok ? 200 : 500);
    }

    if (url.pathname === "/api/internal/gm01-daily-summary" && request.method === "POST") {
      if (!(await isAuthorizedInternal(request, env))) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      const result = await runGm01DailySummary(env, true);
      return jsonResponse(result, result.ok ? 200 : 500);
    }

    if (url.pathname === "/api/internal/gm01-veg-rollover" && request.method === "POST") {
      if (!(await isAuthorizedInternal(request, env))) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      const result = await runGm01VegBaselineRollover(env, true);
      return jsonResponse(result, result.ok ? 200 : 500);
    }

    if (url.pathname === "/api/internal/gm01-morning-dispatch" && request.method === "POST") {
      if (!(await isAuthorizedInternal(request, env))) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      const result = await runGm01MorningDispatch(env, true);
      return jsonResponse(result, result.ok ? 200 : 500);
    }

    if (url.pathname === "/api/internal/gm01-weekly-labor" && request.method === "POST") {
      if (!(await isAuthorizedInternal(request, env))) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      const result = await runGm01WeeklyLaborReport(env, true);
      return jsonResponse(result, result.ok ? 200 : 500);
    }

    if (url.pathname === "/api/internal/articles" && request.method === "GET") {
      if (!(await isAuthorizedInternal(request, env))) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? "20"), 1), 100);
      const rows = await env.INTEL_DB.prepare(
        `SELECT edition, source_name, category, title_raw, title_zh, decision_relevant, decision_score, url, published_at, sent_to_feishu_at, tags_json, meta_json
         FROM intel_articles ORDER BY created_at DESC LIMIT ?1`,
      )
        .bind(limit)
        .all();
      return jsonResponse({ ok: true, count: rows.results.length, articles: rows.results });
    }

    if (url.pathname === "/api/public/summary" && request.method === "GET") {
      const rawMonth = (url.searchParams.get("month") ?? "").trim();
      const onlySelected = url.searchParams.get("onlySelected") !== "0";
      const { month, startUtc, endUtc } = getBeijingMonthUtcRange(rawMonth);

      const filterSql = onlySelected
        ? "AND decision_relevant = 1 AND title_zh IS NOT NULL"
        : "";

      const rows = await env.INTEL_DB.prepare(
        `SELECT
           substr(datetime(created_at, '+8 hours'), 1, 10) AS day,
           edition,
           category,
           COUNT(*) AS cnt,
           MAX(decision_score) AS max_score
         FROM intel_articles
         WHERE created_at >= ?1 AND created_at < ?2 ${filterSql}
         GROUP BY day, edition, category`,
      )
        .bind(startUtc, endUtc)
        .all<{ day: string; edition: string; category: string; cnt: number; max_score: number | null }>();

      const days: Record<
        string,
        { total: number; industry: number; academic: number; dataset: number; policy: number; maxScore: number }
      > = {};
      for (const r of rows.results) {
        if (!r.day) continue;
        if (!days[r.day]) {
          days[r.day] = { total: 0, industry: 0, academic: 0, dataset: 0, policy: 0, maxScore: 0 };
        }
        const count = Number(r.cnt) || 0;
        const score = Number(r.max_score) || 0;
        days[r.day].total += count;
        if (r.edition === "dataset" || r.category === "dataset_release") {
          days[r.day].dataset += count;
        } else if (r.edition === "policy" || r.category === "policy_regulation") {
          days[r.day].policy += count;
        } else if (r.edition === "industry") {
          days[r.day].industry += count;
        } else if (r.edition === "academic") {
          days[r.day].academic += count;
        }
        if (score > days[r.day].maxScore) days[r.day].maxScore = score;
      }

      return jsonResponse({ ok: true, month, onlySelected, days });
    }

    if (url.pathname === "/api/public/articles" && request.method === "GET") {
      const rawDate = (url.searchParams.get("date") ?? "").trim();
      const rawMonth = (url.searchParams.get("month") ?? "").trim();
      const edition = (url.searchParams.get("edition") ?? "all").trim();
      const category = (url.searchParams.get("category") ?? "all").trim();
      const tag = (url.searchParams.get("tag") ?? "").trim();
      const q = (url.searchParams.get("q") ?? "").trim();
      const onlySelected = url.searchParams.get("onlySelected") !== "0";
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? "60"), 1), 150);

      let startUtc: string;
      let endUtc: string;
      if (rawDate) {
        const range = getBeijingDateUtcRange(rawDate);
        if (!range) {
          return jsonResponse({ ok: false, error: "Invalid date format, expected YYYY-MM-DD" }, 400);
        }
        startUtc = range.startUtc;
        endUtc = range.endUtc;
      } else {
        const range = getBeijingMonthUtcRange(rawMonth);
        startUtc = range.startUtc;
        endUtc = range.endUtc;
      }

      const clauses: string[] = ["created_at >= ?1", "created_at < ?2"];
      const params: unknown[] = [startUtc, endUtc];

      if (onlySelected) {
        clauses.push("decision_relevant = 1", "title_zh IS NOT NULL");
      }
      if (edition === "dataset") {
        clauses.push("(edition = 'dataset' OR category = 'dataset_release')");
      } else if (edition === "policy") {
        clauses.push("(edition = 'policy' OR category = 'policy_regulation')");
      } else if (edition === "industry" || edition === "academic") {
        params.push(edition);
        clauses.push(`edition = ?${params.length}`);
      }
      if (category && category !== "all") {
        params.push(category);
        clauses.push(`category = ?${params.length}`);
      }
      if (tag) {
        const tagLike = `%${tag}%`;
        params.push(tagLike, tagLike, tagLike);
        const base = params.length - 2;
        clauses.push(`(tags_json LIKE ?${base} OR title_zh LIKE ?${base + 1} OR summary_zh LIKE ?${base + 2})`);
      }
      if (q) {
        const like = `%${q}%`;
        params.push(like, like, like, like, like);
        const base = params.length - 4;
        clauses.push(
          `(title_zh LIKE ?${base} OR title_raw LIKE ?${base + 1} OR summary_zh LIKE ?${base + 2} OR source_name LIKE ?${base + 3} OR tags_json LIKE ?${base + 4})`,
        );
      }

      params.push(limit);
      const limitIdx = params.length;

      const sql = `
        SELECT
          url_hash,
          edition,
          source_name,
          category,
          title_raw,
          title_zh,
          summary_zh,
          url,
          published_at,
          decision_relevant,
          decision_score,
          decision_confidence,
          sent_to_feishu_at,
          created_at,
          tags_json,
          meta_json
        FROM intel_articles
        WHERE ${clauses.join(" AND ")}
        ORDER BY substr(datetime(created_at, '+8 hours'), 1, 10) DESC, decision_score DESC, created_at DESC
        LIMIT ?${limitIdx}
      `;

      const rows = await env.INTEL_DB.prepare(sql).bind(...params).all();
      return jsonResponse({
        ok: true,
        count: rows.results.length,
        articles: rows.results,
      });
    }

    if (url.pathname === "/api/public/runs" && request.method === "GET") {
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? "14"), 1), 60);
      const rows = await env.INTEL_DB.prepare(
        `SELECT run_key, edition, fetched_count, new_count, selected_count, sent_count, status, detail, started_at, finished_at
         FROM intel_runs
         ORDER BY started_at DESC
         LIMIT ?1`,
      )
        .bind(limit)
        .all();
      return jsonResponse({ ok: true, count: rows.results.length, runs: rows.results });
    }

    return jsonResponse({ error: "Not Found" }, 404);
  },

  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    const { hour, minute, dayOfWeek } = getBeijingTimeParts(Date.now());
    const tasks: Array<Promise<unknown>> = [];

    // 凌晨 00:30 光明基地(GM01)菜池昨日基线批量延续
    if (hour === 0 && minute >= 20 && minute < 50) {
      tasks.push(runGm01VegBaselineRollover(env, false));
    }
    // 早上 07:00 GM01 晨间派工审计播报
    if (hour === 7 && minute < 20) {
      tasks.push(runGm01MorningDispatch(env, false));
    }
    // 早上 08:00 全球产业报道
    if (hour === 8 && minute < 20) {
      tasks.push(runIntelPipeline(env, "industry", false));
    }
    // 每周一、三、五 10:00 全球高科技农业政策
    if ([1, 3, 5].includes(dayOfWeek) && hour === 10 && minute < 20) {
      tasks.push(runIntelPipeline(env, "policy", false));
    }
    // 每周一中午 12:00 结算上周（周一至周日）临时工工时
    if (dayOfWeek === 1 && hour === 12 && minute < 20) {
      tasks.push(runGm01WeeklyLaborReport(env, false));
    }
    // 中午 12:30 全球开源数据集抓取
    if (hour === 12 && minute >= 30 && minute < 50) {
      tasks.push(runIntelPipeline(env, "dataset", false));
    }
    // 晚上 20:00 全球学术前沿
    if (hour === 20 && minute < 20) {
      tasks.push(runIntelPipeline(env, "academic", false));
    }
    // 晚上 21:00 光明基地(GM01)鱼池与菜池生产日报
    if (hour === 21 && minute < 20) {
      tasks.push(runGm01DailySummary(env, false));
    }

    if (tasks.length > 0) {
      ctx.waitUntil(Promise.all(tasks));
    }
  },
};

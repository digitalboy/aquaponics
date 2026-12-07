import {
  type AiGatewayConfig,
  type AiUsageContext,
  type ConversationMessage,
  runDecision,
  runInteraction,
} from "@aquaponics/ai";
import {
  checkWritableDate,
  isValidDateStr,
  listActiveWorkers,
  normalizeDuration,
  queryDailyPlans,
  queryLaborLogs,
  queryLaborSummary,
} from "./labor-service";
import {
  type AuthUser,
  type DraftLaborEntry,
  type DraftLaborPayload,
  type DurationMode,
  type Env,
  type LaborWorkLogRow,
  type LaborWorkerRow,
  addDaysToDateStr,
  getBeijingDateStr,
  getBeijingTimeContext,
} from "./types";

async function getGatewayConfig(env: Env): Promise<AiGatewayConfig> {
  const apiKey = await env.GEMINI_API_KEY_SECRET.get();
  return {
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
    gatewayName: env.AI_GATEWAY_NAME || "beike",
    apiKey,
  };
}

function buildUsageContext(
  env: Env,
  user: AuthUser,
  scenario: string,
  sessionId?: string | null,
): AiUsageContext {
  return {
    db: env.CORE_DB,
    service: "ops-hub",
    scenario,
    actorType: "user",
    actorOpenId: user.openId,
    actorName: user.name,
    actorDepartment: user.departmentNames.join(",") || null,
    sessionId: sessionId ?? null,
  };
}

export type OpsIntent =
  | "record_labor"
  | "update_labor"
  | "query_labor"
  | "confirm_submit"
  | "general_chat";

export interface OpsDecisionResult {
  intent: OpsIntent;
  userConfirmedSubmit: boolean;
  isReadyToSubmit: boolean;
}

const VALID_INTENTS: OpsIntent[] = [
  "record_labor",
  "update_labor",
  "query_labor",
  "confirm_submit",
  "general_chat",
];

export async function evaluateOpsIntent(
  env: Env,
  user: AuthUser,
  params: {
    sessionId: string;
    latestUserMessage: string;
    transcriptText: string;
    currentDraft: DraftLaborPayload | null;
  },
): Promise<OpsDecisionResult> {
  const hasReadyDraft =
    Boolean(params.currentDraft) &&
    (params.currentDraft?.entries.length ?? 0) > 0 &&
    (params.currentDraft?.missingItems.length ?? 0) === 0;

  const inputBlock = [
    `【当前已有待提交草稿】${hasReadyDraft ? "有（信息已齐备）" : "无或尚不完整"}`,
    params.currentDraft ? JSON.stringify(params.currentDraft) : "(无草稿)",
    "",
    "【近期对话记录】",
    params.transcriptText,
    "",
    "【用户最新消息】",
    params.latestUserMessage,
  ].join("\n");

  const res = await runDecision({
    config: await getGatewayConfig(env),
    input: inputBlock,
    usageContext: buildUsageContext(env, user, "ops_intent_decision", params.sessionId),
    questions: {
      intent: {
        type: "choice",
        options: VALID_INTENTS,
        instructions:
          "Classify the user's latest intent: 'record_labor' (reporting new or backfilling yesterday's temp labor), 'update_labor' (modifying/deleting already-submitted records), 'query_labor' (asking statistics, worker counts, man-days, or historical records), 'confirm_submit' (explicitly confirming to submit the already-ready draft), or 'general_chat'.",
      },
      user_confirmed_submit: {
        type: "noul",
        instructions:
          "Did the user explicitly tell the assistant to submit/save the already-prepared draft right now (e.g., '确认提交', '好的记下来吧', '提交吧', '没错就按这个记')?",
      },
      is_ready_to_submit: {
        type: "noul",
        instructions:
          "For a labor recording request, are ALL required fields clear (work date, work zone/area, worker names, duration/hours, and task description)?",
      },
    },
  });

  const rawIntent = String(res.answers.intent?.answer ?? "record_labor") as OpsIntent;
  const intent = VALID_INTENTS.includes(rawIntent) ? rawIntent : "record_labor";

  return {
    intent,
    userConfirmedSubmit: Boolean(res.answers.user_confirmed_submit?.answer) && hasReadyDraft,
    isReadyToSubmit: Boolean(res.answers.is_ready_to_submit?.answer),
  };
}

function parseJsonObject<T>(text: string): T | null {
  const cleaned = text
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function handleLaborQueryTurn(
  env: Env,
  user: AuthUser,
  params: {
    sessionId: string;
    latestUserMessage: string;
    previousInteractionId: string | null;
    fallbackHistory: ConversationMessage[];
  },
): Promise<{ reply: string; interactionId: string | null }> {
  const ctx = getBeijingTimeContext();
  const today = ctx.today;
  const yesterday = ctx.yesterday;
  const calendarRef = [
    `用户时区：${ctx.timezoneLabel}`,
    `当前精确时间：${ctx.nowDateTimeStr}（${ctx.weekdayName}）`,
    `统计周规则：每周从周一开始，周日结束`,
    `今天：${ctx.today}（${ctx.weekdayName}）`,
    `昨天：${ctx.yesterday}`,
    `本周（周一至周日）：${ctx.thisWeekStart} 至 ${ctx.thisWeekEnd}`,
    `上周（上周一至上周日）：${ctx.lastWeekStart} 至 ${ctx.lastWeekEnd}`,
    `上上周（周一至周日）：${ctx.twoWeeksAgoStart} 至 ${ctx.twoWeeksAgoEnd}`,
  ].join("\n");

  const recentContext = params.fallbackHistory
    .slice(-6)
    .map((m) => `${m.role === "user" ? user.name : "助手"}：${m.content}`)
    .join("\n");

  const parseSchema = {
    type: "object",
    properties: {
      startDate: { type: "string", description: "YYYY-MM-DD" },
      endDate: { type: "string", description: "YYYY-MM-DD" },
      workerName: { type: ["string", "null"] },
      zone: { type: ["string", "null"] },
      includeDetails: { type: "boolean" },
    },
    required: ["startDate", "endDate", "includeDetails"],
  };

  const workers = await listActiveWorkers(env);
  const rosterNames = workers.map((w) => w.name).join("、");

  const parseResult = await runInteraction({
    config: await getGatewayConfig(env),
    profile: "lightweight",
    input: [
      calendarRef,
      `在册临时工花名册：${rosterNames || "暂无"}`,
      recentContext ? `近期对话上下文：\n${recentContext}` : "",
      `请结合上下文与日历对照表，提取本次要查询的条件：${params.latestUserMessage}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
    systemInstruction:
      "你是基地用工数据查询条件解析器。请严格输出 JSON，直接查用上面日历对照表中的日期范围（严禁自己重新推算“上周/本周”起止日；每周固定从周一开始、周日结束）。若用户用“对/是的/查这个”确认上一轮提到的日期范围，请直接采用该日期范围。若未指明日期，默认查询本周（thisWeekStart 至 today）。若用户语音输入导致人名出现同音错别字（如“莫振权”对应花名册中的“莫振确”），请自动对齐为花名册中的标准姓名填入 workerName。",
    responseFormat: parseSchema,
    temperature: 0.1,
    usageContext: buildUsageContext(env, user, "ops_query_parse", params.sessionId),
  });

  const parsed = parseJsonObject<{
    startDate?: string;
    endDate?: string;
    workerName?: string | null;
    zone?: string | null;
    includeDetails?: boolean;
  }>(parseResult.outputText);

  const startDate =
    parsed?.startDate && isValidDateStr(parsed.startDate) ? parsed.startDate : ctx.lastWeekStart;
  const endDate = parsed?.endDate && isValidDateStr(parsed.endDate) ? parsed.endDate : today;
  const workerName = parsed?.workerName?.trim() || undefined;
  const zone = parsed?.zone?.trim() || undefined;

  const [summary, details, todayPlans] = await Promise.all([
    queryLaborSummary(env, { startDate, endDate, workerName, zone }),
    parsed?.includeDetails !== false
      ? queryLaborLogs(env, { startDate, endDate, workerName, zone, limit: 60 })
      : Promise.resolve([]),
    queryDailyPlans(env, addDaysToDateStr(today, 1)),
  ]);

  const answerResult = await runInteraction({
    config: await getGatewayConfig(env),
    profile: "balanced",
    previousInteractionId: params.previousInteractionId,
    fallbackHistory: params.fallbackHistory,
    systemInstruction: [
      `你是光明基地的运营统计助手。当前与你对话的是「${user.name}」，请直接称呼对方的名字（如“${user.name}，你好”或直接切入重点），绝对不要说“同事您好”或“同事你好”。`,
      `当前基准时间：${ctx.nowDateTimeStr}（${ctx.weekdayName}，${ctx.timezoneLabel}），统计周固定从周一开始、周日结束。`,
      "请用通俗、亲切、条理清晰的中文直接回答问题，并在回答中明确写出本次统计的起止日期。",
      "严格遵守：只能依据下面提供的真实统计结果回答，绝对不要编造任何数字或人名；不要使用任何英文技术术语或代码词。",
      `如果查询区间包含昨天（${yesterday}）且昨天没有任何用工记录，请在回答后主动多问一句：‘昨天（${yesterday}）目前暂无用工记录，请问是昨天没用人，还是忘记登记了？如果需要补录，今天内可以直接告诉我，我帮您补记。’`,
      "若查询其他历史区间内没有记录，请明确告知该时间段暂无用工记录。",
    ].join("\n"),
    input: [
      calendarRef,
      `用户问题：${params.latestUserMessage}`,
      `本次实际查询区间：${startDate} 至 ${endDate}`,
      `汇总数据：${JSON.stringify(summary)}`,
      `明日用工计划：${JSON.stringify(todayPlans)}`,
      details.length > 0 ? `明细记录（最多60条）：${JSON.stringify(details)}` : "明细记录：无",
    ].join("\n\n"),
    temperature: 0.2,
    usageContext: buildUsageContext(env, user, "ops_query_answer", params.sessionId),
  });

  return {
    reply: answerResult.outputText.trim(),
    interactionId: answerResult.interactionId,
  };
}

interface RawAiDraftOutput {
  assistantReply: string;
  draft: {
    workDate: string;
    entries: Array<{
      workerName: string;
      newWorkerPhone?: string | null;
      newWorkerIdCard?: string | null;
      zone: string;
      taskDesc: string;
      durationMode: DurationMode;
      hours: number;
    }>;
    tomorrowPlan: {
      planDate: string;
      plannedHeadcount: number;
      planNote: string;
      plannedWorkers?: string[];
    } | null;
    missingItems: string[];
    notes: string;
  } | null;
}

export async function handleLaborClarificationTurn(
  env: Env,
  user: AuthUser,
  params: {
    sessionId: string;
    latestUserMessage: string;
    previousInteractionId: string | null;
    fallbackHistory: ConversationMessage[];
    currentDraft: DraftLaborPayload | null;
    workers: LaborWorkerRow[];
    recentLogs: LaborWorkLogRow[];
  },
): Promise<{
  reply: string;
  draft: DraftLaborPayload | null;
  draftStatus: "clarifying" | "ready";
  interactionId: string | null;
}> {
  const ctx = getBeijingTimeContext();
  const today = ctx.today;
  const yesterday = ctx.yesterday;
  const yesterdayHasLogs = params.recentLogs.some((r) => r.workDate === yesterday);
  const rosterList = params.workers
    .map((w) => (w.skillTag && w.skillTag !== "普通" ? `${w.name}(${w.skillTag})` : w.name))
    .join("、");

  const outputSchema = {
    type: "object",
    properties: {
      assistantReply: { type: "string" },
      draft: {
        type: ["object", "null"],
        properties: {
          workDate: { type: "string" },
          entries: {
            type: "array",
            items: {
              type: "object",
              properties: {
                workerName: { type: "string" },
                newWorkerPhone: { type: ["string", "null"] },
                newWorkerIdCard: { type: ["string", "null"] },
                zone: { type: "string" },
                taskDesc: { type: "string" },
                durationMode: { type: "string", enum: ["full_day", "half_day", "hourly"] },
                hours: { type: "number" },
              },
              required: ["workerName", "zone", "taskDesc", "durationMode", "hours"],
            },
          },
          tomorrowPlan: {
            type: ["object", "null"],
            properties: {
              planDate: { type: "string" },
              plannedHeadcount: { type: "number" },
              planNote: { type: "string" },
              plannedWorkers: {
                type: "array",
                items: { type: "string" },
              },
            },
            required: ["planDate", "plannedHeadcount", "planNote"],
          },
          missingItems: {
            type: "array",
            items: { type: "string" },
          },
          notes: { type: "string" },
        },
        required: ["workDate", "entries", "missingItems", "notes"],
      },
    },
    required: ["assistantReply", "draft"],
  };

  const roleNote =
    user.role === "admin"
      ? "当前同事是管理员，允许补录或修改任意历史日期的数据。"
      : `当前同事是普通带班同事，系统规定仅允许填报或修改今天（${today}）和昨天（${yesterday}）的数据；若对方试图补录更早日期，请礼貌提示请联系管理员。`;

  const systemInstruction = [
    `你是光明基地的临时工用工登记助手。当前与你对话的是「${user.name}」，请用通俗、亲切的大白话直接称呼对方的名字（如“${user.name}，你好”或直接回复），绝对不要说“同事您好”或“同事你好”，引导对方把临时工出勤情况说清楚，并整理成一人一行的明细草稿。`,
    `当前时间：${ctx.nowDateTimeStr}（${ctx.weekdayName}，${ctx.timezoneLabel}），每周从周一开始、周日结束。今天是 ${today}，昨天是 ${yesterday}。${roleNote}`,
    `当前在册临时工花名册（供参考对齐姓名）：${rosterList || "暂无"}`,
    "拆解规则：",
    "1. 如果同一天不同人干了不同的活、在不同区域或工时不同，必须拆成多条独立的 entries（一人一任务一行）。",
    "2. 每条 entry 必须包含：工人姓名(workerName)、工作区域(zone，如 B2大棚/B3大棚/鱼池区)、具体工作内容(taskDesc)、工时模式(durationMode: full_day=全天8小时, half_day=半天4小时, hourly=按小时) 与 hours。",
    "3. 如果用户还没说清日期（未提今天还是昨天时可默认今天并在回复中确认）、区域、具体人员名单、或者干了全天/半天/几小时，请把缺项写入 missingItems，并在 assistantReply 中用简洁的问句一次性追问清楚。",
    "4. 【语音同音字与新人建档双拦截（极重要）】现场同事大量使用手机语音输入，极易产生同音或近音错别字（如“莫振确”被识别成“莫振权/莫振全”、“魏正强”被识别成“魏志强”）。只要输入的姓名未精确命中花名册，但与花名册中某位工人读音相同/相近，**严禁直接当作新人！** 必须先将该待确认姓名写入 missingItems，并在 assistantReply 中主动向同事确认是不是花名册里的那位。若同事明确说是新来的临时工，**建档必须有人名且同时具备手机号码或身份证号（至少一项），否则必须拦截提交！** 请把缺失手机号/身份证号写入 missingItems，并在 assistantReply 中明确告知：‘【姓名】是新临时工，为防止重名混淆，请提供他的手机号或身份证号（至少一项），补齐后才能建档记入台账。’",
    "5. 【明日用工安排主动追问（登记今天时必填确认）】如果本次登记的是今天（" + today + "）的用工，且用户还没有说明天（" + addDaysToDateStr(today, 1) + "）的安排，**必须追问清楚，不能直接设为 ready！** 请把缺失明日安排写入 missingItems，并在 assistantReply 中主动询问：‘另外确认一下，明天需要安排几位临时工、在哪个区域做什么工作？有没有指定让哪几位师傅来？（如果明天不用人，直接回复“明天不用”即可）’。若用户回复‘明天不用/不安排’，则将 tomorrowPlan 设为 plannedHeadcount=0、planNote='明日暂不安排临时工'、plannedWorkers=[]；若用户说了人数和工作内容但还没确定具体人选，也可通过（plannedWorkers 可留空）；若用户点名了拟派人选（plannedWorkers），同样需核对花名册防同音错字。注意：如果本次只是补录昨天（" + yesterday + "）的记录，则不需要追问明天计划。",
    "6. 如果 missingItems 为空且 entries 至少有 1 条，请在 assistantReply 中清晰复述整理好的记录，并告诉同事：可以直接点击下方的「确认提交入账」按钮，或者直接回复「确认提交」由你帮忙记入台账。",
    yesterdayHasLogs
      ? ""
      : `7. 【顺带提醒补录昨天】系统检测到昨天（${yesterday}）目前没有任何用工记录。如果本次用户是在登记今天（${today}）且还没有提到昨天，请在回复末尾顺带温和提醒一句：‘另外，昨天（${yesterday}）目前还没有用工记录，如果昨天有安排用工忘记填了，也可以告诉我一并帮您补录。’（注意：这只是提醒，不要因此卡住今天的提交）。`,
    "严格要求：绝对不要在回复中使用任何英文技术术语、数据库名词或代码字段名。",
  ].join("\n");

  const input = [
    `当前登录同事：${user.name}`,
    params.currentDraft
      ? `当前草稿状态：${JSON.stringify(params.currentDraft)}`
      : "当前草稿状态：暂无",
    params.recentLogs.length > 0
      ? `今明两天已提交记录参考（防止重复漏记）：${JSON.stringify(params.recentLogs.slice(0, 20))}`
      : "今昨两天暂无已提交记录",
    `用户最新输入：${params.latestUserMessage}`,
  ].join("\n\n");

  const aiRes = await runInteraction({
    config: await getGatewayConfig(env),
    profile: "balanced",
    previousInteractionId: params.previousInteractionId,
    fallbackHistory: params.fallbackHistory,
    systemInstruction,
    input,
    responseFormat: outputSchema,
    temperature: 0.2,
    usageContext: buildUsageContext(env, user, "ops_labor_clarify", params.sessionId),
  });

  const parsed = parseJsonObject<RawAiDraftOutput>(aiRes.outputText);
  if (!parsed) {
    return {
      reply: aiRes.outputText.trim() || "我没太听明白，能再说一下今天有哪些临时工、在哪个区域干了什么活吗？",
      draft: params.currentDraft,
      draftStatus: "clarifying",
      interactionId: aiRes.interactionId,
    };
  }

  let normalizedDraft: DraftLaborPayload | null = null;
  let draftStatus: "clarifying" | "ready" = "clarifying";
  let reply = parsed.assistantReply?.trim() || "请核对以下信息。";

  if (parsed.draft) {
    const workDate = isValidDateStr(parsed.draft.workDate) ? parsed.draft.workDate : today;
    const workerByName = new Map(params.workers.map((w) => [w.name.trim(), w]));
    const entries: DraftLaborEntry[] = (parsed.draft.entries ?? [])
      .filter((e) => e.workerName?.trim())
      .map((e, idx) => {
        const name = e.workerName.trim();
        const matched = workerByName.get(name);
        const norm = normalizeDuration(e.durationMode ?? "full_day", e.hours);
        return {
          tempId: `tmp_${idx + 1}_${Date.now()}`,
          workerName: name,
          matchedWorkerId: matched?.id ?? null,
          isNewWorker: !matched,
          newWorkerPhone: e.newWorkerPhone?.trim() || null,
          newWorkerIdCard: e.newWorkerIdCard?.trim() || null,
          zone: e.zone?.trim() || "",
          taskDesc: e.taskDesc?.trim() || "",
          durationMode: norm.durationMode,
          hours: norm.hours,
          workUnits: norm.workUnits,
        };
      });

    const missingItems = [...(parsed.draft.missingItems ?? [])];
    for (const entry of entries) {
      if (!entry.zone) missingItems.push(`${entry.workerName} 的工作区域`);
      if (!entry.taskDesc) missingItems.push(`${entry.workerName} 的具体工作内容`);
      if (entry.isNewWorker && !entry.newWorkerPhone && !entry.newWorkerIdCard) {
        missingItems.push(`新临时工【${entry.workerName}】需提供手机号或身份证号（至少一项）`);
      }
    }

    const datePermission = checkWritableDate(workDate, user);
    if (!datePermission.ok) {
      missingItems.push(datePermission.message);
      if (!reply.includes("管理员")) {
        reply = `${datePermission.message}\n\n${reply}`;
      }
    }

    const tomorrowPlan =
      parsed.draft.tomorrowPlan &&
      Number.isFinite(parsed.draft.tomorrowPlan.plannedHeadcount)
        ? {
            planDate: isValidDateStr(parsed.draft.tomorrowPlan.planDate)
              ? parsed.draft.tomorrowPlan.planDate
              : addDaysToDateStr(workDate, 1),
            plannedHeadcount: Math.max(0, Math.round(parsed.draft.tomorrowPlan.plannedHeadcount)),
            planNote: parsed.draft.tomorrowPlan.planNote?.trim() || "",
            plannedWorkers: (parsed.draft.tomorrowPlan.plannedWorkers ?? [])
              .map((w) => w.trim())
              .filter(Boolean),
          }
        : null;

    if (workDate === today) {
      if (!tomorrowPlan) {
        missingItems.push("请确认明天需要几个人、做什么工作、拟派谁来（若不用人请回复“明天不用”）");
      } else if (tomorrowPlan.plannedHeadcount > 0 && !tomorrowPlan.planNote) {
        missingItems.push("请补充明天预计安排的工作内容");
      }
    }

    normalizedDraft = {
      workDate,
      entries,
      tomorrowPlan,
      missingItems: [...new Set(missingItems)],
      notes: parsed.draft.notes?.trim() || "",
    };

    if (entries.length > 0 && normalizedDraft.missingItems.length === 0 && datePermission.ok) {
      draftStatus = "ready";
    }
  }

  return {
    reply,
    draft: normalizedDraft,
    draftStatus,
    interactionId: aiRes.interactionId,
  };
}

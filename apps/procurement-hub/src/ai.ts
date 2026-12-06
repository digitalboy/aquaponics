import {
  type AiGatewayConfig,
  type AiUsageContext,
  createGeminiClient,
  extractUsageFromGenerateContent,
  recordAiUsage,
  runDecision,
  runInteraction,
} from "@aquaponics/ai";
import { getEngineeringContext } from "./ssot-context";
import {
  type AssetCategoryCode,
  type AuthUser,
  type ClarificationTurnResult,
  type DecisionEvaluation,
  type DiscoveredAssetAction,
  type DraftProcurementSpec,
  type Env,
  type ExistingAssetSummary,
  type ProcurementCategory,
  type ProcurementMessageRecord,
} from "./types";

const VALID_ASSET_CATEGORIES: AssetCategoryCode[] = [
  "power_ctrl",
  "lab_instrument",
  "hand_tool",
  "consumable",
  "office_facility",
];

function normalizeAssetCategory(raw: unknown): AssetCategoryCode {
  const s = String(raw ?? "").trim() as AssetCategoryCode;
  if (VALID_ASSET_CATEGORIES.includes(s)) return s;
  if (s === ("A" as unknown)) return "power_ctrl";
  if (s === ("B" as unknown)) return "lab_instrument";
  if (s === ("D" as unknown)) return "consumable";
  if (s === ("E" as unknown)) return "office_facility";
  return "hand_tool";
}

const VALID_CATEGORIES: ProcurementCategory[] = [
  "electrical_plc",
  "hydraulic_pump_pipe",
  "sensor_iot",
  "greenhouse_structure",
  "consumable_general",
  "unclear",
];

async function getGatewayConfig(env: Env): Promise<AiGatewayConfig> {
  let apiKey = (env.GOOGLE_AI_STUDIO_API_KEY ?? "").trim();
  if (!apiKey && env.GEMINI_API_KEY_SECRET) {
    apiKey = (await env.GEMINI_API_KEY_SECRET.get()).trim();
  }
  return {
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
    gatewayName: env.AI_GATEWAY_NAME,
    apiKey,
  };
}

function normalizeCategory(raw: unknown): ProcurementCategory {
  const s = String(raw ?? "").trim() as ProcurementCategory;
  return VALID_CATEGORIES.includes(s) ? s : "unclear";
}

function stripJsonFence(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

/**
 * 第一关：调用公共包 @aquaponics/ai 的 Decisions API (gemini-decision-1)
 * 对当前采购需求进行 0-output-token 概率判别，并按硬阈值计算门禁状态。
 */
export async function evaluateProcurementRequirement(
  env: Env,
  params: {
    transcriptText: string;
    currentCategoryHint: ProcurementCategory;
    currentDraftSpec: DraftProcurementSpec | null;
    actor?: AuthUser;
    sessionId?: string;
  },
): Promise<DecisionEvaluation> {
  const ctx = getEngineeringContext(params.currentCategoryHint);
  const inputBlock = [
    "【基地工程规范摘要】",
    ctx.summary,
    "",
    "【当前已整理采购草稿】",
    params.currentDraftSpec ? JSON.stringify(params.currentDraftSpec, null, 2) : "(尚无草稿)",
    "",
    "【用户完整需求对话记录】",
    params.transcriptText,
  ].join("\n");

  const usageContext: AiUsageContext = {
    db: env.PROCUREMENT_DB,
    service: "procurement-hub",
    scenario: "procurement_decision",
    actorType: params.actor ? "user" : "system",
    actorOpenId: params.actor?.openId ?? null,
    actorName: params.actor?.name ?? "system:procurement-hub",
    actorDepartment: params.actor?.departmentNames?.join(",") || null,
    sessionId: params.sessionId ?? null,
  };

  const res = await runDecision({
    config: await getGatewayConfig(env),
    input: inputBlock,
    usageContext,
    questions: {
      category: {
        type: "choice",
        options: VALID_CATEGORIES,
        instructions:
          "Classify the procurement request into the single best engineering category. Use 'unclear' if the item purpose is too vague.",
      },
      clarity_score: {
        type: "score",
        scale: [1, 2, 3, 4, 5],
        instructions:
          "Rate how clear and unambiguous the procurement specification is for searching an exact SKU on Taobao (1=very vague like 'buy a pump', 3=partial specs missing key parameters, 4=clear enough with minor details, 5=fully specified exact model/voltage/size/quantity/invoice).",
      },
      is_spec_clear: {
        type: "noul",
        instructions:
          "Is the specification clear and specific enough right now to search Taobao and select the exact SKU without guessing critical engineering parameters?",
      },
      has_engineering_conflict: {
        type: "noul",
        instructions:
          "Does the user's request conflict with ANY of the base engineering rules above (for example: requesting 12V DIN-rail power supply for the main cabinet which violates ADR-0005, requesting paper labels for humid greenhouse, requesting high-copper chemicals near fish, or unsuitable voltage/material)?",
      },
      is_rational_request: {
        type: "noul",
        instructions:
          "Is this procurement request scientifically rational and appropriate for a commercial aquaponics smart greenhouse?",
      },
      needs_model_or_spec: {
        type: "noul",
        instructions:
          "Is the request still missing an exact model number or critical technical specification (e.g., PLC sub-model, pump head/flow, pipe DN size, sensor range/protocol)?",
      },
      needs_voltage_or_power: {
        type: "noul",
        instructions:
          "If this is an electrical/mechanical/sensor item, is the power supply voltage (e.g., 24V DC vs 220V AC) or power rating still missing? Answer false if not applicable (e.g., passive pipes/tools).",
      },
      needs_quantity: {
        type: "noul",
        instructions: "Is the required purchase quantity still missing or unspecified?",
      },
      needs_invoice_pref: {
        type: "noul",
        instructions:
          "Is the invoice/tax requirement (VAT special invoice vs normal vs no requirement) still completely unmentioned?",
      },
      mentions_existing_asset: {
        type: "noul",
        instructions:
          "Did the user mention that they ALREADY OWN or currently have an existing tool, device, or asset (e.g., 'I already have a crimper', 'we already have one pump'), OR answer a follow-up question about how many of that existing asset they have?",
      },
    },
  });

  const a = res.answers;
  const category = normalizeCategory(a.category?.answer);
  const clarityScore = Number(a.clarity_score?.answer ?? 1);
  const clarityConfidence = Number(a.clarity_score?.confidence ?? 0.75);
  const isSpecClear = Boolean(a.is_spec_clear?.answer);
  const isSpecClearConfidence = Number(a.is_spec_clear?.confidence ?? 0.75);
  const hasEngineeringConflict = Boolean(a.has_engineering_conflict?.answer);
  const conflictConfidence = Number(a.has_engineering_conflict?.confidence ?? 0.75);
  const isRationalRequest =
    a.is_rational_request !== undefined ? Boolean(a.is_rational_request.answer) : true;
  const rationalConfidence = Number(a.is_rational_request?.confidence ?? 0.75);
  const mentionsExistingAsset = Boolean(a.mentions_existing_asset?.answer);

  const missingFlags = {
    needsModelOrSpec: Boolean(a.needs_model_or_spec?.answer),
    needsVoltageOrPower: Boolean(a.needs_voltage_or_power?.answer),
    needsQuantity: Boolean(a.needs_quantity?.answer),
    needsInvoicePref: Boolean(a.needs_invoice_pref?.answer),
  };

  // 硬门禁规则：绝不依赖生成模型口头放行
  let gateStatus: DecisionEvaluation["gateStatus"] = "clarifying";
  if (hasEngineeringConflict || !isRationalRequest) {
    gateStatus = "conflict_warning";
  } else if (
    clarityScore >= 4 &&
    isSpecClear &&
    isSpecClearConfidence >= 0.7 &&
    !missingFlags.needsModelOrSpec &&
    !missingFlags.needsQuantity
  ) {
    gateStatus = "ready";
  }

  return {
    engine: res.engine,
    modelUsed: res.modelUsed,
    fallbackReason: res.fallbackReason,
    category,
    clarityScore,
    clarityConfidence,
    isSpecClear,
    isSpecClearConfidence,
    hasEngineeringConflict,
    conflictConfidence,
    isRationalRequest,
    rationalConfidence,
    mentionsExistingAsset,
    missingFlags,
    gateStatus,
  };
}

/**
 * 第二关：调用公共包 @aquaponics/ai 的 Interactions API (gemini-3.6-flash)
 * 结合 Decisions 判别结果与按品类路由的轻量化基地 SSOT 摘要，输出中文追问与结构化《采购规格书》。
 */
export async function generateClarificationTurn(
  env: Env,
  params: {
    userMessage: string;
    previousInteractionId: string | null;
    history: ProcurementMessageRecord[];
    decision: DecisionEvaluation;
    currentDraftSpec: DraftProcurementSpec | null;
    existingAssets: ExistingAssetSummary[];
    actor?: AuthUser;
    sessionId?: string;
  },
): Promise<ClarificationTurnResult> {
  const ssot = getEngineeringContext(params.decision.category);

  const systemInstruction = [
    "你是光明鱼菜共生数字化生产基地的【资深采购工程顾问】。",
    "你的核心职责是在发出淘宝询价前，帮助同事充分澄清模糊需求、拦截违背基地规范或不科学的采购请求，并输出严谨的结构化《采购规格书》。",
    "",
    "必须遵守以下纪律：",
    "1. 每次追问聚焦最关键的 2~3 个缺失参数，不要一次抛出 8~10 个问题吓跑同事；对每个追问尽量给出基于基地规范的默认推荐选项。",
    "2. 如果 Decisions 判别模型提示存在工程冲突（hasEngineeringConflict=true）或不合理需求（isRationalRequest=false），必须先用清晰、坦诚、有理有据的语气指出具体冲突条款，并给出替代建议；同时告知同事若确有特殊临时需求可在右侧勾选忽略风险强制确认。",
    "3. 如果涉及空间/尺寸数据中标记为 estimated 或 pending_measurement 的字段，严禁编造实测值，必须在 measurementNotices 中显式提醒现场复尺。",
    "4. 针对工业品（如汇川 PLC、传感器、水泵），searchKeyword 必须精炼准确，excludeKeywords 必须包含常见排雷词（如二手、拆机、维修、外壳、定金、专拍）。",
    "5. 【现有资产自动发现与核对】：如果用户在对话中透露自己“已经拥有”某样工具或设备（如压线钳、水泵等），请对照下方的【当前基地已有资产台账】（注意区分物理状态：in_use=在用, idle=闲置, repairing=损坏维修中, lost=遗失, retired=已报废, returned=个人借用已归还）：",
    "   - 若台账中**没有**可用同类资产（0 条，或历史记录均为 lost/retired/returned）：在 discoveredAssets 中输出一条 `create_if_absent`（品牌、型号、价格留空），并在 replyMarkdown 里顺带轻声提示“已顺手帮您把这把/台 XX 记入待补充的资产清单”。",
    "   - 若台账中**已有**同类资产且状态为 `in_use` / `idle`：先不要重复创建！如果用户还没说明总数，必须在 replyMarkdown 中顺便问一句（例如：‘看到台账里之前已有 1 把网线压线钳，请问您现在手里的是同一把，还是总共有两把？’）；若用户已明确回答了实际总数（如两把），则输出 `update_quantity` 并填好 matchAssetId 和最新 quantity。",
    "   - 若台账中同类资产状态为 `repairing`（维修中）：提醒用户台账里有一台正在维修，确认本次是买新机替换还是买维修配件。",
    "   - 【资产准入红线（严禁辅材污染台账）】：散装或已敷设的连接件与辅材（如网线、PVC线槽、桥架直段、线管、水晶头、扎带、螺丝、生料带、单根跳线等）**严禁**记入 discoveredAssets（工程连接由图纸拓扑负责，耗材花销由BOM负责）；只有具有独立实体身份、可单独盘点/维修的工具设备（如压线钳、水泵、交换机、探头），或用户明确表示库房有**整箱/整卷未开封高价值备品**（如“整箱305m屏蔽网线”，以整箱为1个单位记为 consumable）时，才可建档。",
    "   - 本轮若未涉及已有资产盘点，discoveredAssets 传空数组 `[]`。",
    "6. 必须严格输出一个合法的 JSON 对象（不要输出 JSON 以外的额外散文），结构如下：",
    JSON.stringify(
      {
        replyMarkdown: "给同事看的简洁中文回复（支持 Markdown 列表与加粗）",
        quickReplies: ["给同事一键点击的 2~4 个简短快捷回答选项，例如：'24V DC 供电'"],
        discoveredAssets: [
          {
            action: "create_if_absent | update_quantity",
            matchAssetId: "若是 update_quantity 填已有资产 id，否则为 null",
            name: "标准化资产名称（如：网线压线钳）",
            category:
              "power_ctrl(动力电气) | lab_instrument(化验仪器) | hand_tool(工具工器具) | consumable(耗材配件) | office_facility(行政设施)",
            quantity: 1,
            note: "简短来源说明（如：用户称已有但无切断刀片）",
          },
        ],
        draftSpec: {
          itemName: "标准化采购品名",
          searchKeyword: "用于淘宝搜索的精准关键词",
          category: ssot.category,
          brand: "品牌或 null",
          modelOrSku: "具体型号/SKU 或 null",
          voltageOrPower: "供电电压/功率或 null",
          interfaceOrSize: "接口/口径/尺寸或 null",
          quantity: 1,
          unit: "台/个/米/套 或 null",
          needInvoice: "vat_special | vat_normal | no_requirement | unspecified",
          preferTmallOrOfficial: true,
          excludeKeywords: ssot.defaultExcludeKeywords,
          budgetNote: "预算说明或 null（绝不编造金额）",
          targetZoneOrAsset: "应用大棚/设备编号或 null",
          missingItems: ["当前仍缺失的关键参数列表"],
          conflictWarnings: ["工程规范冲突警示列表，无则为空数组"],
          measurementNotices: ["涉及 estimated/pending_measurement 的现场复尺提醒，无则为空数组"],
        },
      },
      null,
      2,
    ),
    "",
    `=== 按品类路由注入的基地 SSOT 工程上下文 (${ssot.title}) ===`,
    ssot.summary,
    "",
    "=== 当前基地已有资产台账（用于核对是否已有同类资产）===",
    params.existingAssets.length > 0
      ? params.existingAssets
          .map(
            (a) =>
              `- id=${a.id} | 名称=${a.name} | 数量=${a.quantity} | 物理状态=${a.lifecycleStatus} | 信息状态=${a.completenessStatus}${a.statusNote ? ` | 状态说明=${a.statusNote}` : ""}${a.sourceNote ? ` | 来源=${a.sourceNote}` : ""}`,
          )
          .join("\n")
      : "(当前资产台账为空，共 0 条记录)",
  ].join("\n");

  const turnInput = [
    `【本轮用户输入】\n${params.userMessage}`,
    "",
    `【Decisions API (gemini-decision-1) 实时判别结果】`,
    JSON.stringify(
      {
        category: params.decision.category,
        clarityScore: params.decision.clarityScore,
        isSpecClear: params.decision.isSpecClear,
        hasEngineeringConflict: params.decision.hasEngineeringConflict,
        isRationalRequest: params.decision.isRationalRequest,
        missingFlags: params.decision.missingFlags,
        gateStatus: params.decision.gateStatus,
      },
      null,
      2,
    ),
    "",
    `【上一轮草稿规格】`,
    params.currentDraftSpec ? JSON.stringify(params.currentDraftSpec, null, 2) : "(首次对话，尚无草稿)",
  ].join("\n");

  const gatewayConfig = await getGatewayConfig(env);
  const actorDept = params.actor?.departmentNames?.join(",") || null;

  // 采购澄清默认使用最经济高效的 lightweight 档位 (gemini-3.5-flash-lite)
  const interactionRes = await runInteraction({
    config: gatewayConfig,
    profile: "lightweight",
    input: turnInput,
    systemInstruction,
    previousInteractionId: params.previousInteractionId,
    fallbackHistory: params.history.map((m) => ({ role: m.role, content: m.content })),
    usageContext: {
      db: env.PROCUREMENT_DB,
      service: "procurement-hub",
      scenario: "procurement_clarify",
      actorType: params.actor ? "user" : "system",
      actorOpenId: params.actor?.openId ?? null,
      actorName: params.actor?.name ?? "system:procurement-hub",
      actorDepartment: actorDept,
      sessionId: params.sessionId ?? null,
    },
    // 【经验教训注释】2026-12-06 实测发现：若 responseFormat 中未将 discoveredAssets 列入 required
    // 且未声明 items.properties，gemini-3.6-flash 会在 replyMarkdown 中口头回复“已记入资产清单”，
    // 但 JSON 中省略 discoveredAssets 字段导致 D1 未实际落库。因此必须显式声明完整 Schema 并列入 required。
    responseFormat: {
      type: "object",
      properties: {
        replyMarkdown: { type: "string" },
        quickReplies: { type: "array", items: { type: "string" } },
        discoveredAssets: {
          type: "array",
          items: {
            type: "object",
            properties: {
              action: { type: "string", enum: ["create_if_absent", "update_quantity"] },
              matchAssetId: { type: ["string", "null"] },
              name: { type: "string" },
              category: {
                type: "string",
                enum: ["power_ctrl", "lab_instrument", "hand_tool", "consumable", "office_facility"],
              },
              quantity: { type: "integer" },
              note: { type: "string" },
            },
            required: ["action", "name", "category", "quantity"],
          },
        },
        draftSpec: { type: "object" },
      },
      required: ["replyMarkdown", "quickReplies", "discoveredAssets", "draftSpec"],
    },
    temperature: 0.2,
  });

  let parsed: {
    replyMarkdown?: string;
    quickReplies?: string[];
    discoveredAssets?: Array<Partial<DiscoveredAssetAction>>;
    draftSpec?: Partial<DraftProcurementSpec>;
  } = {};

  try {
    parsed = JSON.parse(stripJsonFence(interactionRes.outputText));
  } catch {
    parsed = {
      replyMarkdown: interactionRes.outputText || "请补充更具体的型号、供电电压与采购数量。",
      quickReplies: ["24V DC 供电", "需要增值税专票", "采购数量 1 台"],
    };
  }

  const rawSpec = parsed.draftSpec ?? {};
  const draftSpec: DraftProcurementSpec = {
    itemName: String(rawSpec.itemName ?? params.currentDraftSpec?.itemName ?? "待明确采购物料"),
    searchKeyword: String(
      rawSpec.searchKeyword ?? params.currentDraftSpec?.searchKeyword ?? params.userMessage.slice(0, 30),
    ),
    category: normalizeCategory(rawSpec.category ?? params.decision.category),
    brand: rawSpec.brand ? String(rawSpec.brand) : (params.currentDraftSpec?.brand ?? null),
    modelOrSku: rawSpec.modelOrSku
      ? String(rawSpec.modelOrSku)
      : (params.currentDraftSpec?.modelOrSku ?? null),
    voltageOrPower: rawSpec.voltageOrPower
      ? String(rawSpec.voltageOrPower)
      : (params.currentDraftSpec?.voltageOrPower ?? null),
    interfaceOrSize: rawSpec.interfaceOrSize
      ? String(rawSpec.interfaceOrSize)
      : (params.currentDraftSpec?.interfaceOrSize ?? null),
    quantity:
      rawSpec.quantity !== undefined && rawSpec.quantity !== null && Number.isFinite(Number(rawSpec.quantity))
        ? Number(rawSpec.quantity)
        : (params.currentDraftSpec?.quantity ?? null),
    unit: rawSpec.unit ? String(rawSpec.unit) : (params.currentDraftSpec?.unit ?? null),
    needInvoice:
      rawSpec.needInvoice === "vat_special" ||
      rawSpec.needInvoice === "vat_normal" ||
      rawSpec.needInvoice === "no_requirement" ||
      rawSpec.needInvoice === "unspecified"
        ? rawSpec.needInvoice
        : (params.currentDraftSpec?.needInvoice ?? "unspecified"),
    preferTmallOrOfficial:
      typeof rawSpec.preferTmallOrOfficial === "boolean"
        ? rawSpec.preferTmallOrOfficial
        : (params.currentDraftSpec?.preferTmallOrOfficial ?? true),
    excludeKeywords:
      Array.isArray(rawSpec.excludeKeywords) && rawSpec.excludeKeywords.length > 0
        ? rawSpec.excludeKeywords.map(String)
        : ssot.defaultExcludeKeywords,
    budgetNote: rawSpec.budgetNote
      ? String(rawSpec.budgetNote)
      : (params.currentDraftSpec?.budgetNote ?? null),
    targetZoneOrAsset: rawSpec.targetZoneOrAsset
      ? String(rawSpec.targetZoneOrAsset)
      : (params.currentDraftSpec?.targetZoneOrAsset ?? null),
    missingItems: Array.isArray(rawSpec.missingItems) ? rawSpec.missingItems.map(String) : [],
    conflictWarnings: Array.isArray(rawSpec.conflictWarnings)
      ? rawSpec.conflictWarnings.map(String)
      : [],
    measurementNotices: Array.isArray(rawSpec.measurementNotices)
      ? rawSpec.measurementNotices.map(String)
      : [],
  };

  let discoveredAssets: DiscoveredAssetAction[] = Array.isArray(parsed.discoveredAssets)
    ? parsed.discoveredAssets
        .filter((a) => a && typeof a.name === "string" && a.name.trim().length > 0)
        .map((a) => ({
          action: a.action === "update_quantity" ? "update_quantity" : "create_if_absent",
          matchAssetId: a.matchAssetId ? String(a.matchAssetId) : null,
          name: String(a.name).trim(),
          category: normalizeAssetCategory(a.category),
          quantity:
            a.quantity !== undefined && Number.isFinite(Number(a.quantity)) && Number(a.quantity) > 0
              ? Math.round(Number(a.quantity))
              : 1,
          note: a.note ? String(a.note).trim() : "",
        }))
    : [];

  // 双保险兜底：若 Decisions 判别模型已识别到用户提及现有资产，但主澄清输出漏掉了 discoveredAssets，
  // 立即用轻量模型专门提取结构化资产动作，杜绝“嘴上说已记入、数据库却为 0”的假动作。
  if (params.decision.mentionsExistingAsset && discoveredAssets.length === 0) {
    try {
      const ai = createGeminiClient(gatewayConfig);
      const extractPrompt = [
        "从以下对话中提取用户明确提到【已经拥有】的现有工具或设备，并对照已有台账决定动作。",
        "规则：若已有台账中没有同类可用资产（或只有 lost/retired/returned），action=create_if_absent；若已有同类 in_use/idle 资产且用户明确了新总数，action=update_quantity 并填 matchAssetId。",
        "准入红线：散装或已敷设的网线、线槽、线管、水晶头、扎带、螺丝、单根跳线等辅材严禁提取入库（除非明确是整箱/整卷未开封备品），遇到此类辅材请直接返回 []。",
        `用户输入：${params.userMessage}`,
        `AI 回复：${String(parsed.replyMarkdown ?? "")}`,
        `已有台账：${JSON.stringify(params.existingAssets)}`,
        '返回 JSON 数组：[{"action":"create_if_absent"|"update_quantity","matchAssetId":string|null,"name":string,"category":"power_ctrl"|"lab_instrument"|"hand_tool"|"consumable"|"office_facility","quantity":number,"note":string}]',
      ].join("\n");
      const extractStartedMs = Date.now();
      const extractResp = await ai.models.generateContent({
        model: "gemini-3.5-flash-lite",
        contents: extractPrompt,
        config: { responseMimeType: "application/json", temperature: 0.1 },
      });
      await recordAiUsage(
        {
          db: env.PROCUREMENT_DB,
          service: "procurement-hub",
          scenario: "asset_extract",
          actorType: params.actor ? "user" : "system",
          actorOpenId: params.actor?.openId ?? null,
          actorName: params.actor?.name ?? "system:procurement-hub",
          actorDepartment: actorDept,
          sessionId: params.sessionId ?? null,
        },
        {
          engine: "generate_content",
          model: "gemini-3.5-flash-lite",
          usage: extractUsageFromGenerateContent(extractResp),
          latencyMs: Date.now() - extractStartedMs,
          status: "ok",
        },
      );
      const extracted = JSON.parse(stripJsonFence(extractResp.text ?? "[]")) as Array<
        Partial<DiscoveredAssetAction>
      >;
      if (Array.isArray(extracted)) {
        discoveredAssets = extracted
          .filter((a) => a && typeof a.name === "string" && a.name.trim().length > 0)
          .map((a) => ({
            action: a.action === "update_quantity" ? "update_quantity" : "create_if_absent",
            matchAssetId: a.matchAssetId ? String(a.matchAssetId) : null,
            name: String(a.name).trim(),
            category: normalizeAssetCategory(a.category),
            quantity:
              a.quantity !== undefined && Number.isFinite(Number(a.quantity)) && Number(a.quantity) > 0
                ? Math.round(Number(a.quantity))
                : 1,
            note: a.note ? String(a.note).trim() : "对话中自动发现",
          }));
      }
    } catch {
      // 兜底提取失败不阻断主澄清流程
    }
  }

  return {
    replyMarkdown: String(parsed.replyMarkdown ?? "请进一步补充采购规格参数。"),
    draftSpec,
    quickReplies: Array.isArray(parsed.quickReplies)
      ? parsed.quickReplies.map(String).slice(0, 4)
      : [],
    discoveredAssets,
    interactionEngine: interactionRes.engine,
    interactionModel: interactionRes.modelUsed,
    interactionId: interactionRes.interactionId,
    interactionFallbackReason: interactionRes.fallbackReason,
  };
}

import {
  type AiGatewayConfig,
  type AiUsageContext,
  runDecision,
  runInteraction,
} from "@aquaponics/ai";
import {
  type Env,
  type IntelArticleMeta,
  type IntelCategory,
  type IntelEdition,
  type JudgedIntelItem,
  type RawIntelItem,
  type SummarizedIntelItem,
} from "./types";

function getGatewayConfig(env: Env): AiGatewayConfig {
  const apiKey = env.GOOGLE_AI_STUDIO_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GOOGLE_AI_STUDIO_API_KEY is not configured");
  }
  return {
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
    gatewayName: env.AI_GATEWAY_NAME || "beike",
    apiKey,
  };
}

function buildUsageContext(env: Env, scenario: string, sessionId?: string): AiUsageContext {
  return {
    db: env.INTEL_DB,
    service: "agri-intel",
    scenario,
    actorType: "system",
    actorName: "system:agri-intel",
    sessionId: sessionId ?? null,
  };
}

function normalizeCategory(raw: unknown, edition: IntelEdition): IntelCategory {
  const s = String(raw ?? "").trim().toLowerCase();
  if (
    s === "industry_news" ||
    s === "tech_breakthrough" ||
    s === "research_paper" ||
    s === "dataset_release" ||
    s === "policy_regulation"
  ) {
    return s;
  }
  if (s === "irrelevant") return "irrelevant";
  if (edition === "dataset") return "dataset_release";
  if (edition === "policy") return "policy_regulation";
  return edition === "academic" ? "research_paper" : "industry_news";
}

function parseJsonObject<T>(rawText: string): T {
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  return JSON.parse(cleaned || "{}") as T;
}

/**
 * 复用 @aquaponics/ai 的 runDecision (gemini-decision-1 + 自动降级兜底 + ai_usage_logs 审计)
 * 进行 0-output-token 快速相关性与重要性判定。
 */
export async function judgeIntelArticle(
  env: Env,
  item: RawIntelItem & { urlHash: string },
): Promise<JudgedIntelItem> {
  const docInput = [
    `Edition Target: ${item.edition}`,
    `Source: ${item.sourceName}`,
    `Published: ${item.publishedAtUtc}`,
    `Title: ${item.titleRaw}`,
    `Summary: ${item.excerptRaw || "(no excerpt)"}`,
  ].join("\n");

  const editionFocus =
    item.edition === "industry"
      ? "commercial controlled-environment agriculture, aquaponics, hydroponics, aquaculture automation, ag-robotics, AI farm deployment, or major agtech funding/products"
      : item.edition === "academic"
        ? "academic papers, computer vision (YOLO/segmentation/biomass estimation for fish or plants), greenhouse environmental MPC/RL/LLM control, or aquaculture/hydroponics AI research"
        : item.edition === "dataset"
          ? "open-source downloadable datasets (images, videos, sensor time-series, spectral/remote sensing) genuinely useful for agriculture AI, plant disease/phenotyping, fish/aquaculture vision, or greenhouse automation; exclude toy/empty repos or unrelated generic datasets"
          : "national or international government policies, subsidies, grants, action plans, or AI/automation regulations specifically targeting smart agriculture, controlled-environment agriculture, aquaponics/aquaculture modernization, or agricultural AI; strictly exclude generic commodity tariffs, routine trade disputes, or non-tech farm politics";

  const res = await runDecision({
    config: getGatewayConfig(env),
    input: docInput,
    usageContext: buildUsageContext(env, `intel_judge_${item.edition}`, item.urlHash),
    questions: {
      is_relevant: {
        type: "noul",
        instructions: `Is this item genuinely focused on ${editionFocus}? Prioritize aquaponics, aquaculture, smart greenhouse, and agri-vision relevance. Exclude generic lifestyle food stories, unrelated crypto/finance, or empty/noise entries.`,
      },
      category: {
        type: "choice",
        options: [
          "industry_news",
          "tech_breakthrough",
          "research_paper",
          "dataset_release",
          "policy_regulation",
          "irrelevant",
        ],
        instructions: "Pick the single best category for this item.",
      },
      importance: {
        type: "score",
        scale: [1, 2, 3, 4, 5],
        instructions:
          "Rate its practical importance (1=trivial/noise, 3=useful update, 5=major breakthrough, high-value open agricultural/aquaculture dataset with clear annotations, or key industry shift).",
      },
    },
  });

  const relevant = Boolean(res.answers.is_relevant?.answer);
  const score = Number(
    res.answers.importance?.expectedValue ?? res.answers.importance?.answer ?? 0,
  );
  const confidence = Number(
    res.answers.is_relevant?.confidence ?? res.answers.importance?.confidence ?? 0.8,
  );

  return {
    ...item,
    relevant,
    category: normalizeCategory(res.answers.category?.answer, item.edition),
    score: Number.isFinite(score) ? Math.round(score * 100) / 100 : 0,
    confidence: Number.isFinite(confidence) ? Math.round(confidence * 1000) / 1000 : 0.8,
  };
}

/**
 * 复用 @aquaponics/ai 的 runInteraction (lightweight 档位 gemini-3.5-flash-lite + ai_usage_logs 审计)：
 * 一次调用同步生成中文标题、4~5 句中文摘要、2~4 个领域标签，以及数据集/政策结构化元数据。
 */
export async function summarizeIntelArticle(
  env: Env,
  item: JudgedIntelItem,
): Promise<SummarizedIntelItem> {
  const isDataset = item.edition === "dataset" || item.category === "dataset_release";
  const isPolicy = item.edition === "policy" || item.category === "policy_regulation";
  const schemaHint = isDataset
    ? `{"titleZh": "...", "summaryZh": "...", "tags": ["标签1", "标签2"], "datasetMeta": {"modality": "图像/视频/时序/多光谱/文本", "task": "目标检测/语义分割/分类/生物量估计/环控预测", "format": "YOLO/COCO/CSV/Parquet等(未知留空)"}}`
    : isPolicy
      ? `{"titleZh": "...", "summaryZh": "...", "tags": ["标签1", "标签2"], "policyMeta": {"country": "中国/美国/欧盟/新加坡/日本/国际", "agency": "发布机构简称", "policyType": "资金补贴/行动计划/法规监管/行业标准"}}`
      : `{"titleZh": "...", "summaryZh": "...", "tags": ["标签1", "标签2"]}`;

  const summaryRule = isPolicy
    ? `2. summaryZh：严格控制在 4 到 5 句话之间（约 140~220 字），涵盖：政策发布背景与支持方向、关键资金规模/指标或合规要求、以及对国内设施农业/水产养殖/农业 AI 研发与申报的参考价值。`
    : `2. summaryZh：严格控制在 4 到 5 句话之间（约 140~220 字），涵盖：核心内容/方法或数据集构成、关键指标或标注特点、以及对智慧温室/水产养殖/农业 AI 研发的参考价值。`;

  const prompt = [
    `请将下面这篇资料翻译并提炼为中文简报，严格返回 JSON：${schemaHint}。`,
    `要求：`,
    `1. titleZh：准确、简洁的中文标题（不超过 36 个汉字）。`,
    summaryRule,
    `3. tags：给出 2 到 4 个简洁中文领域标签，优先从以下规范标签中选用（也可补充精准词）：水产养殖、温室环控、植物表型、病虫害识别、农业机器人、视觉检测、大模型决策、开源数据集、政策补贴。`,
    `4. 严禁编造原文未提供的数字或结论。`,
    ``,
    `版块：${item.edition}`,
    `来源：${item.sourceName}`,
    `类别：${item.category}`,
    `原标题：${item.titleRaw}`,
    `原文摘要：${item.excerptRaw || "(无摘要，请仅基于标题谨慎概括，不脑补细节)"}`,
  ].join("\n");

  const aiRes = await runInteraction({
    config: getGatewayConfig(env),
    profile: "lightweight",
    systemInstruction:
      "你是一位服务于现代化鱼菜共生与设施农业研发团队的资深情报编辑。请严格按要求输出合法 JSON。",
    input: prompt,
    responseFormat: { type: "object" },
    temperature: 0.2,
    usageContext: buildUsageContext(env, `intel_summarize_${item.edition}`, item.urlHash),
  });

  const parsed = parseJsonObject<{
    titleZh?: string;
    summaryZh?: string;
    tags?: unknown;
    datasetMeta?: {
      modality?: string;
      task?: string;
      format?: string;
    };
    policyMeta?: {
      country?: string;
      agency?: string;
      policyType?: string;
    };
  }>(aiRes.outputText);

  const tags = Array.isArray(parsed.tags)
    ? parsed.tags
        .map((t) => String(t ?? "").trim())
        .filter((t) => t.length > 0 && t.length <= 16)
        .slice(0, 4)
    : [];

  const mergedMeta: IntelArticleMeta | undefined =
    item.meta || parsed.datasetMeta || parsed.policyMeta
      ? {
          ...item.meta,
          ...(parsed.datasetMeta?.modality ? { modality: parsed.datasetMeta.modality.trim() } : {}),
          ...(parsed.datasetMeta?.task ? { task: parsed.datasetMeta.task.trim() } : {}),
          ...(parsed.datasetMeta?.format ? { format: parsed.datasetMeta.format.trim() } : {}),
          ...(parsed.policyMeta?.country ? { country: parsed.policyMeta.country.trim() } : {}),
          ...(parsed.policyMeta?.agency ? { agency: parsed.policyMeta.agency.trim() } : {}),
          ...(parsed.policyMeta?.policyType ? { policyType: parsed.policyMeta.policyType.trim() } : {}),
        }
      : undefined;

  return {
    ...item,
    titleZh: (parsed.titleZh || item.titleRaw).trim(),
    summaryZh: (parsed.summaryZh || item.excerptRaw || item.titleRaw).trim(),
    tags,
    meta: mergedMeta,
  };
}

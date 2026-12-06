export interface D1DatabaseLike {
  prepare(query: string): {
    bind(...values: unknown[]): {
      run(): Promise<unknown>;
    };
  };
}

export interface AiTokenUsage {
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedTokens: number;
  totalTokens: number;
}

export interface AiUsageContext {
  db?: D1DatabaseLike;
  service: string;
  scenario: string;
  actorType: "user" | "system";
  actorOpenId?: string | null;
  actorName: string;
  actorDepartment?: string | null;
  sessionId?: string | null;
}

/**
 * 参考估算单价（美元 / 百万 tokens），用于内部成本台账粗估。
 * 若 Google 官方调整定价，可在此统一更新。
 */
const MODEL_PRICING_PER_1M_USD: Record<string, { input: number; output: number }> = {
  "gemini-3.5-flash-lite": { input: 0.075, output: 0.3 },
  "gemini-3.1-flash-lite": { input: 0.075, output: 0.3 },
  "gemini-3.6-flash": { input: 0.3, output: 1.2 },
  "gemini-3.1-pro-preview": { input: 1.25, output: 5.0 },
  "gemini-decision-1": { input: 0.075, output: 0.0 },
};

export function estimateGeminiCostUsd(model: string, usage: AiTokenUsage): number {
  const pricing = MODEL_PRICING_PER_1M_USD[model] ?? { input: 0.1, output: 0.4 };
  const billableInput = Math.max(0, usage.inputTokens - usage.cachedTokens);
  const cachedCost = (usage.cachedTokens / 1_000_000) * (pricing.input * 0.25);
  const inputCost = (billableInput / 1_000_000) * pricing.input;
  const outputCost = ((usage.outputTokens + usage.thoughtTokens) / 1_000_000) * pricing.output;
  return Math.round((inputCost + cachedCost + outputCost) * 1_000_000) / 1_000_000;
}

export function emptyTokenUsage(): AiTokenUsage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    cachedTokens: 0,
    totalTokens: 0,
  };
}

export function extractUsageFromInteraction(raw: unknown): AiTokenUsage {
  if (!raw || typeof raw !== "object") return emptyTokenUsage();
  const obj = raw as {
    usage?: {
      total_input_tokens?: number;
      total_output_tokens?: number;
      total_thought_tokens?: number;
      total_cached_tokens?: number;
      total_tokens?: number;
      input_tokens?: number;
      output_tokens?: number;
    };
  };
  const u = obj.usage;
  if (!u) return emptyTokenUsage();
  const inputTokens = Number(u.total_input_tokens ?? u.input_tokens ?? 0) || 0;
  const outputTokens = Number(u.total_output_tokens ?? u.output_tokens ?? 0) || 0;
  const thoughtTokens = Number(u.total_thought_tokens ?? 0) || 0;
  const cachedTokens = Number(u.total_cached_tokens ?? 0) || 0;
  const totalTokens =
    Number(u.total_tokens ?? 0) || inputTokens + outputTokens + thoughtTokens;
  return {
    inputTokens,
    outputTokens,
    thoughtTokens,
    cachedTokens,
    totalTokens,
  };
}

export function extractUsageFromGenerateContent(raw: unknown): AiTokenUsage {
  if (!raw || typeof raw !== "object") return emptyTokenUsage();
  const obj = raw as {
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      thoughtsTokenCount?: number;
      cachedContentTokenCount?: number;
      totalTokenCount?: number;
    };
  };
  const m = obj.usageMetadata;
  if (!m) return emptyTokenUsage();
  const inputTokens = Number(m.promptTokenCount ?? 0) || 0;
  const outputTokens = Number(m.candidatesTokenCount ?? 0) || 0;
  const thoughtTokens = Number(m.thoughtsTokenCount ?? 0) || 0;
  const cachedTokens = Number(m.cachedContentTokenCount ?? 0) || 0;
  const totalTokens =
    Number(m.totalTokenCount ?? 0) || inputTokens + outputTokens + thoughtTokens;
  return {
    inputTokens,
    outputTokens,
    thoughtTokens,
    cachedTokens,
    totalTokens,
  };
}

export async function recordAiUsage(
  ctx: AiUsageContext | undefined,
  params: {
    engine: string;
    model: string;
    usage: AiTokenUsage;
    latencyMs: number;
    status: "ok" | "error";
    errorMessage?: string;
  },
): Promise<void> {
  if (!ctx?.db) return;
  const estimatedCostUsd = estimateGeminiCostUsd(params.model, params.usage);
  const createdAt = new Date().toISOString();
  try {
    await ctx.db
      .prepare(
        `INSERT INTO ai_usage_logs (
          service, scenario, engine, model,
          actor_type, actor_open_id, actor_name, actor_department, session_id,
          input_tokens, output_tokens, thought_tokens, cached_tokens, total_tokens,
          estimated_cost_usd, latency_ms, status, error_message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        ctx.service,
        ctx.scenario,
        params.engine,
        params.model,
        ctx.actorType,
        ctx.actorOpenId ?? null,
        ctx.actorName,
        ctx.actorDepartment ?? null,
        ctx.sessionId ?? null,
        params.usage.inputTokens,
        params.usage.outputTokens,
        params.usage.thoughtTokens,
        params.usage.cachedTokens,
        params.usage.totalTokens,
        estimatedCostUsd,
        Math.max(0, Math.round(params.latencyMs)),
        params.status,
        params.errorMessage ? params.errorMessage.slice(0, 500) : null,
        createdAt,
      )
      .run();
  } catch (err) {
    // 审计日志写入失败不应阻断主业务流程
    console.warn("Failed to record ai_usage_logs:", err);
  }
}

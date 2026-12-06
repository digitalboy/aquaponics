import {
  type AiGatewayConfig,
  DEFAULT_DECISION_FALLBACK_MODEL,
  DEFAULT_DECISION_MODEL,
  buildAiGatewayBaseUrl,
  createGeminiClient,
} from "./gateway";
import {
  type AiTokenUsage,
  type AiUsageContext,
  emptyTokenUsage,
  extractUsageFromGenerateContent,
  recordAiUsage,
} from "./usage";

export type DecisionQuestionSpec =
  | {
      type: "noul";
      instructions: string;
    }
  | {
      type: "choice";
      options: string[];
      instructions: string;
    }
  | {
      type: "score";
      scale: number[];
      instructions: string;
    };

export interface DecisionAnswerItem {
  answer: boolean | string | number;
  confidence: number;
  expectedValue?: number;
}

export interface RunDecisionParams {
  config: AiGatewayConfig;
  input: string;
  questions: Record<string, DecisionQuestionSpec>;
  model?: string;
  fallbackModel?: string;
  usageContext?: AiUsageContext;
}

export interface RunDecisionResult {
  engine: "decisions" | "fallback";
  modelUsed: string;
  answers: Record<string, DecisionAnswerItem>;
  usage: AiTokenUsage;
  fallbackReason?: string;
}

function parseNoul(raw: unknown): boolean {
  if (typeof raw === "boolean") return raw;
  const s = String(raw ?? "").trim().toLowerCase();
  return s === "true" || s === "yes" || s === "1";
}

function stripJsonFence(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

/**
 * 调用 Google AI Studio Decisions API (gemini-decision-1) 进行 0-output-token 概率判别；
 * 若网关或端点暂不可用，自动降级为 gemini-3.5-flash-lite 紧凑 JSON 判别，并统一写入 ai_usage_logs。
 */
export async function runDecision(params: RunDecisionParams): Promise<RunDecisionResult> {
  const model = params.model ?? DEFAULT_DECISION_MODEL;
  const fallbackModel = params.fallbackModel ?? DEFAULT_DECISION_FALLBACK_MODEL;
  const apiKey = params.config.apiKey.trim();
  if (!apiKey) {
    throw new Error("GOOGLE_AI_STUDIO_API_KEY is not configured");
  }

  const startedAtMs = Date.now();
  let fallbackReason: string | undefined;

  // 1) 优先调用 Cloudflare AI Gateway 转发的 /v1beta/decisions
  try {
    const res = await fetch(`${buildAiGatewayBaseUrl(params.config)}/v1beta/decisions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        model,
        input: params.input,
        questions: params.questions,
      }),
    });

    if (res.ok) {
      const data = (await res.json()) as {
        decisions?: Record<
          string,
          { answer?: unknown; confidence?: number; expected_value?: number }
        >;
        answers?: Record<
          string,
          { answer?: unknown; confidence?: number; expected_value?: number }
        >;
        usageMetadata?: unknown;
      };
      const rawMap = data.decisions ?? data.answers;
      if (rawMap && Object.keys(rawMap).length > 0) {
        const answers: Record<string, DecisionAnswerItem> = {};
        for (const [key, spec] of Object.entries(params.questions)) {
          const item = rawMap[key];
          if (!item) continue;
          const confidence = Number.isFinite(Number(item.confidence))
            ? Math.round(Number(item.confidence) * 1000) / 1000
            : 0.8;
          if (spec.type === "noul") {
            answers[key] = {
              answer: parseNoul(item.answer),
              confidence,
            };
          } else if (spec.type === "score") {
            const num = Number(item.expected_value ?? item.answer ?? spec.scale[0] ?? 1);
            answers[key] = {
              answer: Number.isFinite(num) ? Math.round(num * 100) / 100 : (spec.scale[0] ?? 1),
              expectedValue: Number.isFinite(Number(item.expected_value))
                ? Number(item.expected_value)
                : undefined,
              confidence,
            };
          } else {
            answers[key] = {
              answer: String(item.answer ?? spec.options[0] ?? ""),
              confidence,
            };
          }
        }
        if (Object.keys(answers).length > 0) {
          const usage = extractUsageFromGenerateContent(data);
          await recordAiUsage(params.usageContext, {
            engine: "decisions",
            model,
            usage,
            latencyMs: Date.now() - startedAtMs,
            status: "ok",
          });
          return {
            engine: "decisions",
            modelUsed: model,
            answers,
            usage,
          };
        }
      }
      fallbackReason = "Decisions API returned empty payload";
    } else {
      const errText = await res.text().catch(() => "");
      fallbackReason = `Decisions API HTTP ${res.status}: ${errText.slice(0, 160)}`;
    }
  } catch (err) {
    fallbackReason = err instanceof Error ? err.message : String(err);
  }

  // 2) 降级兜底：经由同一 AI Gateway 调用 gemini-3.5-flash-lite 输出严格 JSON
  const ai = createGeminiClient(params.config);
  const questionGuide = Object.entries(params.questions)
    .map(([key, spec]) => {
      if (spec.type === "noul") {
        return `- "${key}": {"answer": boolean, "confidence": 0.0..1.0} // ${spec.instructions}`;
      }
      if (spec.type === "choice") {
        return `- "${key}": {"answer": one of ${JSON.stringify(spec.options)}, "confidence": 0.0..1.0} // ${spec.instructions}`;
      }
      return `- "${key}": {"answer": number in ${JSON.stringify(spec.scale)}, "confidence": 0.0..1.0} // ${spec.instructions}`;
    })
    .join("\n");

  const prompt = [
    "You are a strict probabilistic classifier. Evaluate every question against the input.",
    "Return ONLY valid JSON with the exact top-level keys specified below:",
    questionGuide,
    "",
    "--- INPUT ---",
    params.input,
  ].join("\n");

  try {
    const resp = await ai.models.generateContent({
      model: fallbackModel,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        temperature: 0.1,
      },
    });

    const parsed = JSON.parse(stripJsonFence(resp.text ?? "{}")) as Record<
      string,
      { answer?: unknown; confidence?: number } | unknown
    >;

    const answers: Record<string, DecisionAnswerItem> = {};
    for (const [key, spec] of Object.entries(params.questions)) {
      const rawEntry = parsed[key];
      const obj =
        rawEntry && typeof rawEntry === "object" && "answer" in rawEntry
          ? (rawEntry as { answer?: unknown; confidence?: number })
          : { answer: rawEntry, confidence: 0.75 };
      const confidence = Number.isFinite(Number(obj.confidence))
        ? Math.round(Math.min(1, Math.max(0, Number(obj.confidence))) * 1000) / 1000
        : 0.75;
      if (spec.type === "noul") {
        answers[key] = { answer: parseNoul(obj.answer), confidence };
      } else if (spec.type === "score") {
        const num = Number(obj.answer ?? spec.scale[0] ?? 1);
        answers[key] = {
          answer: Number.isFinite(num) ? Math.round(num * 100) / 100 : (spec.scale[0] ?? 1),
          confidence,
        };
      } else {
        const str = String(obj.answer ?? "");
        answers[key] = {
          answer: spec.options.includes(str) ? str : (spec.options[0] ?? ""),
          confidence,
        };
      }
    }

    const usage = extractUsageFromGenerateContent(resp);
    await recordAiUsage(params.usageContext, {
      engine: "fallback",
      model: fallbackModel,
      usage,
      latencyMs: Date.now() - startedAtMs,
      status: "ok",
    });

    return {
      engine: "fallback",
      modelUsed: fallbackModel,
      answers,
      usage,
      fallbackReason,
    };
  } catch (err) {
    await recordAiUsage(params.usageContext, {
      engine: "fallback",
      model: fallbackModel,
      usage: emptyTokenUsage(),
      latencyMs: Date.now() - startedAtMs,
      status: "error",
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

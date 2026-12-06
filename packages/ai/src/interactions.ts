import {
  type AiGatewayConfig,
  type AiModelProfile,
  createGeminiClient,
  resolveInteractionModel,
} from "./gateway";
import {
  type AiTokenUsage,
  type AiUsageContext,
  emptyTokenUsage,
  extractUsageFromGenerateContent,
  extractUsageFromInteraction,
  recordAiUsage,
} from "./usage";

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
}

export interface RunInteractionParams {
  config: AiGatewayConfig;
  input: string;
  systemInstruction: string;
  previousInteractionId?: string | null;
  fallbackHistory?: ConversationMessage[];
  model?: string;
  profile?: AiModelProfile;
  responseFormat?: Record<string, unknown>;
  temperature?: number;
  usageContext?: AiUsageContext;
}

export interface RunInteractionResult {
  engine: "interactions" | "generate_content_fallback";
  modelUsed: string;
  interactionId: string | null;
  outputText: string;
  usage: AiTokenUsage;
  fallbackReason?: string;
}

/**
 * 调用 Gemini Interactions API（默认按 profile 或 gemini-3.6-flash 路由），支持服务端 previous_interaction_id 有状态多轮澄清；
 * 注意：system_instruction / generation_config 属于单次交互作用域，每轮均显式传入。
 * 若 AI Gateway 暂未透传 /v1beta/interactions，平滑降级至同网关 generateContent，并统一写入 ai_usage_logs。
 */
export async function runInteraction(params: RunInteractionParams): Promise<RunInteractionResult> {
  const model = resolveInteractionModel(params.model, params.profile);
  const ai = createGeminiClient(params.config);
  const startedAtMs = Date.now();
  let fallbackReason: string | undefined;

  // 1) 优先调用新版 Interactions API
  try {
    const req: Record<string, unknown> = {
      model,
      input: params.input,
      system_instruction: params.systemInstruction,
      store: true,
      generation_config: {
        temperature: params.temperature ?? 0.2,
      },
    };
    if (params.previousInteractionId) {
      req.previous_interaction_id = params.previousInteractionId;
    }
    if (params.responseFormat) {
      req.response_format = params.responseFormat;
    }

    const interactionsApi = (ai as unknown as {
      interactions?: {
        create: (body: Record<string, unknown>) => Promise<{
          id?: string;
          output_text?: string | null;
          outputs?: Array<{ type?: string; text?: string }>;
          usage?: unknown;
        }>;
      };
    }).interactions;

    if (interactionsApi && typeof interactionsApi.create === "function") {
      const interaction = await interactionsApi.create(req);
      const text =
        interaction.output_text ??
        interaction.outputs
          ?.filter((o) => o.type === "text" && typeof o.text === "string")
          .map((o) => o.text)
          .join("\n") ??
        "";
      if (text.trim()) {
        const usage = extractUsageFromInteraction(interaction);
        await recordAiUsage(params.usageContext, {
          engine: "interactions",
          model,
          usage,
          latencyMs: Date.now() - startedAtMs,
          status: "ok",
        });
        return {
          engine: "interactions",
          modelUsed: model,
          interactionId: interaction.id ?? null,
          outputText: text.trim(),
          usage,
        };
      }
      fallbackReason = "Interactions API returned empty output_text";
    } else {
      fallbackReason = "SDK interactions client unavailable";
    }
  } catch (err) {
    fallbackReason = err instanceof Error ? err.message : String(err);
  }

  // 2) 降级兜底：经由同一 AI Gateway 使用 generateContent（携带精简历史确保多轮连贯）
  const historyBlock = (params.fallbackHistory ?? [])
    .slice(-10)
    .map((m) => `[${m.role === "user" ? "用户" : "采购工程顾问"}]: ${m.content}`)
    .join("\n\n");

  const combinedInput = historyBlock
    ? `【历史对话上下文】\n${historyBlock}\n\n【本轮输入】\n${params.input}`
    : params.input;

  try {
    const resp = await ai.models.generateContent({
      model,
      contents: combinedInput,
      config: {
        systemInstruction: params.systemInstruction,
        responseMimeType: params.responseFormat ? "application/json" : undefined,
        temperature: params.temperature ?? 0.2,
      },
    });
    const usage = extractUsageFromGenerateContent(resp);
    await recordAiUsage(params.usageContext, {
      engine: "generate_content_fallback",
      model,
      usage,
      latencyMs: Date.now() - startedAtMs,
      status: "ok",
    });

    return {
      engine: "generate_content_fallback",
      modelUsed: model,
      interactionId: null,
      outputText: (resp.text ?? "").trim(),
      usage,
      fallbackReason,
    };
  } catch (err) {
    await recordAiUsage(params.usageContext, {
      engine: "generate_content_fallback",
      model,
      usage: emptyTokenUsage(),
      latencyMs: Date.now() - startedAtMs,
      status: "error",
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

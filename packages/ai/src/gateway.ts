import { GoogleGenAI } from "@google/genai";

export interface AiGatewayConfig {
  accountId: string;
  gatewayName: string;
  apiKey: string;
}

export const AI_MODEL_PROFILES = {
  /** 最经济、高吞吐档位：采购澄清、结构化提取、轻量分类 */
  lightweight: "gemini-3.5-flash-lite",
  /** 均衡档位：复杂多模态、Agent 任务 */
  balanced: "gemini-3.6-flash",
  /** 深度推理档位：复杂工程诊断与方案推演 */
  reasoning: "gemini-3.1-pro-preview",
  /** 0-output-token 概率判别模型 */
  decision: "gemini-decision-1",
  /** Decisions 不可用时的极低成本兜底模型 */
  decisionFallback: "gemini-3.5-flash-lite",
} as const;

export type AiModelProfile = "lightweight" | "balanced" | "reasoning";

export const DEFAULT_DECISION_MODEL = AI_MODEL_PROFILES.decision;
export const DEFAULT_DECISION_FALLBACK_MODEL = AI_MODEL_PROFILES.decisionFallback;
export const DEFAULT_INTERACTION_MODEL = AI_MODEL_PROFILES.balanced;

export function resolveInteractionModel(
  explicitModel?: string,
  profile?: AiModelProfile,
): string {
  if (explicitModel?.trim()) return explicitModel.trim();
  if (profile) return AI_MODEL_PROFILES[profile];
  return DEFAULT_INTERACTION_MODEL;
}

/**
 * 构造 Cloudflare AI Gateway 转发 Google AI Studio 的统一 Base URL。
 * 全仓库所有微服务统一经由同一个网关（默认 beike）实现缓存、限流与日志审计。
 */
export function buildAiGatewayBaseUrl(
  config: Pick<AiGatewayConfig, "accountId" | "gatewayName">,
): string {
  const accountId = config.accountId.trim();
  const gatewayName = config.gatewayName.trim();
  if (!accountId || !gatewayName) {
    throw new Error("CLOUDFLARE_ACCOUNT_ID and AI_GATEWAY_NAME are required");
  }
  return `https://gateway.ai.cloudflare.com/v1/${accountId}/${gatewayName}/google-ai-studio`;
}

export function createGeminiClient(config: AiGatewayConfig): GoogleGenAI {
  const apiKey = config.apiKey.trim();
  if (!apiKey) {
    throw new Error("GOOGLE_AI_STUDIO_API_KEY is not configured");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      baseUrl: buildAiGatewayBaseUrl(config),
    },
  });
}

import { GoogleGenAI } from "@google/genai";

export interface AiGatewayConfig {
  accountId: string;
  gatewayName: string;
  apiKey: string;
}

export const DEFAULT_DECISION_MODEL = "gemini-decision-1";
export const DEFAULT_DECISION_FALLBACK_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_INTERACTION_MODEL = "gemini-3.6-flash";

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

export interface FriendlyAiError {
  kind: "location" | "quota" | "timeout" | "unknown";
  retryable: boolean;
  userMessage: string;
}

/**
 * 将底层 AI 网关 / 模型异常（如边缘节点地区限制、额度不足、限流、超时）
 * 转换为面向一线非 IT 同事的通俗中文提示，严禁透出原始英文 JSON 或技术报错。
 */
export function classifyAiError(err: unknown): FriendlyAiError {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const lower = raw.toLowerCase();

  if (
    lower.includes("location is not supported") ||
    lower.includes("failed_precondition") ||
    lower.includes("region")
  ) {
    return {
      kind: "location",
      retryable: true,
      userMessage:
        "智能助手当前连接的网络节点临时受限，请等待 1～2 分钟后点击「重新发送」，通常换一条线路即可恢复。",
    };
  }

  if (
    lower.includes("429") ||
    lower.includes("quota") ||
    lower.includes("resource_exhausted") ||
    lower.includes("rate limit") ||
    lower.includes("billing") ||
    lower.includes("insufficient")
  ) {
    return {
      kind: "quota",
      retryable: true,
      userMessage:
        "智能助手当前访问人数较多或服务额度暂时紧张，请等待 1～2 分钟后点击「重新发送」；若持续出现，请联系管理员处理。",
    };
  }

  if (
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("fetch failed") ||
    lower.includes("502") ||
    lower.includes("503") ||
    lower.includes("504")
  ) {
    return {
      kind: "timeout",
      retryable: true,
      userMessage: "智能助手响应超时，请稍等 1～2 分钟后点击「重新发送」。",
    };
  }

  return {
    kind: "unknown",
    retryable: true,
    userMessage: "智能助手刚才开小差了，请稍等 1～2 分钟后点击「重新发送」。",
  };
}

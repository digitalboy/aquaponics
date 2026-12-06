import type { AuthUser, Env } from "./types";

const TOKEN_CACHE = new Map<string, { user: AuthUser; expiresAtMs: number }>();
const CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * 复用 video-gw.guoshu.dev 的飞书 OAuth 鉴权端点验证 Bearer Token；
 * 附带 5 分钟 Worker 实例内内存缓存，降低重复跨服务往返。
 */
export async function authenticateRequest(request: Request, env: Env): Promise<AuthUser | null> {
  const authHeader = request.headers.get("Authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return null;

  const now = Date.now();
  const cached = TOKEN_CACHE.get(token);
  if (cached && cached.expiresAtMs > now) {
    return cached.user;
  }

  const gatewayUrl = (env.VIDEO_GATEWAY_URL || "https://video-gw.guoshu.dev").replace(/\/+$/, "");
  try {
    const res = await fetch(`${gatewayUrl}/api/internal/admin/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      TOKEN_CACHE.delete(token);
      return null;
    }
    const data = (await res.json()) as {
      user?: { open_id?: string; name?: string };
    };
    const user: AuthUser = {
      openId: data.user?.open_id?.trim() || "internal_admin",
      name: data.user?.name?.trim() || "内部工程师",
    };
    TOKEN_CACHE.set(token, { user, expiresAtMs: now + CACHE_TTL_MS });
    return user;
  } catch {
    return null;
  }
}

export interface AuthHubUser {
  open_id: string;
  name: string;
  en_name?: string | null;
  avatar_url?: string | null;
  job_title?: string | null;
  department_ids: string[];
  department_names: string[];
  primary_department_id?: string | null;
  is_tenant_manager: boolean;
  role: "admin" | "leader" | "member";
  last_login_at?: string | null;
  synced_at?: string;
}

const SESSION_CACHE = new Map<string, { user: AuthHubUser; expiresAtMs: number }>();
const CACHE_TTL_MS = 60 * 1000; // 1 分钟缓存，兼顾性能与离职实时拦截
const DEFAULT_AUTH_HUB_URL = "https://auth.guoshu.dev";

function extractCookieToken(request: Request, name = "gs_session"): string {
  const cookie = request.headers.get("Cookie");
  if (!cookie) return "";
  for (const part of cookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return "";
}

export function extractAuthToken(request: Request, url?: URL): string {
  const authHeader = request.headers.get("Authorization") ?? "";
  if (authHeader.startsWith("Bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const queryToken = url?.searchParams.get("token")?.trim();
  if (queryToken) return queryToken;
  return extractCookieToken(request);
}

/**
 * 向统一认证中心 (auth.guoshu.dev) 校验当前请求的 Cookie (gs_session) 或 Bearer Token。
 * 校验结果包含员工在职状态、角色 (admin/leader/member) 与所属部门列表。
 */
export async function verifyAuthHubSession(
  request: Request,
  options?: { authHubUrl?: string; url?: URL },
): Promise<AuthHubUser | null> {
  const token = extractAuthToken(request, options?.url);
  if (!token) return null;

  const now = Date.now();
  const cached = SESSION_CACHE.get(token);
  if (cached && cached.expiresAtMs > now) {
    return cached.user;
  }

  const baseUrl = (options?.authHubUrl || DEFAULT_AUTH_HUB_URL).replace(/\/+$/, "");
  try {
    const res = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      SESSION_CACHE.delete(token);
      return null;
    }
    const data = (await res.json()) as { ok?: boolean; user?: AuthHubUser };
    if (!data.ok || !data.user?.open_id) {
      SESSION_CACHE.delete(token);
      return null;
    }
    SESSION_CACHE.set(token, { user: data.user, expiresAtMs: now + CACHE_TTL_MS });
    return data.user;
  } catch {
    return null;
  }
}

/**
 * 部门级权限校验：admin 始终放行；其余人员需所属部门名称与 allowedDepartments 有交集。
 */
export function hasDepartmentAccess(
  user: AuthHubUser | null | undefined,
  allowedDepartments: string[],
): boolean {
  if (!user) return false;
  if (user.role === "admin" || user.is_tenant_manager) return true;
  if (allowedDepartments.length === 0) return true;
  return user.department_names.some((dept) => allowedDepartments.includes(dept));
}

export function isAllowedGuoshuOrigin(origin: string | null): string | null {
  if (!origin) return null;
  try {
    const u = new URL(origin);
    if (u.protocol === "https:" && (u.hostname === "guoshu.dev" || u.hostname.endsWith(".guoshu.dev"))) {
      return origin;
    }
    if ((u.protocol === "http:" || u.protocol === "https:") && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) {
      return origin;
    }
  } catch {
    return null;
  }
  return null;
}

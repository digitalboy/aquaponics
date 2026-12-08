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
    if ((u.protocol === "http:" || u.protocol === "https:") && (u.hostname === "localhost" || u.hostname.endsWith(".localhost") || u.hostname === "127.0.0.1")) {
      return origin;
    }
  } catch {
    return null;
  }
  return null;
}

export interface D1LikePreparedStatement {
  bind(...values: unknown[]): D1LikePreparedStatement;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
}

export interface D1LikeDatabase {
  prepare(query: string): D1LikePreparedStatement;
}

export interface OrgDirectoryUser {
  open_id: string;
  union_id: string | null;
  user_id: string | null;
  name: string;
  en_name: string | null;
  avatar_url: string | null;
  job_title: string | null;
  employee_no: string | null;
  department_ids: string[];
  department_names: string[];
  primary_department_id: string | null;
  is_tenant_manager: boolean;
  is_active: boolean;
  is_resigned: boolean;
  role: "admin" | "leader" | "member";
  synced_at: string;
}

export interface OrgDirectoryDepartment {
  open_department_id: string;
  name: string;
  parent_department_id: string;
  leader_open_ids: string[];
  is_active: boolean;
  synced_at: string;
}

function safeParseStrArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function mapOrgUserRow(row: Record<string, unknown>): OrgDirectoryUser {
  const roleRaw = String(row.role ?? "member");
  const role: "admin" | "leader" | "member" =
    roleRaw === "admin" || roleRaw === "leader" ? roleRaw : "member";
  return {
    open_id: String(row.open_id),
    union_id: row.union_id ? String(row.union_id) : null,
    user_id: row.user_id ? String(row.user_id) : null,
    name: String(row.name),
    en_name: row.en_name ? String(row.en_name) : null,
    avatar_url: row.avatar_url ? String(row.avatar_url) : null,
    job_title: row.job_title ? String(row.job_title) : null,
    employee_no: row.employee_no ? String(row.employee_no) : null,
    department_ids: safeParseStrArray(row.department_ids_json as string | null),
    department_names: safeParseStrArray(row.department_names_json as string | null),
    primary_department_id: row.primary_department_id ? String(row.primary_department_id) : null,
    is_tenant_manager: Number(row.is_tenant_manager ?? 0) === 1,
    is_active: Number(row.is_active ?? 0) === 1,
    is_resigned: Number(row.is_resigned ?? 0) === 1,
    role,
    synced_at: String(row.synced_at ?? ""),
  };
}

/**
 * 从共享主库 (guoshu-core-db) 读取全基地飞书员工列表（唯一真相来源 SSOT）。
 * 供各微系统后端直接复用，无需跨域名调用 auth-hub。
 */
export async function listOrgUsers(
  db: D1LikeDatabase,
  options?: { activeOnly?: boolean; departmentId?: string },
): Promise<OrgDirectoryUser[]> {
  const activeOnly = options?.activeOnly !== false;
  const where = activeOnly ? "WHERE is_active = 1 AND is_resigned = 0" : "";
  const { results } = await db
    .prepare(
      `SELECT open_id, union_id, user_id, name, en_name, avatar_url, job_title, employee_no,
              department_ids_json, department_names_json, primary_department_id,
              is_tenant_manager, is_active, is_resigned, role, synced_at
       FROM org_users
       ${where}
       ORDER BY name ASC`,
    )
    .all<Record<string, unknown>>();

  const users = (results ?? []).map(mapOrgUserRow);
  const deptFilter = options?.departmentId?.trim();
  if (!deptFilter) return users;
  return users.filter((u) => u.department_ids.includes(deptFilter) || u.primary_department_id === deptFilter);
}

/** 按飞书 open_id 查询单个员工详情（实时反映在职/离职与部门信息）。 */
export async function getOrgUserByOpenId(
  db: D1LikeDatabase,
  openId: string,
): Promise<OrgDirectoryUser | null> {
  const row = await db
    .prepare(
      `SELECT open_id, union_id, user_id, name, en_name, avatar_url, job_title, employee_no,
              department_ids_json, department_names_json, primary_department_id,
              is_tenant_manager, is_active, is_resigned, role, synced_at
       FROM org_users
       WHERE open_id = ?1`,
    )
    .bind(openId)
    .first<Record<string, unknown>>();
  return row ? mapOrgUserRow(row) : null;
}

/** 从共享主库 (guoshu-core-db) 读取全基地飞书部门树。 */
export async function listOrgDepartments(
  db: D1LikeDatabase,
  options?: { activeOnly?: boolean },
): Promise<OrgDirectoryDepartment[]> {
  const activeOnly = options?.activeOnly !== false;
  const where = activeOnly ? "WHERE is_active = 1" : "";
  const { results } = await db
    .prepare(
      `SELECT open_department_id, name, parent_department_id, leader_open_ids_json, is_active, synced_at
       FROM org_departments
       ${where}
       ORDER BY name ASC`,
    )
    .all<Record<string, unknown>>();

  return (results ?? []).map((d) => ({
    open_department_id: String(d.open_department_id),
    name: String(d.name),
    parent_department_id: String(d.parent_department_id ?? "0"),
    leader_open_ids: safeParseStrArray(d.leader_open_ids_json as string | null),
    is_active: Number(d.is_active ?? 0) === 1,
    synced_at: String(d.synced_at ?? ""),
  }));
}

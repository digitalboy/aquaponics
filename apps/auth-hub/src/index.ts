import { signPayload, verifyPayload } from "./crypto";
import {
  computeUserActive,
  fetchContactUser,
  getTenantAccessToken,
  syncFeishuOrg,
} from "./feishu-sync";
import {
  corsHeaders,
  type Env,
  htmlErrorResponse,
  isAllowedOrigin,
  jsonResponse,
  nowIsoUtc,
  type OAuthStatePayload,
  resolveSecret,
  type SessionPayload,
} from "./types";

const SESSION_COOKIE_NAME = "gs_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 天
const STATE_TTL_MS = 10 * 60 * 1000; // 10 分钟

interface OrgUserRow {
  open_id: string;
  union_id: string | null;
  user_id: string | null;
  name: string;
  en_name: string | null;
  avatar_url: string | null;
  job_title: string | null;
  employee_no: string | null;
  department_ids_json: string;
  department_names_json: string;
  primary_department_id: string | null;
  is_tenant_manager: number;
  is_active: number;
  role: "admin" | "leader" | "member";
  last_login_at: string | null;
  synced_at: string;
}

function sanitizeRedirectUrl(raw: string | null): string {
  const fallback = "https://buy.guoshu.dev";
  if (!raw) return fallback;
  try {
    const u = new URL(raw);
    if (isAllowedOrigin(u.origin)) {
      return u.toString();
    }
  } catch {
    return fallback;
  }
  return fallback;
}

function readCookie(request: Request, name: string): string | null {
  const cookieHeader = request.headers.get("Cookie");
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function extractSessionToken(request: Request): string | null {
  const auth = request.headers.get("Authorization") ?? "";
  if (auth.startsWith("Bearer ")) {
    const t = auth.slice(7).trim();
    if (t) return t;
  }
  return readCookie(request, SESSION_COOKIE_NAME);
}

async function requireActiveUser(
  request: Request,
  env: Env,
): Promise<{ ok: true; user: OrgUserRow } | { ok: false; response: Response }> {
  const token = extractSessionToken(request);
  if (!token) {
    return {
      ok: false,
      response: jsonResponse({ ok: false, error: "未登录，请先使用飞书登录" }, 401, request),
    };
  }
  const secret = await resolveSecret(env.AUTH_SIGNING_SECRET);
  const payload = await verifyPayload<SessionPayload>(token, secret);
  if (!payload || payload.tenant_key !== env.FEISHU_TENANT_KEY) {
    return {
      ok: false,
      response: jsonResponse({ ok: false, error: "登录已过期，请重新登录" }, 401, request),
    };
  }

  const user = await env.CORE_DB.prepare(
    `SELECT open_id, union_id, user_id, name, en_name, avatar_url, job_title, employee_no,
            department_ids_json, department_names_json, primary_department_id,
            is_tenant_manager, is_active, role, last_login_at, synced_at
     FROM org_users
     WHERE open_id = ?`,
  )
    .bind(payload.open_id)
    .first<OrgUserRow>();

  if (!user || user.is_active !== 1) {
    return {
      ok: false,
      response: jsonResponse(
        { ok: false, error: "您的账号已停用或已离职，无法访问系统" },
        401,
        request,
      ),
    };
  }

  return { ok: true, user };
}

function formatPublicUser(u: OrgUserRow) {
  return {
    open_id: u.open_id,
    name: u.name,
    en_name: u.en_name,
    avatar_url: u.avatar_url,
    job_title: u.job_title,
    department_ids: safeParseJsonArray(u.department_ids_json),
    department_names: safeParseJsonArray(u.department_names_json),
    primary_department_id: u.primary_department_id,
    is_tenant_manager: u.is_tenant_manager === 1,
    role: u.role,
    last_login_at: u.last_login_at,
    synced_at: u.synced_at,
  };
}

function safeParseJsonArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    // 1. 健康检查
    if (request.method === "GET" && path === "/api/health") {
      const lastSync = await env.CORE_DB.prepare(
        "SELECT started_at, finished_at, status, departments_synced, users_synced, deactivated_users, error_message FROM org_sync_logs ORDER BY id DESC LIMIT 1",
      ).first();
      return jsonResponse(
        {
          ok: true,
          service: "auth-hub",
          company: env.COMPANY_NAME,
          tenant_key: env.FEISHU_TENANT_KEY,
          last_sync: lastSync ?? null,
        },
        200,
        request,
      );
    }

    // 2. 发起飞书 OAuth 登录
    if (
      request.method === "GET" &&
      (path === "/api/auth/login" || path === "/api/auth/feishu/login")
    ) {
      const redirect = sanitizeRedirectUrl(url.searchParams.get("redirect"));
      const signingSecret = await resolveSecret(env.AUTH_SIGNING_SECRET);
      const statePayload: OAuthStatePayload = {
        redirect,
        nonce: crypto.randomUUID(),
        exp: Date.now() + STATE_TTL_MS,
      };
      const state = await signPayload(statePayload, signingSecret);
      const callbackUrl = `${url.origin}/api/auth/feishu/callback`;
      const feishuAuthUrl = new URL("https://open.feishu.cn/open-apis/authen/v1/authorize");
      feishuAuthUrl.searchParams.set("app_id", env.FEISHU_APP_ID);
      feishuAuthUrl.searchParams.set("redirect_uri", callbackUrl);
      feishuAuthUrl.searchParams.set("state", state);

      return Response.redirect(feishuAuthUrl.toString(), 302);
    }

    // 3. 飞书 OAuth 回调：严格校验企业 tenant_key 与在职状态
    if (request.method === "GET" && path === "/api/auth/feishu/callback") {
      const code = url.searchParams.get("code")?.trim();
      const stateToken = url.searchParams.get("state")?.trim();
      if (!code || !stateToken) {
        return htmlErrorResponse("登录失败", "缺少飞书授权参数，请重新发起登录。", 400);
      }

      const signingSecret = await resolveSecret(env.AUTH_SIGNING_SECRET);
      const state = await verifyPayload<OAuthStatePayload>(stateToken, signingSecret);
      if (!state) {
        return htmlErrorResponse("登录已超时", "本次登录请求已过期，请返回工作台重试。", 400);
      }

      const appSecret = await resolveSecret(env.FEISHU_APP_SECRET);
      if (!appSecret) {
        return htmlErrorResponse("系统未就绪", "认证服务缺少应用密钥配置，请联系管理员。", 500);
      }

      // Step A: 获取 app_access_token
      const appTokenResp = await fetch(
        "https://open.feishu.cn/open-apis/auth/v3/app_access_token/internal",
        {
          method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: JSON.stringify({ app_id: env.FEISHU_APP_ID, app_secret: appSecret }),
        },
      );
      const appTokenData = (await appTokenResp.json()) as {
        code: number;
        msg: string;
        app_access_token?: string;
        tenant_access_token?: string;
      };
      if (appTokenData.code !== 0 || !appTokenData.app_access_token) {
        return htmlErrorResponse("登录失败", "无法连接飞书认证服务，请稍后再试。", 502);
      }

      // Step B: 用 code 换取 user_access_token
      const oidcResp = await fetch(
        "https://open.feishu.cn/open-apis/authen/v1/oidc/access_token",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${appTokenData.app_access_token}`,
            "Content-Type": "application/json; charset=utf-8",
          },
          body: JSON.stringify({ grant_type: "authorization_code", code }),
        },
      );
      const oidcData = (await oidcResp.json()) as {
        code: number;
        msg: string;
        data?: { access_token?: string };
      };
      if (oidcData.code !== 0 || !oidcData.data?.access_token) {
        return htmlErrorResponse("登录失败", "飞书授权码无效或已过期，请重试。", 401);
      }

      // Step C: 获取登录员工基本信息（含企业唯一标识 tenant_key）
      const userInfoResp = await fetch("https://open.feishu.cn/open-apis/authen/v1/user_info", {
        headers: { Authorization: `Bearer ${oidcData.data.access_token}` },
      });
      const userInfoData = (await userInfoResp.json()) as {
        code: number;
        msg: string;
        data?: {
          open_id?: string;
          union_id?: string;
          user_id?: string;
          name?: string;
          en_name?: string;
          avatar_url?: string;
          tenant_key?: string;
        };
      };
      const uInfo = userInfoData.data;
      if (userInfoData.code !== 0 || !uInfo?.open_id) {
        return htmlErrorResponse("登录失败", "未能获取您的飞书账号信息，请重试。", 401);
      }

      // 硬性门槛 1：必须是本公司（国数深圳）账号，拒绝任何外部企业或个人飞书账号
      if (uInfo.tenant_key !== env.FEISHU_TENANT_KEY) {
        return htmlErrorResponse(
          "无法登录",
          `本系统仅限${env.COMPANY_NAME}内部员工使用，您当前登录的飞书账号不属于本公司。`,
          403,
        );
      }

      // Step D: 实时拉取该员工的组织架构详情与在职状态
      const tenantToken = appTokenData.tenant_access_token || (await getTenantAccessToken(env));
      const contactUser = await fetchContactUser(tenantToken, uInfo.open_id);
      const now = nowIsoUtc();

      if (contactUser && !computeUserActive(contactUser)) {
        await env.CORE_DB.prepare(
          `UPDATE org_users SET is_active = 0, is_resigned = ?, is_frozen = ?, is_exited = ?, synced_at = ?
           WHERE open_id = ?`,
        )
          .bind(
            contactUser.status?.is_resigned ? 1 : 0,
            contactUser.status?.is_frozen ? 1 : 0,
            contactUser.status?.is_exited ? 1 : 0,
            now,
            uInfo.open_id,
          )
          .run();
        return htmlErrorResponse(
          "账号已停用",
          "您的企业账号当前未启用或已离职，无法登录系统。如有疑问请联系管理员。",
          403,
        );
      }

      // 解析部门名称与角色
      const deptRows = await env.CORE_DB.prepare(
        "SELECT open_department_id, name, leader_open_ids_json FROM org_departments WHERE is_active = 1",
      ).all<{ open_department_id: string; name: string; leader_open_ids_json: string }>();

      const deptNameMap = new Map<string, string>([["0", env.COMPANY_NAME]]);
      let isLeader = false;
      for (const row of deptRows.results ?? []) {
        deptNameMap.set(row.open_department_id, row.name);
        if (safeParseJsonArray(row.leader_open_ids_json).includes(uInfo.open_id)) {
          isLeader = true;
        }
      }

      const deptIds = contactUser?.department_ids ?? [];
      const deptNames = deptIds.map((id) => deptNameMap.get(id) ?? id);
      const primaryDeptId =
        contactUser?.orders?.find((o) => o.is_primary_dept)?.department_id ?? deptIds[0] ?? "0";
      const isManager = Boolean(contactUser?.is_tenant_manager);
      const role: "admin" | "leader" | "member" = isManager
        ? "admin"
        : isLeader
          ? "leader"
          : "member";
      const displayName = contactUser?.name || uInfo.name || uInfo.open_id;
      const avatarUrl =
        contactUser?.avatar?.avatar_240 ||
        contactUser?.avatar?.avatar_origin ||
        uInfo.avatar_url ||
        null;

      // 立即写入/更新 org_users（确保新入职同事首次登录即刻生效，无需等下一次 30 分钟同步）
      await env.CORE_DB.prepare(
        `INSERT INTO org_users (
          open_id, union_id, user_id, name, en_name, avatar_url, job_title, employee_no,
          department_ids_json, department_names_json, primary_department_id,
          is_tenant_manager, is_activated, is_resigned, is_frozen, is_exited,
          is_active, role, last_login_at, synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, 0, 1, ?, ?, ?)
        ON CONFLICT(open_id) DO UPDATE SET
          union_id = COALESCE(excluded.union_id, org_users.union_id),
          user_id = COALESCE(excluded.user_id, org_users.user_id),
          name = excluded.name,
          en_name = COALESCE(excluded.en_name, org_users.en_name),
          avatar_url = COALESCE(excluded.avatar_url, org_users.avatar_url),
          job_title = COALESCE(excluded.job_title, org_users.job_title),
          employee_no = COALESCE(excluded.employee_no, org_users.employee_no),
          department_ids_json = CASE WHEN excluded.department_ids_json != '[]' THEN excluded.department_ids_json ELSE org_users.department_ids_json END,
          department_names_json = CASE WHEN excluded.department_names_json != '[]' THEN excluded.department_names_json ELSE org_users.department_names_json END,
          primary_department_id = COALESCE(excluded.primary_department_id, org_users.primary_department_id),
          is_tenant_manager = excluded.is_tenant_manager,
          is_active = 1,
          role = excluded.role,
          last_login_at = excluded.last_login_at,
          synced_at = excluded.synced_at`,
      )
        .bind(
          uInfo.open_id,
          contactUser?.union_id ?? uInfo.union_id ?? null,
          contactUser?.user_id ?? uInfo.user_id ?? null,
          displayName,
          contactUser?.en_name ?? uInfo.en_name ?? null,
          avatarUrl,
          contactUser?.job_title ?? null,
          contactUser?.employee_no ?? null,
          JSON.stringify(deptIds),
          JSON.stringify(deptNames),
          primaryDeptId,
          isManager ? 1 : 0,
          role,
          now,
          now,
        )
        .run();

      const sessionToken = await signPayload<SessionPayload>(
        {
          open_id: uInfo.open_id,
          tenant_key: uInfo.tenant_key,
          name: displayName,
          role,
          iat: Date.now(),
          exp: Date.now() + SESSION_TTL_MS,
        },
        signingSecret,
      );

      const targetUrl = new URL(state.redirect);
      // 本地开发或非 guoshu.dev 域名无法共享 .guoshu.dev Cookie，附加 token 参数兜底
      if (targetUrl.hostname === "localhost" || targetUrl.hostname === "127.0.0.1") {
        targetUrl.searchParams.set("token", sessionToken);
      }

      const cookieParts = [
        `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionToken)}`,
        `Domain=${env.ALLOWED_COOKIE_DOMAIN}`,
        "Path=/",
        "HttpOnly",
        "Secure",
        "SameSite=Lax",
        `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
      ];

      return new Response(null, {
        status: 302,
        headers: {
          Location: targetUrl.toString(),
          "Set-Cookie": cookieParts.join("; "),
        },
      });
    }

    // 4. 获取当前登录员工信息（含实时在职校验）
    if (request.method === "GET" && path === "/api/auth/me") {
      const auth = await requireActiveUser(request, env);
      if (!auth.ok) return auth.response;
      return jsonResponse({ ok: true, user: formatPublicUser(auth.user) }, 200, request);
    }

    // 5. 退出登录
    if (request.method === "POST" && path === "/api/auth/logout") {
      return jsonResponse(
        { ok: true },
        200,
        request,
        {
          "Set-Cookie": `${SESSION_COOKIE_NAME}=; Domain=${env.ALLOWED_COOKIE_DOMAIN}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
        },
      );
    }

    // 6. 部门列表（供各子系统做部门鉴权或筛选）
    if (request.method === "GET" && path === "/api/org/departments") {
      const auth = await requireActiveUser(request, env);
      if (!auth.ok) return auth.response;
      const rows = await env.CORE_DB.prepare(
        `SELECT open_department_id, name, parent_department_id, leader_open_ids_json, synced_at
         FROM org_departments
         WHERE is_active = 1
         ORDER BY name ASC`,
      ).all<{
        open_department_id: string;
        name: string;
        parent_department_id: string;
        leader_open_ids_json: string;
        synced_at: string;
      }>();

      return jsonResponse(
        {
          ok: true,
          departments: (rows.results ?? []).map((d) => ({
            open_department_id: d.open_department_id,
            name: d.name,
            parent_department_id: d.parent_department_id,
            leader_open_ids: safeParseJsonArray(d.leader_open_ids_json),
            synced_at: d.synced_at,
          })),
        },
        200,
        request,
      );
    }

    // 7. 在职员工花名册
    if (request.method === "GET" && path === "/api/org/users") {
      const auth = await requireActiveUser(request, env);
      if (!auth.ok) return auth.response;
      const rows = await env.CORE_DB.prepare(
        `SELECT open_id, union_id, user_id, name, en_name, avatar_url, job_title, employee_no,
                department_ids_json, department_names_json, primary_department_id,
                is_tenant_manager, is_active, role, last_login_at, synced_at
         FROM org_users
         WHERE is_active = 1
         ORDER BY name ASC`,
      ).all<OrgUserRow>();

      return jsonResponse(
        {
          ok: true,
          users: (rows.results ?? []).map(formatPublicUser),
        },
        200,
        request,
      );
    }

    // 8. 手动触发飞书组织架构同步（管理员或持有同步密钥）
    if (request.method === "POST" && path === "/api/org/sync") {
      const syncSecretHeader = request.headers.get("X-Sync-Secret")?.trim();
      const signingSecret = await resolveSecret(env.AUTH_SIGNING_SECRET);
      const appSecret = await resolveSecret(env.FEISHU_APP_SECRET);
      let authorized = Boolean(
        syncSecretHeader &&
          ((signingSecret && syncSecretHeader === signingSecret) ||
            (appSecret && syncSecretHeader === appSecret)),
      );

      if (!authorized) {
        const auth = await requireActiveUser(request, env);
        if (!auth.ok) return auth.response;
        if (auth.user.role !== "admin") {
          return jsonResponse({ ok: false, error: "仅管理员可手动触发全量同步" }, 403, request);
        }
        authorized = true;
      }

      if (authorized) {
        const result = await syncFeishuOrg(env);
        return jsonResponse(result, result.ok ? 200 : 500, request);
      }
    }

    return jsonResponse({ ok: false, error: "Not found" }, 404, request);
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(syncFeishuOrg(env));
  },
};

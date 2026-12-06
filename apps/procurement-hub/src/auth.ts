import { verifyAuthHubSession } from "@aquaponics/auth/server";
import type { AuthUser, Env } from "./types";

/**
 * 统一通过 auth.guoshu.dev 校验 Cookie (gs_session) 或 Bearer Token，
 * 确保仅本公司在职员工可访问采购与资产接口；保留对旧版口令 token 的兜底兼容。
 */
export async function authenticateRequest(request: Request, env: Env): Promise<AuthUser | null> {
  const hubUser = await verifyAuthHubSession(request);
  if (hubUser) {
    return {
      openId: hubUser.open_id,
      name: hubUser.name,
      departmentNames: hubUser.department_names,
    };
  }

  // 兜底兼容：若使用旧版口令登录生成的 Bearer token，则回退校验 video-gw
  const authHeader = request.headers.get("Authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return null;

  const gatewayUrl = (env.VIDEO_GATEWAY_URL || "https://video-gw.guoshu.dev").replace(/\/+$/, "");
  try {
    const res = await fetch(`${gatewayUrl}/api/internal/admin/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      user?: { open_id?: string; name?: string };
    };
    return {
      openId: data.user?.open_id?.trim() || "internal_admin",
      name: data.user?.name?.trim() || "内部工程师",
    };
  } catch {
    return null;
  }
}

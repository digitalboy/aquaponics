import { verifyAuthHubSession } from "@aquaponics/auth/server";
import type { AuthUser } from "./types";

/**
 * 通过 auth.guoshu.dev 统一校验 gs_session Cookie 或 Bearer Token，
 * 获取当前登录同事的 open_id、姓名与权限角色 (admin / leader / member)。
 */
export async function authenticateRequest(request: Request): Promise<AuthUser | null> {
  const hubUser = await verifyAuthHubSession(request);
  if (!hubUser) return null;
  return {
    openId: hubUser.open_id,
    name: hubUser.name,
    role: hubUser.role,
    departmentNames: hubUser.department_names,
  };
}

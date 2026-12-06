import { type Env, nowIsoUtc, resolveSecret } from "./types";

const FEISHU_BASE = "https://open.feishu.cn/open-apis";

interface FeishuTokenResp {
  code: number;
  msg: string;
  tenant_access_token?: string;
  app_access_token?: string;
  expire?: number;
}

interface DirectoryDepartment {
  department_id: string;
  name?: { default_value?: string };
  parent_department_id?: string;
  leaders?: Array<{ leader_id?: string; leader_type?: number }>;
}

interface DirectoryDepartmentsResp {
  code: number;
  msg: string;
  data?: {
    departments?: DirectoryDepartment[];
    page_response?: { has_more?: boolean; page_token?: string };
  };
}

interface DirectoryEmployeesResp {
  code: number;
  msg: string;
  data?: {
    employees?: Array<{ base_info?: { employee_id?: string } }>;
    page_response?: { has_more?: boolean; page_token?: string };
  };
}

export interface ContactUser {
  open_id: string;
  union_id?: string;
  user_id?: string;
  name: string;
  en_name?: string;
  avatar?: { avatar_240?: string; avatar_origin?: string };
  job_title?: string;
  employee_no?: string;
  department_ids?: string[];
  orders?: Array<{ department_id?: string; is_primary_dept?: boolean }>;
  is_tenant_manager?: boolean;
  status?: {
    is_activated?: boolean;
    is_exited?: boolean;
    is_frozen?: boolean;
    is_resigned?: boolean;
    is_unjoin?: boolean;
  };
}

interface ContactBatchUsersResp {
  code: number;
  msg: string;
  data?: { items?: ContactUser[] };
}

interface ContactSingleUserResp {
  code: number;
  msg: string;
  data?: { user?: ContactUser };
}

export interface SyncResult {
  ok: boolean;
  started_at: string;
  finished_at: string;
  departments_synced: number;
  users_synced: number;
  deactivated_users: number;
  error?: string;
}

export async function getTenantAccessToken(env: Env): Promise<string> {
  const appSecret = await resolveSecret(env.FEISHU_APP_SECRET);
  if (!appSecret) {
    throw new Error("FEISHU_APP_SECRET is not configured");
  }
  const resp = await fetch(`${FEISHU_BASE}/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      app_id: env.FEISHU_APP_ID,
      app_secret: appSecret,
    }),
  });
  const data = (await resp.json()) as FeishuTokenResp;
  if (data.code !== 0 || !data.tenant_access_token) {
    throw new Error(`Feishu tenant_access_token error (${data.code}): ${data.msg}`);
  }
  return data.tenant_access_token;
}

export async function fetchContactUser(
  tenantToken: string,
  openId: string,
): Promise<ContactUser | null> {
  const resp = await fetch(
    `${FEISHU_BASE}/contact/v3/users/${encodeURIComponent(openId)}?user_id_type=open_id`,
    {
      headers: { Authorization: `Bearer ${tenantToken}` },
    },
  );
  const data = (await resp.json()) as ContactSingleUserResp;
  if (data.code !== 0 || !data.data?.user) {
    return null;
  }
  return data.data.user;
}

/**
 * 经验教训（2026-12-06 实测验证）：
 * 1. 旧版 `contact/v3/departments/0/children` 与 `users/find_by_department` 在新版飞书后台若只配置了
 *    「组织架构-成员与部门」数据权限范围（全部），会报 `40004: no dept authority error`。
 * 2. 新版 `directory/v1/departments/filter` 和 `directory/v1/employees/filter` 可直接拉取全量部门和在职 open_id，
 *    但 `filter.conditions[].value` 必须是 JSON 序列化后的字符串（如 `"true"`、`"1"`），直接传原生布尔或数字会报 635210000 类型不匹配。
 * 3. `directory/v1/employees/filter` 拿姓名/部门需要逐个字段权限，而 `contact/v3/users/batch` 可一次性拿全量资料（含状态、部门、管理员标记）。
 *    因此采用「Directory v1 列举全量 ID + Contact v3 batch 拉详情」的组合方案，最稳定可靠。
 */
async function fetchAllDepartments(tenantToken: string): Promise<DirectoryDepartment[]> {
  const all: DirectoryDepartment[] = [];
  let pageToken = "";
  let hasMore = true;

  while (hasMore) {
    const resp = await fetch(`${FEISHU_BASE}/directory/v1/departments/filter`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tenantToken}`,
        "Content-Type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({
        filter: {
          conditions: [
            {
              field: "enabled_status",
              operator: "eq",
              value: "true",
            },
          ],
        },
        required_fields: ["department_id", "name", "parent_department_id", "leaders"],
        page_request: {
          page_size: 100,
          ...(pageToken ? { page_token: pageToken } : {}),
        },
      }),
    });
    const data = (await resp.json()) as DirectoryDepartmentsResp;
    if (data.code !== 0) {
      throw new Error(`Feishu departments/filter error (${data.code}): ${data.msg}`);
    }
    const items = data.data?.departments ?? [];
    all.push(...items);
    hasMore = Boolean(data.data?.page_response?.has_more);
    pageToken = data.data?.page_response?.page_token ?? "";
    if (!pageToken) hasMore = false;
  }

  return all;
}

async function fetchActiveEmployeeOpenIds(tenantToken: string): Promise<string[]> {
  const ids = new Set<string>();
  let pageToken = "";
  let hasMore = true;

  while (hasMore) {
    const resp = await fetch(`${FEISHU_BASE}/directory/v1/employees/filter`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tenantToken}`,
        "Content-Type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({
        filter: {
          conditions: [
            {
              field: "work_info.staff_status",
              operator: "eq",
              value: "1",
            },
          ],
        },
        required_fields: ["base_info.employee_id"],
        page_request: {
          page_size: 100,
          ...(pageToken ? { page_token: pageToken } : {}),
        },
      }),
    });
    const data = (await resp.json()) as DirectoryEmployeesResp;
    if (data.code !== 0) {
      throw new Error(`Feishu employees/filter error (${data.code}): ${data.msg}`);
    }
    for (const emp of data.data?.employees ?? []) {
      const id = emp.base_info?.employee_id;
      if (id) ids.add(id);
    }
    hasMore = Boolean(data.data?.page_response?.has_more);
    pageToken = data.data?.page_response?.page_token ?? "";
    if (!pageToken) hasMore = false;
  }

  return Array.from(ids);
}

async function fetchUsersBatch(tenantToken: string, openIds: string[]): Promise<ContactUser[]> {
  const results: ContactUser[] = [];
  const chunkSize = 50;

  for (let i = 0; i < openIds.length; i += chunkSize) {
    const chunk = openIds.slice(i, i + chunkSize);
    const params = new URLSearchParams();
    params.set("user_id_type", "open_id");
    for (const id of chunk) {
      params.append("user_ids", id);
    }
    const resp = await fetch(`${FEISHU_BASE}/contact/v3/users/batch?${params.toString()}`, {
      headers: { Authorization: `Bearer ${tenantToken}` },
    });
    const data = (await resp.json()) as ContactBatchUsersResp;
    if (data.code !== 0) {
      throw new Error(`Feishu users/batch error (${data.code}): ${data.msg}`);
    }
    results.push(...(data.data?.items ?? []));
  }

  return results;
}

export function computeUserActive(user: ContactUser): boolean {
  const s = user.status;
  if (!s) return true;
  if (s.is_resigned || s.is_frozen || s.is_exited) return false;
  if (s.is_activated === false) return false;
  return true;
}

export function computeUserRole(
  user: ContactUser,
  leaderIds: Set<string>,
): "admin" | "leader" | "member" {
  if (user.is_tenant_manager) return "admin";
  if (leaderIds.has(user.open_id)) return "leader";
  return "member";
}

export async function syncFeishuOrg(env: Env): Promise<SyncResult> {
  const startedAt = nowIsoUtc();

  try {
    const tenantToken = await getTenantAccessToken(env);
    const departments = await fetchAllDepartments(tenantToken);
    const activeOpenIds = await fetchActiveEmployeeOpenIds(tenantToken);
    const detailedUsers = activeOpenIds.length > 0
      ? await fetchUsersBatch(tenantToken, activeOpenIds)
      : [];

    const syncedAt = nowIsoUtc();
    const deptNameMap = new Map<string, string>();
    const leaderIds = new Set<string>();

    // Ensure root department "0" is always mapped cleanly
    deptNameMap.set("0", env.COMPANY_NAME);

    for (const dept of departments) {
      const name = dept.name?.default_value?.trim() || dept.department_id;
      deptNameMap.set(dept.department_id, name);
      for (const leader of dept.leaders ?? []) {
        if (leader.leader_id) leaderIds.add(leader.leader_id);
      }
    }

    const statements: D1PreparedStatement[] = [];

    // 1. Mark all departments inactive first, then upsert active ones
    statements.push(
      env.CORE_DB.prepare("UPDATE org_departments SET is_active = 0, synced_at = ?").bind(syncedAt),
    );
    for (const dept of departments) {
      const name = dept.name?.default_value?.trim() || dept.department_id;
      const parentId = dept.parent_department_id?.trim() || "0";
      const leadersJson = JSON.stringify(
        (dept.leaders ?? []).map((l) => l.leader_id).filter((id): id is string => Boolean(id)),
      );
      statements.push(
        env.CORE_DB.prepare(
          `INSERT INTO org_departments (
            open_department_id, name, parent_department_id, leader_open_ids_json, is_active, synced_at
          ) VALUES (?, ?, ?, ?, 1, ?)
          ON CONFLICT(open_department_id) DO UPDATE SET
            name = excluded.name,
            parent_department_id = excluded.parent_department_id,
            leader_open_ids_json = excluded.leader_open_ids_json,
            is_active = 1,
            synced_at = excluded.synced_at`,
        ).bind(dept.department_id, name, parentId, leadersJson, syncedAt),
      );
    }

    // 2. Upsert detailed users from contact/v3/users/batch
    const detailedMap = new Map<string, ContactUser>();
    for (const u of detailedUsers) {
      detailedMap.set(u.open_id, u);
      const deptIds = u.department_ids ?? [];
      const deptNames = deptIds.map((id) => deptNameMap.get(id) ?? id);
      const primaryDeptId =
        u.orders?.find((o) => o.is_primary_dept)?.department_id ?? deptIds[0] ?? "0";
      const isActive = computeUserActive(u) ? 1 : 0;
      const role = computeUserRole(u, leaderIds);
      const avatarUrl = u.avatar?.avatar_240 || u.avatar?.avatar_origin || null;

      statements.push(
        env.CORE_DB.prepare(
          `INSERT INTO org_users (
            open_id, union_id, user_id, name, en_name, avatar_url, job_title, employee_no,
            department_ids_json, department_names_json, primary_department_id,
            is_tenant_manager, is_activated, is_resigned, is_frozen, is_exited,
            is_active, role, synced_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(open_id) DO UPDATE SET
            union_id = excluded.union_id,
            user_id = excluded.user_id,
            name = excluded.name,
            en_name = excluded.en_name,
            avatar_url = excluded.avatar_url,
            job_title = excluded.job_title,
            employee_no = excluded.employee_no,
            department_ids_json = excluded.department_ids_json,
            department_names_json = excluded.department_names_json,
            primary_department_id = excluded.primary_department_id,
            is_tenant_manager = excluded.is_tenant_manager,
            is_activated = excluded.is_activated,
            is_resigned = excluded.is_resigned,
            is_frozen = excluded.is_frozen,
            is_exited = excluded.is_exited,
            is_active = excluded.is_active,
            role = excluded.role,
            synced_at = excluded.synced_at`,
        ).bind(
          u.open_id,
          u.union_id ?? null,
          u.user_id ?? null,
          u.name || u.open_id,
          u.en_name ?? null,
          avatarUrl,
          u.job_title ?? null,
          u.employee_no ?? null,
          JSON.stringify(deptIds),
          JSON.stringify(deptNames),
          primaryDeptId,
          u.is_tenant_manager ? 1 : 0,
          u.status?.is_activated === false ? 0 : 1,
          u.status?.is_resigned ? 1 : 0,
          u.status?.is_frozen ? 1 : 0,
          u.status?.is_exited ? 1 : 0,
          isActive,
          role,
          syncedAt,
        ),
      );
    }

    // 3. Deactivate any previously active user who is no longer in Feishu active staff_status=1
    const existingRows = await env.CORE_DB.prepare(
      "SELECT open_id FROM org_users WHERE is_active = 1",
    ).all<{ open_id: string }>();

    const activeSet = new Set(activeOpenIds);
    let deactivatedCount = 0;
    for (const row of existingRows.results ?? []) {
      if (!activeSet.has(row.open_id)) {
        deactivatedCount++;
        statements.push(
          env.CORE_DB.prepare(
            "UPDATE org_users SET is_active = 0, is_resigned = 1, synced_at = ? WHERE open_id = ?",
          ).bind(syncedAt, row.open_id),
        );
      }
    }

    if (statements.length > 0) {
      await env.CORE_DB.batch(statements);
    }

    const finishedAt = nowIsoUtc();
    await env.CORE_DB.prepare(
      `INSERT INTO org_sync_logs (started_at, finished_at, status, departments_synced, users_synced, deactivated_users, error_message)
       VALUES (?, ?, 'ok', ?, ?, ?, NULL)`,
    )
      .bind(startedAt, finishedAt, departments.length, detailedUsers.length, deactivatedCount)
      .run();

    return {
      ok: true,
      started_at: startedAt,
      finished_at: finishedAt,
      departments_synced: departments.length,
      users_synced: detailedUsers.length,
      deactivated_users: deactivatedCount,
    };
  } catch (err) {
    const finishedAt = nowIsoUtc();
    const message = err instanceof Error ? err.message : String(err);
    await env.CORE_DB.prepare(
      `INSERT INTO org_sync_logs (started_at, finished_at, status, departments_synced, users_synced, deactivated_users, error_message)
       VALUES (?, ?, 'error', 0, 0, 0, ?)`,
    )
      .bind(startedAt, finishedAt, message)
      .run()
      .catch(() => undefined);

    return {
      ok: false,
      started_at: startedAt,
      finished_at: finishedAt,
      departments_synced: 0,
      users_synced: 0,
      deactivated_users: 0,
      error: message,
    };
  }
}

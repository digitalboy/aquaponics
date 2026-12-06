import { useCallback, useEffect, useState } from "react";
import type { AuthHubUser } from "./server";

export const DEFAULT_AUTH_HUB_URL = "https://auth.guoshu.dev";

export function buildFeishuLoginUrl(
  redirectUrl = typeof window !== "undefined" ? window.location.href : "/",
  authHubUrl = DEFAULT_AUTH_HUB_URL,
): string {
  const base = authHubUrl.replace(/\/+$/, "");
  return `${base}/api/auth/login?redirect=${encodeURIComponent(redirectUrl)}`;
}

export interface UseGuoshuAuthOptions {
  storageKey: string;
  authHubUrl?: string;
  legacyGatewayUrl?: string;
}

export interface GuoshuAuthState {
  token: string;
  userName: string;
  user: AuthHubUser | null;
  role: "admin" | "leader" | "member" | "";
  departmentNames: string[];
  isAuthenticated: boolean;
  checking: boolean;
  loginError: string;
  startFeishuLogin: () => void;
  loginWithPassword: (password: string) => Promise<boolean>;
  logout: () => void;
}

export function useGuoshuAuth(options: UseGuoshuAuthOptions): GuoshuAuthState {
  const authHubUrl = (options.authHubUrl || DEFAULT_AUTH_HUB_URL).replace(/\/+$/, "");
  const legacyGatewayUrl = (options.legacyGatewayUrl || "https://video-gw.guoshu.dev").replace(/\/+$/, "");

  const [token, setToken] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    const incomingToken = params.get("token") || params.get("feishu_token");
    if (incomingToken) {
      localStorage.setItem(options.storageKey, incomingToken);
      params.delete("token");
      params.delete("feishu_token");
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
      window.history.replaceState({}, "", nextUrl);
      return incomingToken;
    }
    return localStorage.getItem(options.storageKey) || "";
  });

  const [loginError, setLoginError] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get("auth_error");
    if (err) {
      params.delete("auth_error");
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
      window.history.replaceState({}, "", nextUrl);
      return `飞书登录失败：${err}`;
    }
    return "";
  });

  const [user, setUser] = useState<AuthHubUser | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setChecking(true);

    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    // 优先使用 auth.guoshu.dev 的 .guoshu.dev 跨子域 Cookie (credentials: include) 与 Bearer Token
    fetch(`${authHubUrl}/api/auth/me`, {
      credentials: "include",
      headers,
    })
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) {
          const data = (await res.json().catch(() => ({}))) as { user?: AuthHubUser };
          if (data.user) {
            setUser(data.user);
            setIsAuthenticated(true);
            setLoginError("");
            return;
          }
        }
        // 若存在本地旧口令 token，则回退兼容 video-gw 口令校验
        if (token) {
          const legacyRes = await fetch(`${legacyGatewayUrl}/api/internal/admin/me`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (cancelled) return;
          if (legacyRes.ok) {
            const legacyData = (await legacyRes.json().catch(() => ({}))) as {
              user?: { open_id?: string; name?: string };
            };
            setUser({
              open_id: legacyData.user?.open_id || "legacy_admin",
              name: legacyData.user?.name || "内部工程师",
              department_ids: [],
              department_names: [],
              is_tenant_manager: false,
              role: "member",
            });
            setIsAuthenticated(true);
            setLoginError("");
            return;
          }
          if (legacyRes.status === 401) {
            localStorage.removeItem(options.storageKey);
            setToken("");
          }
        }
        setUser(null);
        setIsAuthenticated(false);
      })
      .catch(() => {
        if (!cancelled) {
          setUser(null);
          setIsAuthenticated(false);
        }
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authHubUrl, legacyGatewayUrl, options.storageKey, token]);

  const startFeishuLogin = useCallback(() => {
    const redirect = encodeURIComponent(window.location.href);
    window.location.href = `${authHubUrl}/api/auth/login?redirect=${redirect}`;
  }, [authHubUrl]);

  const loginWithPassword = useCallback(
    async (password: string): Promise<boolean> => {
      setLoginError("");
      try {
        const res = await fetch(`${legacyGatewayUrl}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password }),
        });
        const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
        if (!res.ok || !data.token) {
          setLoginError(data.error || "口令错误或认证失败");
          return false;
        }
        localStorage.setItem(options.storageKey, data.token);
        setToken(data.token);
        return true;
      } catch {
        setLoginError("无法连接认证服务，请检查网络");
        return false;
      }
    },
    [legacyGatewayUrl, options.storageKey],
  );

  const logout = useCallback(() => {
    localStorage.removeItem(options.storageKey);
    setToken("");
    setUser(null);
    setIsAuthenticated(false);
    fetch(`${authHubUrl}/api/auth/logout`, {
      method: "POST",
      credentials: "include",
    }).catch(() => undefined);
  }, [authHubUrl, options.storageKey]);

  return {
    token,
    userName: user?.name || "",
    user,
    role: user?.role || "",
    departmentNames: user?.department_names || [],
    isAuthenticated,
    checking,
    loginError,
    startFeishuLogin,
    loginWithPassword,
    logout,
  };
}

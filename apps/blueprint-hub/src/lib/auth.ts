import { useCallback, useEffect, useState } from "react";

const TOKEN_STORAGE_KEY = "aquaponics_blueprint_token";
export const VIDEO_GATEWAY_URL =
  import.meta.env.VITE_VIDEO_GATEWAY_URL || "https://video-gw.guoshu.dev";

export interface AuthState {
  token: string;
  userName: string;
  isAuthenticated: boolean;
  checking: boolean;
  loginError: string;
  startFeishuLogin: () => void;
  loginWithPassword: (password: string) => Promise<boolean>;
  logout: () => void;
}

export function useAuth(): AuthState {
  const [token, setToken] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    const feishuToken = params.get("feishu_token");
    if (feishuToken) {
      localStorage.setItem(TOKEN_STORAGE_KEY, feishuToken);
      params.delete("feishu_token");
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
      window.history.replaceState({}, "", nextUrl);
      return feishuToken;
    }
    return localStorage.getItem(TOKEN_STORAGE_KEY) || "";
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

  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [userName, setUserName] = useState("");
  const [checking, setChecking] = useState(Boolean(token));

  useEffect(() => {
    if (!token) {
      setIsAuthenticated(false);
      setUserName("");
      setChecking(false);
      return;
    }
    let cancelled = false;
    setChecking(true);
    fetch(`${VIDEO_GATEWAY_URL}/api/internal/admin/me`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) {
          const data = (await res.json().catch(() => ({}))) as { user?: { name?: string } };
          setUserName(data.user?.name || "已登录");
          setIsAuthenticated(true);
          setLoginError("");
        } else if (res.status === 401) {
          localStorage.removeItem(TOKEN_STORAGE_KEY);
          setToken("");
          setUserName("");
          setIsAuthenticated(false);
        } else {
          setIsAuthenticated(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setIsAuthenticated(false);
        }
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const startFeishuLogin = useCallback(() => {
    const redirectUrl = window.location.href;
    window.location.href = `${VIDEO_GATEWAY_URL}/api/auth/feishu/login?redirect=${encodeURIComponent(redirectUrl)}`;
  }, []);

  const loginWithPassword = useCallback(async (password: string): Promise<boolean> => {
    const trimmed = password.trim();
    if (!trimmed) return false;
    setLoginError("");
    try {
      const res = await fetch(`${VIDEO_GATEWAY_URL}/api/internal/admin/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: trimmed }),
      });
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setLoginError(data.error || "口令错误或登录失败");
        return false;
      }
      localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
      setToken(data.token);
      setIsAuthenticated(true);
      return true;
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "网络请求失败");
      return false;
    }
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken("");
    setUserName("");
    setIsAuthenticated(false);
  }, []);

  return {
    token,
    userName,
    isAuthenticated,
    checking,
    loginError,
    startFeishuLogin,
    loginWithPassword,
    logout,
  };
}

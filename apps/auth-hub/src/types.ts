export interface SecretBinding {
  get(): Promise<string>;
}

export interface Env {
  CLOUDFLARE_ACCOUNT_ID: string;
  FEISHU_APP_ID: string;
  FEISHU_TENANT_KEY: string;
  COMPANY_NAME: string;
  ALLOWED_COOKIE_DOMAIN: string;
  CORE_DB: D1Database;
  FEISHU_APP_SECRET: SecretBinding;
  AUTH_SIGNING_SECRET: SecretBinding;
}

export interface SessionPayload {
  open_id: string;
  tenant_key: string;
  name: string;
  role: "admin" | "leader" | "member";
  iat: number;
  exp: number;
}

export interface OAuthStatePayload {
  redirect: string;
  nonce: string;
  exp: number;
}

export function nowIsoUtc(): string {
  return new Date().toISOString();
}

export async function resolveSecret(binding: SecretBinding | string | undefined): Promise<string> {
  if (!binding) return "";
  if (typeof binding === "string") return binding.trim();
  const val = await binding.get();
  return (val ?? "").trim();
}

export function isAllowedOrigin(origin: string | null): string | null {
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

export function corsHeaders(request: Request): Record<string, string> {
  const origin = isAllowedOrigin(request.headers.get("Origin"));
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Sync-Secret",
    "Vary": "Origin",
  };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
  }
  return headers;
}

export function jsonResponse(
  data: unknown,
  status = 200,
  request?: Request,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...(request ? corsHeaders(request) : {}),
      ...(extraHeaders ?? {}),
    },
  });
}

export function htmlErrorResponse(title: string, message: string, status = 403): Response {
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; display: grid; place-items: center; min-height: 100vh; padding: 24px; }
    .card { max-width: 440px; width: 100%; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px; box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06); }
    h1 { font-size: 20px; margin: 0 0 12px; color: #b91c1c; }
    p { font-size: 15px; line-height: 1.6; color: #334155; margin: 0 0 20px; }
    a { display: inline-block; background: #0f172a; color: #fff; text-decoration: none; padding: 10px 16px; border-radius: 8px; font-size: 14px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
    <a href="https://buy.guoshu.dev">返回工作台</a>
  </div>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

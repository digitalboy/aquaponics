import { Lock, LogIn, ShieldCheck } from "lucide-react";
import { type FormEvent, useState } from "react";
import type { AuthState } from "../lib/auth";

export function LoginGate({ auth }: { auth: AuthState }) {
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password.trim() || submitting) return;
    setSubmitting(true);
    try {
      await auth.loginWithPassword(password.trim());
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-foreground">采购需求助手</h1>
            <p className="text-xs text-muted-foreground">请使用飞书账号登录后开始提报采购</p>
          </div>
        </div>

        <p className="mb-5 text-sm leading-relaxed text-muted-foreground">
          进入前请先验证内部团队身份。系统将在发起淘宝询价前，结合光明基地工程规范与图纸完成需求澄清与合规校验。
        </p>

        {auth.loginError && (
          <div className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {auth.loginError}
          </div>
        )}

        <button
          type="button"
          onClick={auth.startFeishuLogin}
          className="mb-5 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition hover:bg-primary/90"
        >
          <LogIn className="h-4 w-4" />
          使用飞书一键登录（推荐）
        </button>

        <div className="relative mb-5">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-border" />
          </div>
          <div className="relative flex justify-center text-xs">
            <span className="bg-card px-2 text-muted-foreground">或使用管理员备用口令</span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="relative">
            <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="输入内部访问口令"
              className="w-full rounded-xl border border-input bg-background py-2 pr-3 pl-9 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-ring/20"
            />
          </div>
          <button
            type="submit"
            disabled={submitting || !password.trim()}
            className="w-full rounded-xl border border-border bg-secondary px-4 py-2 text-sm font-medium text-secondary-foreground transition hover:bg-secondary/80 disabled:opacity-50"
          >
            {submitting ? "验证中..." : "口令登录"}
          </button>
        </form>
      </div>
    </div>
  );
}

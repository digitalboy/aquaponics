import { Lock, LogIn } from "lucide-react";
import { useState, type FormEvent } from "react";
import type { AuthState } from "../lib/auth";

interface LoginGateProps {
  auth: AuthState;
  title?: string;
  description?: string;
}

export function LoginGate({
  auth,
  title = "内部工程图纸需登录后查看",
  description = "为防止强弱电接线图、内网 IP 与监控拓扑通过现场二维码外泄，工程详图仅对内部工程师与运维人员开放。",
}: LoginGateProps) {
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password.trim()) return;
    setSubmitting(true);
    try {
      await auth.loginWithPassword(password);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-md rounded-xl border border-border bg-card p-6 shadow-lg">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/15 text-primary">
          <Lock className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
      </div>

      {auth.loginError && (
        <div className="mt-4 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {auth.loginError}
        </div>
      )}

      <div className="mt-5 space-y-4">
        <button
          type="button"
          onClick={auth.startFeishuLogin}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-90"
        >
          <LogIn className="h-4 w-4" />
          使用飞书内部账号一键登录
        </button>

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-border" />
          <span className="mx-3 text-[11px] text-muted-foreground">或使用备用口令</span>
          <div className="flex-grow border-t border-border" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-2.5">
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="输入运维备用口令"
            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:border-ring"
          />
          <button
            type="submit"
            disabled={submitting || !password.trim()}
            className="w-full rounded-lg border border-border bg-secondary px-4 py-2 text-sm font-medium text-secondary-foreground transition hover:bg-secondary/80 disabled:opacity-50"
          >
            {submitting ? "正在验证..." : "口令登录"}
          </button>
        </form>
      </div>
    </div>
  );
}

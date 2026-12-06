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
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-600 text-white">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-slate-900">智能采购意图澄清工作台</h1>
            <p className="text-xs text-slate-500">buy.guoshu.dev · 复用飞书企业 SSO 登录</p>
          </div>
        </div>

        <p className="mb-5 text-sm leading-relaxed text-slate-600">
          进入前请先验证内部团队身份。系统将在发起淘宝询价前，结合光明基地工程规范与图纸完成需求澄清与合规校验。
        </p>

        {auth.loginError && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {auth.loginError}
          </div>
        )}

        <button
          type="button"
          onClick={auth.startFeishuLogin}
          className="mb-5 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-emerald-700"
        >
          <LogIn className="h-4 w-4" />
          使用飞书一键登录（推荐）
        </button>

        <div className="relative mb-5">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-slate-200" />
          </div>
          <div className="relative flex justify-center text-xs">
            <span className="bg-white px-2 text-slate-400">或使用管理员备用口令</span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="relative">
            <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="输入内部访问口令"
              className="w-full rounded-xl border border-slate-300 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
            />
          </div>
          <button
            type="submit"
            disabled={submitting || !password.trim()}
            className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
          >
            {submitting ? "验证中..." : "口令登录"}
          </button>
        </form>
      </div>
    </div>
  );
}

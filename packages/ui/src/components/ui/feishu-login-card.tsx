import { LogIn, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
import { Button } from "./button";
import { Card } from "./card";

export interface FeishuLoginCardProps {
  title: string;
  description: string;
  buttonText?: string;
  loginError?: string;
  onLogin: () => void;
  icon?: ReactNode;
  fullscreen?: boolean;
  className?: string;
}

/**
 * 全仓库通用的飞书统一登录引导卡片，供各业务工作台复用。
 */
export function FeishuLoginCard({
  title,
  description,
  buttonText = "前往飞书统一登录",
  loginError,
  onLogin,
  icon,
  fullscreen = true,
  className,
}: FeishuLoginCardProps) {
  const card = (
    <Card className={cn("w-full max-w-md p-6 text-center shadow-sm", className)}>
      <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
        {icon ?? <ShieldCheck className="h-6 w-6" />}
      </div>
      <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-600">{description}</p>

      {loginError && (
        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-left text-xs text-red-700">
          {loginError}
        </div>
      )}

      <Button
        type="button"
        onClick={onLogin}
        className="mt-5 h-10 w-full bg-emerald-600 text-sm font-medium text-white hover:bg-emerald-700"
      >
        <LogIn className="mr-2 h-4 w-4" />
        {buttonText}
      </Button>
    </Card>
  );

  if (!fullscreen) return card;

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      {card}
    </div>
  );
}

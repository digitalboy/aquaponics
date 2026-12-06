import { Database, Loader2, ShieldCheck, Sparkles } from "lucide-react";
import { cn } from "../../lib/utils";

export type LoadingScene = "default" | "db-read" | "db-write" | "ai" | "auth";
export type LoadingSize = "sm" | "md" | "lg";

const DEFAULT_SCENE_LABELS: Record<LoadingScene, string> = {
  default: "加载中，请稍候...",
  "db-read": "正在读取数据库...",
  "db-write": "正在写入数据库...",
  ai: "AI 正在分析推理...",
  auth: "正在校验身份认证...",
};

const SIZE_CLASSES: Record<LoadingSize, string> = {
  sm: "h-3.5 w-3.5",
  md: "h-4 w-4",
  lg: "h-6 w-6",
};

function SceneBadgeIcon({ scene, size }: { scene: LoadingScene; size: LoadingSize }) {
  const iconCls = cn(SIZE_CLASSES[size], "text-emerald-600");
  if (scene === "db-read" || scene === "db-write") {
    return <Database className={iconCls} />;
  }
  if (scene === "ai") {
    return <Sparkles className={iconCls} />;
  }
  if (scene === "auth") {
    return <ShieldCheck className={iconCls} />;
  }
  return null;
}

export interface LoadingSpinnerProps {
  size?: LoadingSize;
  className?: string;
}

export function LoadingSpinner({ size = "md", className }: LoadingSpinnerProps) {
  return (
    <Loader2
      aria-hidden="true"
      className={cn("animate-spin text-emerald-600", SIZE_CLASSES[size], className)}
    />
  );
}

export interface LoadingStateProps {
  scene?: LoadingScene;
  label?: string;
  description?: string;
  variant?: "inline" | "card" | "fullscreen";
  size?: LoadingSize;
  className?: string;
}

/**
 * 全仓库通用的加载状态组件，统一覆盖读库、写库、AI 推理与鉴权等待场景。
 */
export function LoadingState({
  scene = "default",
  label,
  description,
  variant = "inline",
  size = "md",
  className,
}: LoadingStateProps) {
  const text = label ?? DEFAULT_SCENE_LABELS[scene];

  if (variant === "fullscreen") {
    return (
      <div
        role="status"
        aria-live="polite"
        className={cn(
          "flex min-h-screen flex-col items-center justify-center bg-background px-4 text-center text-foreground",
          className,
        )}
      >
        <div className="flex items-center gap-3 rounded-2xl border border-border bg-card px-6 py-4 text-card-foreground shadow-xs">
          <LoadingSpinner size="lg" />
          <div className="text-left">
            <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
              <SceneBadgeIcon scene={scene} size="sm" />
              <span>{text}</span>
            </div>
            {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
          </div>
        </div>
      </div>
    );
  }

  if (variant === "card") {
    return (
      <div
        role="status"
        aria-live="polite"
        className={cn(
          "flex items-start gap-2.5 rounded-2xl border border-border bg-card px-4 py-3 text-card-foreground shadow-xs",
          className,
        )}
      >
        <LoadingSpinner size={size} className="mt-0.5 shrink-0" />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <SceneBadgeIcon scene={scene} size="sm" />
            <span>{text}</span>
          </div>
          {description && (
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{description}</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn("inline-flex items-center gap-2 text-xs text-muted-foreground", className)}
    >
      <LoadingSpinner size={size} className="shrink-0" />
      <SceneBadgeIcon scene={scene} size="sm" />
      <span>{text}</span>
    </div>
  );
}

export interface LoadingOverlayProps {
  visible: boolean;
  scene?: LoadingScene;
  label?: string;
  description?: string;
  className?: string;
}

/**
 * 局部区域遮罩加载组件：用于切换会话读库、表单提交写库等操作时防连点并提供即时反馈。
 */
export function LoadingOverlay({
  visible,
  scene = "default",
  label,
  description,
  className,
}: LoadingOverlayProps) {
  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "absolute inset-0 z-20 flex items-center justify-center bg-background/75 backdrop-blur-[1px]",
        className,
      )}
    >
      <LoadingState
        scene={scene}
        label={label}
        description={description}
        variant="card"
        size="md"
      />
    </div>
  );
}

export interface SkeletonBlockProps {
  lines?: number;
  className?: string;
}

export function SkeletonBlock({ lines = 3, className }: SkeletonBlockProps) {
  return (
    <div aria-hidden="true" className={cn("space-y-2.5", className)}>
      {Array.from({ length: lines }).map((_, idx) => (
        <div
          key={idx}
          className={cn(
            "h-12 animate-pulse rounded-xl bg-muted",
            idx === lines - 1 && "opacity-70",
          )}
        />
      ))}
    </div>
  );
}

import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "./button";

export type ThemeMode = "light" | "dark";

const STORAGE_KEY = "guoshu-theme";

function readInitialTheme(defaultTheme: ThemeMode): ThemeMode {
  if (typeof window === "undefined") return defaultTheme;
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // 忽略隐私模式等存储受限情况
  }
  return defaultTheme;
}

export interface ThemeToggleProps {
  defaultTheme?: ThemeMode;
  className?: string;
}

/**
 * 统一亮色/暗色主题切换按钮。
 * 通过在 html 根节点切换 .dark 类驱动 @aquaponics/ui/theme.css 双色主题。
 */
export function ThemeToggle({ defaultTheme = "light", className }: ThemeToggleProps) {
  const [theme, setTheme] = useState<ThemeMode>(() => readInitialTheme(defaultTheme));

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // 忽略存储写入异常
    }
  }, [theme]);

  const toggle = () => setTheme((prev) => (prev === "dark" ? "light" : "dark"));

  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      onClick={toggle}
      className={className}
      title={theme === "dark" ? "切换为亮色模式" : "切换为暗色模式"}
      aria-label={theme === "dark" ? "切换为亮色模式" : "切换为暗色模式"}
    >
      {theme === "dark" ? <Sun /> : <Moon />}
    </Button>
  );
}

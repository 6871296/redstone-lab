// 主题切换：日间 / 夜间 / 跟随系统，选择持久化到 localStorage
// - 根元素 class：暗色加 `.dark`（点亮 Tailwind dark: 变体），亮色加 `.light`（切换 CSS 变量组）
// - "跟随系统"（默认）时监听系统偏好变化实时切换；手动选择日间/夜间后以用户选择为准
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export type Theme = "light" | "dark";
export type ThemeMode = Theme | "system";

const STORAGE_KEY = "redstone-lab-theme";

function systemTheme(): Theme {
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/** 读取持久化的模式；未存/非法值 = 跟随系统 */
function storedMode(): ThemeMode {
  const s = localStorage.getItem(STORAGE_KEY);
  return s === "light" || s === "dark" ? s : "system";
}

function applyThemeClass(theme: Theme) {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.classList.toggle("light", theme === "light");
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "light" ? "#f1eee7" : "#050810");
}

const ThemeCtx = createContext<{
  theme: Theme;
  mode: ThemeMode;
  setMode: (m: ThemeMode) => void;
}>({
  theme: "dark",
  mode: "system",
  setMode: () => {},
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  // 初始值与 index.html 的防闪烁内联脚本保持一致（localStorage 优先，其次系统）
  const [mode, setModeState] = useState<ThemeMode>(storedMode);
  const [sysTheme, setSysTheme] = useState<Theme>(systemTheme);
  const theme = mode === "system" ? sysTheme : mode;

  // 系统偏好变化：始终跟踪，仅跟随系统模式下生效
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = (e: MediaQueryListEvent) => setSysTheme(e.matches ? "light" : "dark");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    applyThemeClass(theme);
  }, [theme]);

  const setMode = (m: ThemeMode) => {
    // "跟随系统" 不写存储（清除手动选择）；手动选择写入 localStorage
    if (m === "system") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, m);
    setModeState(m);
  };

  return <ThemeCtx.Provider value={{ theme, mode, setMode }}>{children}</ThemeCtx.Provider>;
}

export function useTheme() {
  return useContext(ThemeCtx);
}

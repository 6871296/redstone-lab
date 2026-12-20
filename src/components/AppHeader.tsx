import { Link, useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CheckIcon, Github, Monitor, Moon, Plus, Sun } from "lucide-react";
import { useTheme } from "@/hooks/useTheme";

/** GitHub 仓库地址（页头右上角跳转） */
export const REPO_URL = "https://github.com/6871296/redstone-lab";

/** 红底白线电路板图标：走线延伸至边缘，无外框轮廓 */
function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <rect width="24" height="24" rx="3" className="fill-primary" />
      <g fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M11 9h4a2 2 0 0 0 2-2V3" />
        <path d="M7 21v-4a2 2 0 0 1 2-2h4" />
        <circle cx="9" cy="9" r="2" />
        <circle cx="15" cy="15" r="2" />
      </g>
    </svg>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2">
      <LogoMark className="h-7 w-7" />
      {!compact && (
        <span className="font-pixel text-[11px] leading-none text-foreground">
          REDSTONE<span className="text-primary">LAB</span>
        </span>
      )}
    </Link>
  );
}

export default function AppHeader() {
  const navigate = useNavigate();
  const { theme, mode, setMode } = useTheme();
  const ThemeIcon = mode === "system" ? Monitor : theme === "dark" ? Moon : Sun;
  return (
    <header className="sticky top-0 z-40 rounded-b-2xl bg-white shadow-sm dark:bg-card">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
        <Logo />
        <div className="ml-auto flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                variant="ghost"
                className="h-9 w-9 px-0"
                title="主题：日间 / 夜间 / 跟随系统"
                aria-label="主题设置"
              >
                <ThemeIcon className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-36">
              <DropdownMenuItem onClick={() => setMode("light")}>
                <Sun className="mr-2 h-4 w-4" /> 日间
                {mode === "light" && <CheckIcon className="ml-auto h-3.5 w-3.5 text-primary" />}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setMode("dark")}>
                <Moon className="mr-2 h-4 w-4" /> 夜间
                {mode === "dark" && <CheckIcon className="ml-auto h-3.5 w-3.5 text-primary" />}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setMode("system")}>
                <Monitor className="mr-2 h-4 w-4" /> 跟随系统
                {mode === "system" && <CheckIcon className="ml-auto h-3.5 w-3.5 text-primary" />}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size="sm" variant="ghost" asChild className="h-9 px-2.5 sm:px-3" title="GitHub 仓库">
            <a href={REPO_URL} target="_blank" rel="noreferrer">
              <Github className="h-4 w-4 sm:mr-1" /> <span className="hidden sm:inline">GitHub</span>
            </a>
          </Button>
          <Button size="sm" onClick={() => navigate("/editor")} className="h-9 px-2.5 sm:px-3">
            <Plus className="h-4 w-4 sm:mr-1" /> <span className="hidden sm:inline">打开编辑器</span>
          </Button>
        </div>
      </div>
    </header>
  );
}

import { Routes, Route } from "react-router";
import { Suspense, lazy, useEffect, useState } from "react";
import Home from "./pages/Home";
import { Toaster } from "@/components/ui/sonner";

// 路由级代码分割：首页保持直出，编辑器等重页面按需加载
const Editor = lazy(() => import("./pages/Editor"));
const Mine = lazy(() => import("./pages/Mine"));
const Login = lazy(() => import("./pages/Login"));
const NotFound = lazy(() => import("./pages/NotFound"));

function RouteFallback() {
  return (
    <div className="flex h-screen items-center justify-center bg-background">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-border border-t-primary" />
    </div>
  );
}

export default function App() {
  // 跟随系统亮/暗主题：监听变化并触发重渲染（画布与图标缓存随之更新）
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark",
  );
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = (e: MediaQueryListEvent) => setTheme(e.matches ? "light" : "dark");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return (
    <>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<Home key={theme} />} />
          <Route path="/editor" element={<Editor key={theme} />} />
          <Route path="/editor/:id" element={<Editor key={theme} />} />
          <Route path="/mine" element={<Mine key={theme} />} />
          <Route path="/login" element={<Login key={theme} />} />
          <Route path="*" element={<NotFound key={theme} />} />
        </Routes>
      </Suspense>
      <Toaster theme={theme} position="bottom-right" />
    </>
  );
}

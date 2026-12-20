import { Routes, Route } from "react-router";
import { Suspense, lazy } from "react";
import Home from "./pages/Home";
import { Toaster } from "@/components/ui/sonner";
import { useTheme } from "@/hooks/useTheme";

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
  // 主题（手动切换或跟随系统，见 useTheme）：key 触发页面重挂载，画布与图标缓存随之更新
  const { theme } = useTheme();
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

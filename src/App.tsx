import { Routes, Route } from "react-router";
import { Suspense, lazy, useEffect, useState } from "react";
import Home from "./pages/Home";
import { Toaster } from "@/components/ui/sonner";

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

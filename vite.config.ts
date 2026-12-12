import devServer from "@hono/vite-dev-server"
import path from "path"
const __dirname = import.meta.dirname
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { VitePWA } from "vite-plugin-pwa"
import { inspectAttr } from 'kimi-plugin-inspect-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    {
      name: "kimi-preview-host",
      config(config) {
        const hosts = config.server?.allowedHosts;
        if (hosts === true || hosts?.includes("3000.proxy.internal")) return;
        return { server: { allowedHosts: ["3000.proxy.internal"] } };
      },
    },
    devServer({ entry: "api/boot.ts", exclude: [/^\/(?!api\/).*$/] }),
    inspectAttr(), react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.png", "logo.svg", "icons/*.png"],
      manifest: {
        name: "红石电路设计器 Redstone Lab",
        short_name: "红石实验室",
        description: "在浏览器里设计、运行并分享《我的世界》红石电路",
        theme_color: "#050810",
        background_color: "#050810",
        display: "standalone",
        start_url: "/",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.mode === "navigate",
            handler: "NetworkFirst",
            options: { cacheName: "pages", networkTimeoutSeconds: 5 },
          },
        ],
      },
    })],
  server: {
    port: 3000,
    // 预转换入口与首页/编辑器模块，避免冷启动时按需编译造成的白屏等待
    warmup: {
      clientFiles: ["./src/main.tsx", "./src/App.tsx", "./src/pages/Home.tsx", "./src/pages/Editor.tsx"],
    },
  },
  optimizeDeps: {
    // 显式列出大依赖，避免运行中"发现新依赖"导致的二次打包与整页刷新
    include: [
      "react", "react-dom", "react-dom/client", "react-router",
      "zod", "superjson",
      "@tanstack/react-query", "@trpc/client", "@trpc/react-query",
      "sonner", "clsx", "tailwind-merge", "class-variance-authority", "nanoid",
    ],
  },
  resolve: {
    alias: [
      // 仅替换 lucide-react 桶导入本身（精确匹配）；垫片内部的深层文件导入不受影响
      { find: /^lucide-react$/, replacement: path.resolve(__dirname, "./src/lib/lucide-shim.ts") },
      { find: "@", replacement: path.resolve(__dirname, "./src") },
      { find: "@contracts", replacement: path.resolve(__dirname, "./contracts") },
      { find: "@db", replacement: path.resolve(__dirname, "./db") },
      { find: "db", replacement: path.resolve(__dirname, "./db") },
    ],
  },
  envDir: path.resolve(__dirname),
  build: {
    outDir: path.resolve(__dirname, "dist/public"),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom", "react-router"],
          "vendor-data": ["@tanstack/react-query", "@trpc/client", "@trpc/react-query", "superjson", "zod"],
        },
      },
    },
  },
});

import type { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import fs from "fs";
import path from "path";

type App = Hono<{ Bindings: HttpBindings }>;

export function serveStaticFiles(app: App) {
  const distPath = path.resolve(import.meta.dirname, "../dist/public");

  // 带内容哈希的构建产物可长缓存；字体同理（自托管，路径含内容不变时由部署周期兜底）
  app.use(
    "*",
    serveStatic({
      root: "./dist/public",
      onFound: (p, c) => {
        if (p.includes(`${path.sep}assets${path.sep}`)) {
          c.header("Cache-Control", "public, max-age=31536000, immutable");
        } else if (/\.(woff2|png|webmanifest)$/.test(p)) {
          c.header("Cache-Control", "public, max-age=604800");
        }
      },
    }),
  );

  app.notFound((c) => {
    const accept = c.req.header("accept") ?? "";
    if (!accept.includes("text/html")) {
      return c.json({ error: "Not Found" }, 404);
    }
    const indexPath = path.resolve(distPath, "index.html");
    const content = fs.readFileSync(indexPath, "utf-8");
    return c.html(content);
  });
}

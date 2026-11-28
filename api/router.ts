import { authRouter } from "./auth-router";
import { circuitsRouter } from "./circuits-router";
import { createRouter, publicQuery } from "./middleware";

export const appRouter = createRouter({
  ping: publicQuery.query(() => ({ ok: true, ts: Date.now() })),
  auth: authRouter,
  circuits: circuitsRouter,
});

export type AppRouter = typeof appRouter;

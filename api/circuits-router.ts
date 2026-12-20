import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createRouter, publicQuery, authedQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { circuits } from "../db/schema";
import {
  circuitDataSchema,
  CIRCUIT_DATA_MAX_CHARS,
  CIRCUIT_DESC_MAX,
  CIRCUIT_NAME_MAX,
} from "@contracts/types";

const dataInput = z.string().max(CIRCUIT_DATA_MAX_CHARS).refine(
  (s) => {
    try {
      return circuitDataSchema.safeParse(JSON.parse(s)).success;
    } catch {
      return false;
    }
  },
  { message: "电路数据格式不合法" },
);

async function findCircuit(id: number) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(circuits)
    .where(eq(circuits.id, id))
    .limit(1);
  return row ?? null;
}

export const circuitsRouter = createRouter({
  /** 电路广场：公开的电路，最新优先 */
  listPublic: publicQuery
    .input(
      z.object({
        limit: z.number().int().min(1).max(50).default(24),
        cursor: z.number().int().nonnegative().default(0),
      }),
    )
    .query(async ({ input }) => {
      const db = getDb();
      const rows = await db
        .select({
          id: circuits.id,
          name: circuits.name,
          description: circuits.description,
          views: circuits.views,
          createdAt: circuits.createdAt,
          updatedAt: circuits.updatedAt,
          userId: circuits.userId,
          data: circuits.data,
        })
        .from(circuits)
        .where(eq(circuits.isPublic, "1"))
        .orderBy(desc(circuits.updatedAt))
        .limit(input.limit + 1)
        .offset(input.cursor);
      const hasMore = rows.length > input.limit;
      return {
        items: rows.slice(0, input.limit),
        nextCursor: hasMore ? input.cursor + input.limit : null,
      };
    }),

  /** 我的电路列表 */
  listMine: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    return db
      .select({
        id: circuits.id,
        name: circuits.name,
        description: circuits.description,
        isPublic: circuits.isPublic,
        views: circuits.views,
        createdAt: circuits.createdAt,
        updatedAt: circuits.updatedAt,
        data: circuits.data,
      })
      .from(circuits)
      .where(eq(circuits.userId, ctx.user.id))
      .orderBy(desc(circuits.updatedAt));
  }),

  /** 读取单个电路：公开或本人可读 */
  get: publicQuery
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const row = await findCircuit(input.id);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "电路不存在" });
      const isOwner = ctx.user?.id === row.userId;
      if (row.isPublic !== "1" && !isOwner) {
        throw new TRPCError({ code: "FORBIDDEN", message: "该电路未公开" });
      }
      return { ...row, isOwner };
    }),

  /** 增加浏览计数（公开电路） */
  view: publicQuery
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      await db
        .update(circuits)
        .set({ views: sql`${circuits.views} + 1` })
        .where(and(eq(circuits.id, input.id), eq(circuits.isPublic, "1")));
      return { ok: true };
    }),

  create: authedQuery
    .input(
      z.object({
        name: z.string().trim().min(1).max(CIRCUIT_NAME_MAX),
        description: z.string().trim().max(CIRCUIT_DESC_MAX).optional(),
        data: dataInput,
        isPublic: z.boolean().default(false),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      const [result] = await db.insert(circuits).values({
        userId: ctx.user.id,
        name: input.name,
        description: input.description ?? null,
        data: input.data,
        isPublic: input.isPublic ? "1" : "0",
      });
      return { id: Number(result.insertId) };
    }),

  update: authedQuery
    .input(
      z.object({
        id: z.number().int().positive(),
        name: z.string().trim().min(1).max(CIRCUIT_NAME_MAX).optional(),
        description: z.string().trim().max(CIRCUIT_DESC_MAX).optional(),
        data: dataInput.optional(),
        isPublic: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const row = await findCircuit(input.id);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "电路不存在" });
      if (row.userId !== ctx.user.id) {
        throw new TRPCError({ code: "FORBIDDEN", message: "只能修改自己的电路" });
      }
      // 未提供任何可更新字段时直接返回，避免 drizzle 空 SET 抛 500
      if (
        input.name === undefined &&
        input.description === undefined &&
        input.data === undefined &&
        input.isPublic === undefined
      ) {
        return { ok: true };
      }
      const db = getDb();
      await db
        .update(circuits)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
          ...(input.data !== undefined ? { data: input.data } : {}),
          ...(input.isPublic !== undefined
            ? { isPublic: input.isPublic ? ("1" as const) : ("0" as const) }
            : {}),
        })
        .where(eq(circuits.id, input.id));
      return { ok: true };
    }),

  remove: authedQuery
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const row = await findCircuit(input.id);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "电路不存在" });
      if (row.userId !== ctx.user.id) {
        throw new TRPCError({ code: "FORBIDDEN", message: "只能删除自己的电路" });
      }
      const db = getDb();
      await db.delete(circuits).where(eq(circuits.id, input.id));
      return { ok: true };
    }),
});

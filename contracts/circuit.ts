// 电路数据的共享契约（前端编辑器与后端存储共用）
import { z } from "zod";

/** 方向：0=北(-z) 1=东(+x) 2=南(+z) 3=西(-x) */
export type Facing = 0 | 1 | 2 | 3;

export const BLOCK_TYPES = [
  "block", // 实体方块（石头）
  "glass", // 玻璃（非实体：红石粉可放在上面，但不会夹断上下层的粉）
  "dust", // 红石粉
  "torch", // 红石火把
  "repeater", // 红石中继器
  "comparator", // 红石比较器
  "target", // 标靶（吸引红石粉的红石导体）
  "lever", // 拉杆
  "button", // 按钮
  "observer", // 侦测器
  "lamp", // 红石灯
  "copper_bulb", // 铜灯（点击切换氧化程度）
  "piston", // 活塞
  "sticky_piston", // 粘性活塞
  "note_block", // 音符盒
  "container", // 容器（比较器可读取其容量）
] as const;

export type BlockType = (typeof BLOCK_TYPES)[number];

/** 一个被放置的元件（序列化形态，坐标在外层 key 中） */
export interface PlacedCell {
  t: BlockType;
  /** 朝向（对方向性元件有效） */
  f: Facing;
  /** 拉杆按下 等持久状态 */
  on?: boolean;
  /** 中继器档位 1-4 */
  d?: 1 | 2 | 3 | 4;
  /** 比较器模式：compare | subtract */
  m?: "compare" | "subtract";
  /** 红石火把：true=依附侧墙（朝向决定附着侧），false/缺省=立于地面 */
  w?: boolean;
  /** 容器容量 0-15（比较器读取） */
  n?: number;
  /** 音符盒音调 0-24 */
  pitch?: number;
  /** 红石粉连接形态：true=无连接时呈点状（仅圆点），false/缺省=十字形向四方向延伸 */
  dot?: boolean;
}

/** 序列化后的整个电路 */
export interface CircuitData {
  version: 1;
  /** 格子坐标 "x,y,z" -> 元件 */
  cells: Record<string, PlacedCell>;
}

export const placedCellSchema = z.object({
  t: z.enum(BLOCK_TYPES),
  f: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  on: z.boolean().optional(),
  d: z
    .union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)])
    .optional(),
  m: z.enum(["compare", "subtract"]).optional(),
  w: z.boolean().optional(),
  n: z.number().int().min(0).max(15).optional(),
  pitch: z.number().int().min(0).max(24).optional(),
  dot: z.boolean().optional(),
});

export const circuitDataSchema = z.object({
  version: z.literal(1),
  cells: z.record(z.string(), placedCellSchema),
});

export const CIRCUIT_NAME_MAX = 60;
export const CIRCUIT_DESC_MAX = 300;
export const CIRCUIT_DATA_MAX_CHARS = 200_000;

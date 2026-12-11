// 元件图标：复用画布绘制逻辑，把每种元件渲染为小尺寸 dataURL（带缓存）
import { World } from "./engine";
import { drawCell } from "./renderer";
import type { BlockType } from "@contracts/types";

const cache = new Map<string, string>();

/** 可被图标实时反映的运行时状态（与画布渲染字段一一对应） */
export interface IconOverrides {
  f?: number;
  on?: boolean;
  d?: number;
  m?: string;
  w?: boolean;
  n?: number;
  pitch?: number;
  power?: number;
  strong?: number;
  lit?: boolean;
  output?: number;
  extended?: boolean;
  pressedUntil?: number;
  pulseUntil?: number;
  wasPowered?: boolean;
  tick?: number;
  dot?: boolean;
}

/** 当前主题标识（亮/暗），主题切换后图标缓存自动失效 */
function themeKey(): string {
  if (typeof window === "undefined") return "dark";
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/** 渲染指定状态的元件图标（不缓存——用于属性弹窗实时预览） */
export function cellIconUrl(type: BlockType, ov: IconOverrides, size = 48): string {
  const w = new World();
  w.place(0, 0, 0, { t: type, f: (ov.f ?? 2) as never });
  const c = w.cells.get("0,0,0")!;
  if (ov.on !== undefined) c.on = ov.on;
  if (ov.d !== undefined) c.d = ov.d as never;
  if (ov.m !== undefined) c.m = ov.m as never;
  if (ov.w !== undefined) c.wall = ov.w;
  if (ov.n !== undefined) c.n = ov.n;
  if (ov.pitch !== undefined) c.pitch = ov.pitch;
  if (ov.dot !== undefined) c.dot = ov.dot;
  if (ov.power !== undefined) c.power = ov.power;
  if (ov.strong !== undefined) c.strong = ov.strong;
  if (ov.lit !== undefined) c.lit = ov.lit;
  if (ov.output !== undefined) c.output = ov.output;
  if (ov.extended !== undefined) c.extended = ov.extended;
  if (ov.pressedUntil !== undefined) c.pressedUntil = ov.pressedUntil;
  if (ov.pulseUntil !== undefined) c.pulseUntil = ov.pulseUntil;
  if (ov.wasPowered !== undefined) c.wasPowered = ov.wasPowered;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  drawCell(ctx, w, c, 0, 0, 0, size, ov.tick ?? 0);
  return canvas.toDataURL();
}

/** 渲染某元件的展示态图标（亮起的、激活的样子，辨识度最高） */
export function blockIconUrl(type: BlockType, size = 44): string {
  const key = `${themeKey()}:${type}:${size}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const w = new World();
  w.place(0, 0, 0, { t: type, f: 2 });
  const c = w.cells.get("0,0,0")!;
  switch (c.t) {
    case "dust":
      c.power = 15;
      break;
    case "lamp":
      c.lit = true;
      break;
    case "copper_bulb":
      c.lit = true;
      break;
    case "container":
      c.n = 15;
      break;
    case "repeater":
    case "comparator":
      c.output = 15;
      break;
    case "lever":
      c.on = true;
      break;
    case "button":
      c.pressedUntil = 10;
      break;
    case "observer":
      c.pulseUntil = 10;
      break;
    case "piston":
    case "sticky_piston":
      // 缩回态：活塞头完整显示在格内，便于区分木纹/粘液两种活塞头
      break;
    default:
      break;
  }
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  drawCell(ctx, w, c, 0, 0, 0, size, 0);
  const url = canvas.toDataURL();
  cache.set(key, url);
  return url;
}

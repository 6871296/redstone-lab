// 画布渲染器：俯视网格 + 元件矢量绘制 + 充能辉光
import { DIRS, parseKey, SOLID, type SimCell, type World } from "./engine";
import type { CircuitData } from "@contracts/types";
import { World as WorldCls } from "./engine";

export interface Camera {
  x: number; // 世界原点在屏幕上的 x
  y: number;
  zoom: number; // 每格像素 / CELL
}

export const CELL = 28;

const RED = "#ff1841";

/** 音符盒音名（0-24，F#3 起两个八度） */
const NOTE_NAMES = ["F#", "G", "G#", "A", "A#", "B", "C", "C#", "D", "D#", "E", "F"];
export function noteName(pitch: number): string {
  return `${NOTE_NAMES[pitch % 12]}${3 + Math.floor(pitch / 12)}`;
}

/** 从 CSS 变量读主题色，供画布矢量绘制使用（跟随亮/暗主题） */
function cssColor(name: string, fallback: string, alpha?: number): string {
  if (typeof window === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!v) return fallback;
  const hsl = v.split(/\s+/).join(" ");
  return alpha === undefined ? `hsl(${hsl})` : `hsl(${hsl} / ${alpha})`;
}

/** 主题相关的方块基色（每次绘制时取，亮暗切换即跟随） */
function themeColors() {
  return {
    canvasBg: cssColor("--canvas-bg", "#0a0f1c"),
    blkBase: cssColor("--blk-base", "#232c42"),
    blkEdge: cssColor("--blk-edge", "#38445f"),
    blkEdgeSoft: cssColor("--blk-edge", "#38445f47", 0.28),
    blkEdgeHard: cssColor("--blk-edge", "#38445f99", 0.6),
    blkFill: cssColor("--blk-fill", "#2d3854"),
    blkArrow: cssColor("--blk-arrow", "#8f9bb8"),
    blkAccent: cssColor("--blk-accent", "#46538a"),
  };
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}
function lerpColor(c1: [number, number, number], c2: [number, number, number], t: number) {
  return `rgb(${Math.round(lerp(c1[1-1], c2[1-1], t))},${Math.round(lerp(c1[1], c2[1], t))})`;
}

export function dustColor(power: number): string {
  return lerpColor([74, 20, 28], [255, 24, 65], Math.min(1, power / 15));
}

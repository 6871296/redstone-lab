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
  return `rgb(${Math.round(lerp(c1[0], c2[0], t))},${Math.round(lerp(c1[1], c2[1], t))},${Math.round(lerp(c1[2], c2[2], t))})`;
}

export function dustColor(power: number): string {
  return lerpColor([74, 20, 28], [255, 24, 65], Math.min(1, power / 15));
}

/** 红石粉是否与邻居连接（同层或上下层） */
function dustConnects(w: World, x: number, y: number, z: number, dx: number, dz: number): boolean {
  const n = w.get(x + dx, y, z + dz);
  if (n) {
    if (n.t === "dust") return true;
    // 连接到可接收信号的元件；普通建筑方块（实体方块/玻璃）不引导连线，
    // 唯标靶例外：它会主动吸引相邻红石粉转向连接
    if (["repeater", "comparator", "lever", "button", "observer", "lamp", "copper_bulb", "piston", "sticky_piston", "note_block", "target", "container", "torch"].includes(n.t)) return true;
  }
  const aboveSelf = w.get(x, y + 1, z);
  if (!(aboveSelf && SOLID.has(aboveSelf.t))) {
    const up = w.get(x + dx, y + 1, z + dz);
    if (up?.t === "dust") return true;
  }
  const aboveTarget = w.get(x + dx, y + 1, z + dz);
  if (!(aboveTarget && SOLID.has(aboveTarget.t))) {
    const down = w.get(x + dx, y - 1, z + dz);
    if (down?.t === "dust") return true;
  }
  return false;
}

function drawArrow(ctx: CanvasRenderingContext2D, s: number, f: number, color: string, scale = 1) {
  // 朝向北(0)的箭头，按 f 旋转
  ctx.save();
  ctx.translate(s / 2, s / 2);
  ctx.rotate((f * Math.PI) / 2);
  const w = s * 0.22 * scale;
  const h = s * 0.3 * scale;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -h);
  ctx.lineTo(w, h * 0.15);
  ctx.lineTo(w * 0.4, h * 0.15);
  ctx.lineTo(w * 0.4, h);
  ctx.lineTo(-w * 0.4, h);
  ctx.lineTo(-w * 0.4, h * 0.15);
  ctx.lineTo(-w, h * 0.15);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** 画一个迷你红石火把（杆 + 顶部火苗），(x,y) 为杆底中心，h 为总高 */
function miniTorch(ctx: CanvasRenderingContext2D, x: number, y: number, h: number, lit: boolean, th: ReturnType<typeof themeColors>) {
  ctx.fillStyle = lit ? "#c9a15c" : th.blkArrow;
  ctx.fillRect(x - h * 0.09, y - h * 0.55, h * 0.18, h * 0.55);
  ctx.fillStyle = lit ? RED : "#5c2e3a";
  if (lit) {
    ctx.shadowColor = RED;
    ctx.shadowBlur = h * 0.5;
  }
  ctx.beginPath();
  ctx.arc(x, y - h * 0.62, h * 0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
}

function slab(ctx: CanvasRenderingContext2D, s: number, fill: string, stroke: string) {
  ctx.fillStyle = fill;
  ctx.fillRect(1, 1, s - 2, s - 2);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1;
  ctx.strokeRect(1.5, 1.5, s - 3, s - 3);
}

export function drawCell(ctx: CanvasRenderingContext2D, w: World, c: SimCell, x: number, y: number, z: number, s: number, tick: number) {
  const cx = s / 2;
  const th = themeColors();
  switch (c.t) {
    case "dust": {
      const col = dustColor(c.power);
      if (c.power > 0) {
        ctx.shadowColor = RED;
        ctx.shadowBlur = Math.min(10, c.power);
      }
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = Math.max(2, s * 0.1);
      // 连接形态（MC 1.21 规则）：任一方向存在真实连接时，只画真实连接方向的整条线；
      // 仅当四周都没有吸引红石粉的方块时——cross（默认）= 向四方延伸整条线
      // （与真实四方连接线等长等效），dot = 点状（仅中心圆点，不画线）。
      // 用鼠标（交互）工具右键红石粉在属性弹窗里切换。
      const anyConn = DIRS.some(([dx, dz]) => dustConnects(w, x, y, z, dx, dz));
      for (let i = 0; i < 4; i++) {
        const [dx, dz] = DIRS[i];
        if (!anyConn && c.dot) break;
        if (anyConn && !dustConnects(w, x, y, z, dx, dz)) continue;
        ctx.beginPath();
        ctx.moveTo(cx, cx);
        ctx.lineTo(cx + dx * cx, cx + dz * cx);
        ctx.stroke();
      }
      // 中心圆点大小统一，与是否有连接无关
      const r = s * 0.12;
      ctx.beginPath();
      ctx.arc(cx, cx, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      // 左上角白色充能等级数字（0 也显示，便于排查断点）
      ctx.font = `600 ${Math.max(8, Math.round(s * 0.3))}px "JetBrains Mono", monospace`;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.strokeStyle = "rgba(5,8,16,0.9)";
      ctx.lineWidth = Math.max(2, s * 0.06);
      const label = String(c.power);
      ctx.strokeText(label, s * 0.06, s * 0.04);
      ctx.fillStyle = "#f3f5f9";
      ctx.fillText(label, s * 0.06, s * 0.04);
      break;
    }
    case "block": {
      const powered = c.power > 0 || c.strong > 0;
      slab(ctx, s, powered ? "#3d2432" : th.blkBase, powered ? RED : th.blkEdge);
      ctx.fillStyle = powered ? "#5c3346" : th.blkFill;
      ctx.fillRect(s * 0.2, s * 0.2, s * 0.6, s * 0.6);
      break;
    }
    case "glass": {
      // 半透明玻璃：浅色边框 + 对角高光，可透出下方残影
      const glassLine = cssColor("--foreground", "#cfd8e3", 0.5);
      ctx.fillStyle = cssColor("--foreground", "#cfd8e3", 0.1);
      ctx.fillRect(0.5, 0.5, s - 1, s - 1);
      ctx.strokeStyle = glassLine;
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, 0.5, s - 1, s - 1);
      ctx.beginPath();
      ctx.moveTo(s * 0.18, s * 0.66);
      ctx.lineTo(s * 0.66, s * 0.18);
      ctx.moveTo(s * 0.34, s * 0.82);
      ctx.lineTo(s * 0.82, s * 0.34);
      ctx.stroke();
      break;
    }
    case "target": {
      const powered = c.power > 0 || c.strong > 0;
      // 干草靶底 + 红白同心靶面；充能时红环亮起
      slab(ctx, s, "#8f8358", "#b3a06d");
      ctx.fillStyle = "#c9b87f";
      ctx.fillRect(s * 0.08, s * 0.08, s * 0.84, s * 0.84);
      const ring = (r: number, color: string) => {
        ctx.beginPath();
        ctx.arc(cx, cx, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      };
      ring(s * 0.34, "#ece7d8");
      ring(s * 0.25, powered ? RED : "#a8352c");
      ring(s * 0.15, "#ece7d8");
      ring(s * 0.06, powered ? RED : "#a8352c");
      break;
    }
    case "torch": {
      const lit = c.lit;
      ctx.save();
      ctx.translate(cx, cx);
      if (c.wall) {
        // 侧插：根部嵌在附着方向的墙上，杆身向斜上外伸（MC 侧挂火把）
        // 旋转后局部 -y 即附着方向（北）。根部靠墙(北)，红芯向斜外伸(西南)
        const [dx, dz] = DIRS[c.f];
        ctx.save();
        ctx.rotate((c.f * Math.PI) / 2);
        if (lit) {
          ctx.shadowColor = "#ff6b35";
          ctx.shadowBlur = 12;
        }
        // 根部(贴墙，北端) -> 红芯(斜外，西南)。沿斜线画杆
        const rx = s * 0.16, ry = -s * 0.20;  // 根部（偏北贴墙）
        const hx = -s * 0.14, hy = s * 0.10;  // 红芯（向西南斜伸）
        const tw = s * 0.13;
        ctx.strokeStyle = lit ? "#ff6b35" : "#3a2a22";
        ctx.lineWidth = tw;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        // 红色火把芯（端部，比杆粗）
        ctx.fillStyle = lit ? RED : "#2a1d18";
        ctx.beginPath();
        ctx.arc(hx, hy, s * 0.12, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        if (lit) {
          ctx.fillStyle = "#ffd7a8";
          ctx.beginPath();
          ctx.arc(hx, hy, s * 0.05, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        // 根部楔子：贴在附着方向的格边（深色小方块，一眼看出贴哪面墙）
        ctx.fillStyle = lit ? "#6b3f22" : "#3f2c1c";
        const ws = s * 0.14;
        ctx.fillRect(dx * s * 0.40 - ws / 2, dz * s * 0.40 - ws / 2, ws, ws);
      } else {
        // 立于地面：垂直
        if (lit) {
          ctx.shadowColor = "#ff6b35";
          ctx.shadowBlur = 12;
        }
        ctx.fillStyle = lit ? "#ff6b35" : "#3a2a22";
        ctx.fillRect(-s * 0.08, -s * 0.28, s * 0.16, s * 0.42);
        ctx.fillStyle = lit ? RED : "#2a1d18";
        ctx.fillRect(-s * 0.14, -s * 0.38, s * 0.28, s * 0.18);
        ctx.shadowBlur = 0;
        if (lit) {
          ctx.fillStyle = "#ffd7a8";
          ctx.fillRect(-s * 0.05, -s * 0.36, s * 0.1, s * 0.09);
        }
        // 底部接地阴影
        ctx.fillStyle = "rgba(60,40,30,0.5)";
        ctx.beginPath();
        ctx.ellipse(0, s * 0.18, s * 0.14, s * 0.05, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      break;
    }
    case "repeater": {
      const on = c.output > 0;
      slab(ctx, s, th.blkBase, on ? RED : th.blkAccent);
      drawArrow(ctx, s, c.f, on ? RED : th.blkArrow, 0.9);
      // 两个小炭精（火把）：前后各一，间距随档位拉开
      ctx.save();
      ctx.translate(cx, cx);
      ctx.rotate((c.f * Math.PI) / 2);
      const gap = s * (0.14 + (c.d - 1) * 0.04);
      miniTorch(ctx, 0, -gap, s * 0.26, on, th);
      miniTorch(ctx, 0, gap, s * 0.26, on, th);
      ctx.restore();
      // 左上角档位数字（1-4，类似红石粉的强度数字）
      ctx.font = `600 ${Math.max(8, Math.round(s * 0.3))}px "JetBrains Mono", monospace`;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.strokeStyle = "rgba(5,8,16,0.9)";
      ctx.lineWidth = Math.max(2, s * 0.06);
      const dlab = String(c.d);
      ctx.strokeText(dlab, s * 0.06, s * 0.04);
      ctx.fillStyle = "#f3f5f9";
      ctx.fillText(dlab, s * 0.06, s * 0.04);
      break;
    }
    case "comparator": {
      const on = c.output > 0;
      // 底板：与中继器一致的石质底座（输出时红边）
      slab(ctx, s, th.blkBase, on ? RED : th.blkAccent);
      // 三个红点（前1后2），减法模式点亮前端的
      const dot = (x: number, y: number, lit: boolean) => {
        ctx.fillStyle = lit ? RED : "#5c2e3a";
        if (lit) {
          ctx.shadowColor = RED;
          ctx.shadowBlur = s * 0.15;
        }
        ctx.beginPath();
        ctx.arc(x, y, s * 0.07, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      };
      ctx.save();
      ctx.translate(cx, cx);
      ctx.rotate((c.f * Math.PI) / 2);
      dot(-s * 0.2, s * 0.22, on);
      dot(s * 0.2, s * 0.22, on);
      dot(0, -s * 0.2, c.m === "subtract");
      ctx.restore();
      // 四边中点的输入/输出值：屏幕坐标的上右下左 = 东北南西
      {
        const dMap: Record<number, string> = { 0: "N", 1: "E", 2: "S", 3: "W" };
        const backDir = dMap[c.f];          // 后方 = 输入
        const frontDir = dMap[(c.f + 2) % 4]; // 前方 = 输出
        const lv = (dir: number): number => {
          if (dir === c.f) return w.readInput(x - DIRS[c.f][0], y, z - DIRS[c.f][1]);
          if (dir === (c.f + 2) % 4) return c.output;
          return w.readInput(x + DIRS[dir][0], y, z + DIRS[dir][1]);
        };
        ctx.font = `600 ${Math.max(7, Math.round(s * 0.24))}px "JetBrains Mono", monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const edges: Array<[number, number, number]> = [
          [0, -1, 0], [1, 0, 1], [0, 1, 2], [-1, 0, 3],
        ]; // [ex, ez, dir] 屏幕四边 -> 方向
        for (const [ex, ez, dir] of edges) {
          const val = lv(dir);
          const role = dMap[dir] === backDir ? "in" : dMap[dir] === frontDir ? "out" : "side";
          const txx = cx + ex * s * 0.36;
          const tyy = cx + ez * s * 0.36;
          ctx.strokeStyle = "rgba(5,8,16,0.85)";
          ctx.lineWidth = Math.max(1.5, s * 0.05);
          const t = String(val);
          ctx.strokeText(t, txx, tyy);
          ctx.fillStyle = val > 0 ? (role === "out" ? RED : "#ffb3bd") : "#8a8f99";
          ctx.fillText(t, txx, tyy);
        }
      }
      break;
    }
    case "lever": {
      slab(ctx, s, th.blkBase, c.on ? RED : th.blkAccent);
      ctx.save();
      ctx.translate(cx, s * 0.62);
      ctx.rotate(c.on ? -0.6 : 0.6);
      ctx.fillStyle = c.on ? RED : th.blkArrow;
      ctx.fillRect(-s * 0.05, -s * 0.42, s * 0.1, s * 0.42);
      ctx.restore();
      ctx.fillStyle = th.blkAccent;
      ctx.fillRect(cx - s * 0.16, s * 0.58, s * 0.32, s * 0.14);
      break;
    }
    case "button": {
      const pressed = tick < c.pressedUntil;
      slab(ctx, s, th.blkBase, pressed ? RED : th.blkAccent);
      if (pressed) {
        ctx.shadowColor = RED;
        ctx.shadowBlur = 10;
      }
      ctx.fillStyle = pressed ? RED : th.blkArrow;
      ctx.fillRect(cx - s * 0.18, cx - s * 0.18, s * 0.36, s * 0.36);
      ctx.shadowBlur = 0;
      break;
    }
    case "observer": {
      const pulsing = tick < c.pulseUntil;
      // 底座：深灰方块
      slab(ctx, s, "#3a3735", pulsing ? RED : "#6b655d");
      ctx.save();
      ctx.translate(cx, cx);
      ctx.rotate((c.f * Math.PI) / 2);
      // —— 脸（朝向侧，旋转后朝北 -y）：浅色面板 + 两只大眼 + 嘴 ——
      const faceY = -s * 0.26;         // 脸面板中心（偏北）
      const pw = s * 0.6, ph = s * 0.34;
      // 面板
      ctx.fillStyle = "#cfc9bd";
      ctx.fillRect(-pw / 2, faceY - ph / 2, pw, ph);
      ctx.strokeStyle = "#8f897e";
      ctx.lineWidth = Math.max(1, s * 0.02);
      ctx.strokeRect(-pw / 2, faceY - ph / 2, pw, ph);
      // 两只大眼（白底 + 黑瞳孔）
      const ey = faceY - ph * 0.08, er = s * 0.085, ex = s * 0.16;
      for (const sxn of [-1, 1]) {
        ctx.fillStyle = "#f4f1e8";
        ctx.beginPath();
        ctx.arc(sxn * ex, ey, er, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#2b2825";
        ctx.beginPath();
        ctx.arc(sxn * ex, ey, er * 0.45, 0, Math.PI * 2);
        ctx.fill();
      }
      // 嘴（小横条）
      ctx.fillStyle = "#6f695f";
      ctx.fillRect(-s * 0.05, faceY + ph * 0.22, s * 0.1, s * 0.035);
      // —— 背（输出侧，+y）：红色输出点 ——
      ctx.fillStyle = pulsing ? RED : "#7a2a34";
      if (pulsing) {
        ctx.shadowColor = RED;
        ctx.shadowBlur = s * 0.3;
      }
      ctx.beginPath();
      ctx.arc(0, s * 0.3, s * 0.09, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.restore();
      break;
    }
    case "lamp": {
      if (c.lit) {
        ctx.shadowColor = "#ffd76b";
        ctx.shadowBlur = 16;
        slab(ctx, s, "#ffd76b", "#fff3c4");
        ctx.shadowBlur = 0;
        ctx.fillStyle = "#fff3c4";
        ctx.fillRect(s * 0.28, s * 0.28, s * 0.44, s * 0.44);
      } else {
        slab(ctx, s, "#4a3517", "#6b4e1f");
        ctx.fillStyle = "#5c4520";
        ctx.fillRect(s * 0.28, s * 0.28, s * 0.44, s * 0.44);
      }
      break;
    }
    case "copper_bulb": {
      if (c.lit) {
        ctx.shadowColor = "#ffca7a";
        ctx.shadowBlur = 14;
        slab(ctx, s, "#ffca7a", "#fff3c4");
        ctx.shadowBlur = 0;
      } else {
        slab(ctx, s, "#b87333", th.blkEdge);
      }
      // 铜灯网格纹路（2×2）
      ctx.strokeStyle = c.lit ? "#fff3c4" : th.blkEdge;
      ctx.lineWidth = 1;
      ctx.strokeRect(s * 0.22, s * 0.22, s * 0.26, s * 0.26);
      ctx.strokeRect(s * 0.52, s * 0.22, s * 0.26, s * 0.26);
      ctx.strokeRect(s * 0.22, s * 0.52, s * 0.26, s * 0.26);
      ctx.strokeRect(s * 0.52, s * 0.52, s * 0.26, s * 0.26);
      break;
    }
    case "container": {
      // 箱子外形：木纹面 + 边框 + 盖沿
      slab(ctx, s, "#8a6b3d", "#5c4520");
      ctx.strokeStyle = "#5c4520";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(s * 0.1, s * 0.14, s * 0.8, s * 0.72);
      ctx.beginPath();
      ctx.moveTo(s * 0.1, s * 0.34);
      ctx.lineTo(s * 0.9, s * 0.34);
      ctx.stroke();
      // 锁扣
      ctx.fillStyle = "#c9b291";
      ctx.fillRect(s * 0.44, s * 0.28, s * 0.12, s * 0.14);
      // 容量数字
      if (c.n > 0) {
        ctx.fillStyle = "#ffe9b8";
        ctx.font = `${Math.max(9, s * 0.3)}px "JetBrains Mono", monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(c.n), cx, s * 0.64);
      }
      break;
    }
    case "piston":
    case "sticky_piston": {
      const sticky = c.t === "sticky_piston";
      slab(ctx, s, th.blkBase, c.extended ? RED : th.blkEdge);
      ctx.save();
      ctx.translate(cx, cx);
      ctx.rotate((c.f * Math.PI) / 2);
      // 活塞头（朝向上方=f 方向）
      const headOffset = c.extended ? -s * 0.5 : 0;
      const hy = -s * 0.5 + headOffset + s * 0.1;
      if (sticky) {
        // 粘性活塞：醒目的亮绿粘液面（本体画石灰绿，粘液高光更亮）
        ctx.fillStyle = "#6aa84f";
        ctx.fillRect(-s * 0.32, hy, s * 0.64, s * 0.24);
        ctx.fillStyle = "#a4d977";
        ctx.fillRect(-s * 0.26, hy + s * 0.03, s * 0.64, s * 0.09);
        // 粘液滴
        ctx.fillStyle = "#8fca68";
        ctx.beginPath();
        ctx.arc(-s * 0.16, hy + s * 0.2, s * 0.06, 0, Math.PI * 2);
        ctx.arc(s * 0.18, hy + s * 0.07, s * 0.045, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // 普通活塞：木纹米黄面
        ctx.fillStyle = "#b8a888";
        ctx.fillRect(-s * 0.32, hy, s * 0.64, s * 0.24);
        ctx.strokeStyle = "#8a7a5c";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(-s * 0.2, hy + s * 0.03);
        ctx.lineTo(-s * 0.2, hy + s * 0.21);
        ctx.moveTo(0, hy + s * 0.03);
        ctx.lineTo(0, hy + s * 0.21);
        ctx.moveTo(s * 0.2, hy + s * 0.03);
        ctx.lineTo(s * 0.2, hy + s * 0.21);
        ctx.stroke();
      }
      // 活塞臂
      ctx.fillStyle = "#8a7a5c";
      ctx.fillRect(-s * 0.1, -s * 0.1, s * 0.2, s * 0.4);
      ctx.restore();
      break;
    }
    case "note_block": {
      slab(ctx, s, "#4a3626", c.wasPowered ? RED : "#6b5238");
      ctx.fillStyle = c.wasPowered ? "#ffd76b" : "#c9b291";
      ctx.font = `${Math.max(10, s * 0.5)}px "JetBrains Mono", monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("♪", cx, cx + 1);
      // 左上角音名（类似红石粉强度数字）
      ctx.font = `600 ${Math.max(7, Math.round(s * 0.26))}px "JetBrains Mono", monospace`;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.strokeStyle = "rgba(5,8,16,0.9)";
      ctx.lineWidth = Math.max(1.5, s * 0.05);
      const nn = noteName(c.pitch);
      ctx.strokeText(nn, s * 0.05, s * 0.04);
      ctx.fillStyle = "#f3f5f9";
      ctx.fillText(nn, s * 0.06, s * 0.04);
      break;
    }
  }
}

export interface DrawOptions {
  layer: number;
  camera: Camera;
  width: number;
  height: number;
  hover?: { x: number; z: number } | null;
  hoverValid?: boolean;
  flashes?: Map<string, number>; // key -> 截止 timestamp(ms)
  now?: number;
  /** 投影模式：所有层由低到高叠加绘制（用于演示/预览） */
  projectAll?: boolean;
}

export function drawWorld(ctx: CanvasRenderingContext2D, world: World, o: DrawOptions) {
  const { camera, width, height, layer } = o;
  const s = CELL * camera.zoom;
  const th = themeColors();
  ctx.clearRect(0, 0, width, height);

  // 网格
  const x0 = Math.floor(-camera.x / s) - 1;
  const z0 = Math.floor(-camera.y / s) - 1;
  const x1 = Math.ceil((width - camera.x) / s) + 1;
  const z1 = Math.ceil((height - camera.y) / s) + 1;

  ctx.strokeStyle = th.blkEdgeSoft;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let gx = x0; gx <= x1; gx++) {
    const px = Math.round(camera.x + gx * s) + 0.5;
    ctx.moveTo(px, 0);
    ctx.lineTo(px, height);
  }
  for (let gz = z0; gz <= z1; gz++) {
    const pz = Math.round(camera.y + gz * s) + 0.5;
    ctx.moveTo(0, pz);
    ctx.lineTo(width, pz);
  }
  ctx.stroke();
  // 原点主轴
  ctx.strokeStyle = th.blkEdgeHard;
  ctx.beginPath();
  const ox = Math.round(camera.x) + 0.5;
  const oz = Math.round(camera.y) + 0.5;
  ctx.moveTo(ox, 0); ctx.lineTo(ox, height);
  ctx.moveTo(0, oz); ctx.lineTo(width, oz);
  ctx.stroke();

  // 残影：下方所有层由近到远叠加，透明度 = (50%)^间隔层数（隔 1 层 0.5、隔 2 层 0.25……）
  if (layer > 0) {
    for (let y = layer - 1; y >= 0; y--) {
      const gap = layer - y;
      ctx.save();
      ctx.globalAlpha = Math.pow(0.5, gap);
      for (const [k, c] of world.cells) {
        const [x, cy2, z] = parseKey(k);
        if (cy2 !== y) continue;
        const px = camera.x + x * s;
        const pz = camera.y + z * s;
        if (px > width || pz > height || px + s < 0 || pz + s < 0) continue;
        ctx.save();
        ctx.translate(px, pz);
        drawCell(ctx, world, c, x, y, z, s, world.tick);
        ctx.restore();
      }
      ctx.restore();
    }
  }

  // 当前层（或投影模式下的所有层）
  const current = o.projectAll
    ? [...world.cells.entries()].sort((a, b) => parseKey(a[0])[1] - parseKey(b[0])[1])
    : [...world.cells.entries()];
  for (const [k, c] of current) {
    const [x, y, z] = parseKey(k);
    if (!o.projectAll && y !== layer) continue;
    const px = camera.x + x * s;
    const pz = camera.y + z * s;
    if (px > width || pz > height || px + s < 0 || pz + s < 0) continue;
    ctx.save();
    ctx.translate(px, pz);
    drawCell(ctx, world, c, x, y, z, s, world.tick);
    ctx.restore();
  }

  // 音符闪光
  if (o.flashes) {
    const now = o.now ?? performance.now();
    for (const [k, until] of o.flashes) {
      if (until < now) continue;
      const [x, y, z] = parseKey(k);
      if (y !== layer) continue;
      const t = 1 - (until - now) / 500;
      const px = camera.x + x * s;
      const pz = camera.y + z * s;
      ctx.strokeStyle = `rgba(255,215,107,${1 - t})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px + s / 2, pz + s / 2, s * (0.3 + t * 0.9), 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // 悬停高亮
  if (o.hover) {
    const px = camera.x + o.hover.x * s;
    const pz = camera.y + o.hover.z * s;
    ctx.strokeStyle = o.hoverValid === false ? "rgba(255,80,80,0.8)" : "rgba(34,211,238,0.9)";
    ctx.lineWidth = 2;
    ctx.strokeRect(px + 1, pz + 1, s - 2, s - 2);
    if (o.hoverValid === false) {
      // 不可放置：红叉提示
      ctx.strokeStyle = "rgba(255,80,80,0.9)";
      ctx.lineWidth = Math.max(2, s * 0.07);
      const m = s * 0.3;
      ctx.beginPath();
      ctx.moveTo(px + m, pz + m);
      ctx.lineTo(px + s - m, pz + s - m);
      ctx.moveTo(px + s - m, pz + m);
      ctx.lineTo(px + m, pz + s - m);
      ctx.stroke();
    }
  }
}

// ---------- 3D 分层预览（仿 PPT「重新排序对象」：每层绕竖直轴侧转的层叠卡片视图） ----------
/** 每层升高的水平错位（格单位，向右上逐层错开） */
export const SHIFT3D_X = 0.42;
/** 侧转投影：x 轴压扁比例（cos），产生「绕竖直轴转过去」的透视收缩 */
export const TILT3D_C = 0.64;
/** 侧转投影：x 轴上斜量（sin），水平边向右上抬起，竖边保持竖直 */
export const TILT3D_S = 0.42;
/** 无悬停时卡片底的不透明度：半透明让下层透出来，一眼看到完整层叠结构 */
const CARD_ALPHA_IDLE = 0.55;
/** 悬停隔离时（更高层已飞走）卡片底的不透明度：关掉透明，看清当前层 */
const CARD_ALPHA_FOCUS = 0.95;
/** 飞出动画每帧插值系数（rAF 逐帧逼近目标位置） */
const FLY_LERP = 0.22;

export interface Draw3DOptions {
  camera: Camera;
  width: number;
  height: number;
  /** 相邻图层的纵向间距（格单位），越大层与层分得越开 */
  gap?: number;
  /** 鼠标悬停的层号（pick3DLayer 的结果）；null = 未悬停任何卡片 */
  hoverLayer?: number | null;
  /** 飞出动画状态（每层当前的横向像素偏移），由本函数逐帧推进、pick3DLayer 读取 */
  flyAnim?: Map<number, number>;
}

/** 世界包围盒（跨所有层）；空世界返回 null */
export function worldBounds(world: World): { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number } | null {
  if (world.cells.size === 0) return null;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const k of world.cells.keys()) {
    const [x, y, z] = parseKey(k);
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

/**
 * 3D 分层预览：每层画成一张绕竖直轴「侧过来」的卡片（x 轴压扁并上斜，仿 PPT 重新排序对象），
 * 向上逐层错位堆叠。无悬停时层底半透明，整叠结构一目了然；
 * 悬停某层时，比它高的层向右飞出画面，留下的层关掉透明，便于隔离查看。
 * 模拟状态实时反映（充能颜色/数字照常）。
 */
export function drawWorld3D(ctx: CanvasRenderingContext2D, world: World, o: Draw3DOptions) {
  const { camera, width, height } = o;
  const gap = o.gap ?? 0.55;
  const hover = o.hoverLayer ?? null;
  const flyAnim = o.flyAnim;
  ctx.clearRect(0, 0, width, height);
  const b = worldBounds(world);
  if (!b) return;
  const th = themeColors();
  const s = CELL * camera.zoom;
  const shiftX = SHIFT3D_X * s;
  const shiftY = gap * s;
  const pad = 1;
  const cols = b.maxX - b.minX + 1 + pad * 2;
  const rows = b.maxZ - b.minZ + 1 + pad * 2;
  const ox = (b.minX - pad) * s;
  const oz = (b.minZ - pad) * s;
  const accent = cssColor("--signal", "#22d3ee");

  for (let y = b.minY; y <= b.maxY; y++) {
    // 悬停隔离：比悬停层高的层向右飞出画面（flyAnim 记录当前像素偏移，逐帧逼近目标）
    const leftEdge = camera.x + y * shiftX + TILT3D_C * ox;
    const flyTarget = hover != null && y > hover ? width - leftEdge + 60 : 0;
    let fly = flyAnim?.get(y) ?? 0;
    fly += (flyTarget - fly) * FLY_LERP;
    if (Math.abs(fly - flyTarget) < 1) fly = flyTarget;
    flyAnim?.set(y, fly);

    const baseX = camera.x + y * shiftX + fly;
    const baseY = camera.y - y * shiftY;

    // 层间连接棱线：侧转后的四角连向上一层（悬停隔离时隐藏，避免跟着飞出的层拉扯）
    if (y < b.maxY && hover == null) {
      ctx.strokeStyle = th.blkEdgeSoft;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const corners: Array<[number, number]> = [
        [ox, oz], [ox + cols * s, oz], [ox, oz + rows * s], [ox + cols * s, oz + rows * s],
      ];
      for (const [u, v] of corners) {
        const sx = baseX + TILT3D_C * u;
        const sy = baseY + v - TILT3D_S * u;
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + shiftX, sy - shiftY);
      }
      ctx.stroke();
    }

    // 整层在「侧转坐标系」里绘制：(u,v) → (C·u, v − S·u)，卡片成为侧过来的平行四边形
    ctx.save();
    ctx.translate(baseX, baseY);
    ctx.transform(TILT3D_C, -TILT3D_S, 0, 1, 0, 0);

    // 卡片底：默认半透明透出下层；悬停隔离时（本层 ≤ 悬停层）关掉透明
    ctx.save();
    ctx.globalAlpha = hover != null ? CARD_ALPHA_FOCUS : CARD_ALPHA_IDLE;
    ctx.fillStyle = th.canvasBg;
    ctx.fillRect(ox, oz, cols * s, rows * s);
    ctx.restore();

    // 卡片网格
    ctx.strokeStyle = th.blkEdgeSoft;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = 0; gx <= cols; gx++) {
      const lx = ox + gx * s;
      ctx.moveTo(lx, oz);
      ctx.lineTo(lx, oz + rows * s);
    }
    for (let gz = 0; gz <= rows; gz++) {
      const lz = oz + gz * s;
      ctx.moveTo(ox, lz);
      ctx.lineTo(ox + cols * s, lz);
    }
    ctx.stroke();
    // 卡片边框（悬停层高亮）
    ctx.strokeStyle = y === hover ? accent : th.blkEdgeHard;
    ctx.lineWidth = y === hover ? 1.5 : 1;
    ctx.strokeRect(ox, oz, cols * s, rows * s);
    ctx.lineWidth = 1;

    // 本层元件（跟随平面一起侧转，产生「贴在斜面上」的观感）
    for (const [k, c] of world.cells) {
      const [x, cy2, z] = parseKey(k);
      if (cy2 !== y) continue;
      const u = x * s;
      const v = z * s;
      const sx = baseX + TILT3D_C * u;
      const sy = baseY + v - TILT3D_S * u;
      if (sx > width + s || sy > height + s || sx + s < -s || sy + s < -s) continue;
      ctx.save();
      ctx.translate(u, v);
      drawCell(ctx, world, c, x, y, z, s, world.tick);
      ctx.restore();
    }
    ctx.restore();

    // 层号标签（卡片左上角外，屏幕坐标绘制避免文字被侧转）
    ctx.font = `600 ${Math.max(9, Math.round(s * 0.34))}px "JetBrains Mono", monospace`;
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.fillStyle = y === hover ? accent : cssColor("--muted-foreground", "#8a8f99");
    ctx.fillText(`Y = ${y}`, baseX + TILT3D_C * ox, baseY + oz - TILT3D_S * ox - 3);
  }
}

/** 3D 预览点击/悬停拾取：返回命中的最上层层号；未命中任何卡片返回 null。flyAnim 与绘制共用，飞出中的层按当前位置判定 */
export function pick3DLayer(world: World, camera: Camera, px: number, py: number, gap = 0.55, flyAnim?: Map<number, number>): number | null {
  const b = worldBounds(world);
  if (!b) return null;
  const s = CELL * camera.zoom;
  const shiftX = SHIFT3D_X * s;
  const shiftY = gap * s;
  const pad = 1;
  for (let y = b.maxY; y >= b.minY; y--) {
    // 逆变换：去掉相机、飞出偏移与层叠错位，再反向侧转（u = px'/C，v = py' + S·u）
    const fx = flyAnim?.get(y) ?? 0;
    const u = (px - fx - camera.x - y * shiftX) / TILT3D_C;
    const v = py - camera.y + y * shiftY + TILT3D_S * u;
    const lx = u / s;
    const lz = v / s;
    if (lx >= b.minX - pad && lx <= b.maxX + 1 + pad && lz >= b.minZ - pad && lz <= b.maxZ + 1 + pad) return y;
  }
  return null;
}

/** 生成电路缩略图 dataURL（所有层投影，上层覆盖下层） */
export function renderPreview(data: CircuitData, width = 320, height = 200): string {
  const world = WorldCls.fromJSON(data);
  for (let i = 0; i < 8; i++) world.step(); // 让稳定电源呈现真实状态
  if (world.cells.size === 0) return "";
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const k of world.cells.keys()) {
    const [x, , z] = parseKey(k);
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  const cols = maxX - minX + 1;
  const rows = maxZ - minZ + 1;
  const s = Math.max(6, Math.min((width - 16) / cols, (height - 16) / rows, 24));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = themeColors().canvasBg;
  ctx.fillRect(0, 0, width, height);
  const offX = (width - cols * s) / 2;
  const offZ = (height - rows * s) / 2;
  // 逐层从低到高投影
  const byLayer = [...world.cells.entries()].sort((a, b) => {
    const ya = parseKey(a[0])[1];
    const yb = parseKey(b[0])[1];
    return ya - yb;
  });
  for (const [k, c] of byLayer) {
    const [x, y, z] = parseKey(k);
    ctx.save();
    ctx.translate(offX + (x - minX) * s, offZ + (z - minZ) * s);
    drawCell(ctx, world, c, x, y, z, s, world.tick);
    ctx.restore();
  }
  return canvas.toDataURL("image/png");
}

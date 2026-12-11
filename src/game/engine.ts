// 红石模拟引擎 —— 以“红石刻”(1RT = 0.1s) 为步长的离散事件模拟
// 覆盖《我的世界》Java 版红石的常用子集：
//   红石粉衰减传导 / 强弱充能 / 火把反相 / 中继器延迟与锁存 /
//   比较器比较与减法 / 侦测器脉冲 / 活塞伸出 / 音符盒发声
// 已知简化（UI 中注明）：活塞不推动方块、无准连通(QC)、比较器不读容器。

import { BLOCK_TYPES } from "@contracts/types";
import type { BlockType, CircuitData, Facing, PlacedCell } from "@contracts/types";

export const MAX_LAYER = 299; // y: 0..299

export const DIRS: ReadonlyArray<readonly [number, number]> = [
  [0, -1], // 0 北
  [1, 0], // 1 东
  [0, 1], // 2 南
  [-1, 0], // 3 西
];

export const keyOf = (x: number, y: number, z: number) => `${x},${y},${z}`;
export function parseKey(k: string): [number, number, number] {
  const [x, y, z] = k.split(",").map(Number);
  return [x, y, z];
}

export interface SimCell {
  t: BlockType;
  f: Facing;
  /** 拉杆开启（持久状态） */
  on: boolean;
  /** 中继器档位 1-4 */
  d: 1 | 2 | 3 | 4;
  /** 比较器模式 */
  m: "compare" | "subtract";
  /** 红石火把：true=依附侧墙（f 为附着方向），false=立于地面 */
  wall: boolean;
  /** 音符盒音高 0-24 */
  pitch: number;
  /** 红石粉连接形态：true=无连接时呈点状，false=十字形向四方向延伸（渲染用，不影响信号） */
  dot: boolean;
  // —— 运行时状态 ——
  /** 红石粉强度 / 实体方块弱充能强度 0-15 */
  power: number;
  /** 实体方块强充能强度 0-15 */
  strong: number;
  /** 火把点亮 / 红石灯点亮 */
  lit: boolean;
  /** 中继器/比较器/侦测器输出强度 */
  output: number;
  /** 活塞是否伸出 */
  extended: boolean;
  /** 计划任务：目标 tick + 要写入的字段 */
  pendingTick: number;
  pendingField: "" | "lit" | "output" | "extended";
  pendingValue: number;
  /** 按钮释放 tick */
  pressedUntil: number;
  /** 侦测器脉冲结束 tick */
  pulseUntil: number;
  /** 侦测器上次观察到的签名 */
  observed: string;
  /** 音符盒上一 tick 是否被激活 */
  wasPowered: boolean;
  /** 容器容量 0-15（比较器读取） */
  n: number;
}

export interface SimEvent {
  type: "note";
  x: number;
  y: number;
  z: number;
  pitch: number;
}

/**
 * 一组单元格的运行时状态签名（调试模式的帧静态/动态判定用）。
 * 只覆盖运行时字段：布局与配置（t/f/d/m 等）在模拟中不变，不影响判定。
 * 相邻两 tick 签名相同 ⇒ 后一 tick 为“静态帧”，否则为“动态帧”；第 0 tick 一律视为静态。
 */
export function cellsSignature(cells: Iterable<[string, SimCell]>): string {
  const arr = [...cells].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const p: string[] = [];
  for (const [k, c] of arr) {
    p.push(
      k, "=", c.on ? "1" : "0", c.power, c.strong, c.lit ? "1" : "0", c.output,
      c.extended ? "1" : "0", c.pendingTick, c.pendingField, c.pendingValue,
      c.pressedUntil, c.pulseUntil, c.observed, c.wasPowered ? "1" : "0", c.n, ";",
    );
  }
  return p.join(",");
}

export function makeCell(p: PlacedCell): SimCell {
  return {
    t: p.t,
    f: p.f,
    on: p.on ?? false,
    d: p.d ?? 1,
    m: p.m ?? "compare",
    wall: p.w ?? false,
    pitch: p.pitch ?? 0,
    power: 0,
    strong: 0,
    lit: p.t === "torch", // 火把默认点亮
    output: 0,
    extended: false,
    pendingTick: -1,
    pendingField: "",
    pendingValue: 0,
    pressedUntil: -1,
    pulseUntil: -1,
    // "INIT" 使首个 tick 产生一次基线脉冲（如同游戏中放置侦测器）
    observed: p.t === "observer" ? "INIT" : "",
    wasPowered: false,
    n: p.n ?? 0,
    dot: p.dot ?? false,
  };
}

const SOLID = new Set<BlockType>(["block", "lamp", "copper_bulb", "note_block", "observer", "piston", "sticky_piston", "target", "container"]);
/** 可被充能的实体方块 */
const POWERABLE_SOLID = new Set<BlockType>(["block", "lamp", "copper_bulb", "note_block", "target"]);
/** 会被“激活”的机械类元件 */
const CONSUMER = new Set<BlockType>(["lamp", "copper_bulb", "piston", "sticky_piston", "note_block", "repeater", "comparator"]);
/** 完整方块：可作为拉杆/红石粉/中继器等“不完整方块”的支撑面 */
const FULL_SUPPORT = new Set<BlockType>(["block", "glass", "lamp", "copper_bulb", "piston", "sticky_piston", "note_block"]);
/** 放置时需要下方是完整方块的元件 */
const NEED_SUPPORT_BELOW = new Set<BlockType>(["lever", "button", "dust", "repeater", "comparator", "observer", "container"]);

export class World {
  cells = new Map<string, SimCell>();
  tick = 0;

  get(x: number, y: number, z: number): SimCell | undefined {
    return this.cells.get(keyOf(x, y, z));
  }

  /**
   * 放置支撑校验：不完整方块下方必须是完整方块（第 0 层视为地面，直接允许）；
   * 侧插火把的附着方向上也必须是完整方块。
   */
  canPlace(x: number, y: number, z: number, p: PlacedCell): boolean {
    const belowFull = () => {
      if (y === 0) return true; // 第 0 层下面是基座/地面，视为完整方块
      const b = this.get(x, y - 1, z);
      return !!b && FULL_SUPPORT.has(b.t);
    };
    if (NEED_SUPPORT_BELOW.has(p.t)) return belowFull();
    if (p.t === "torch") {
      if (p.w) {
        const [dx, dz] = DIRS[p.f];
        const n = this.get(x + dx, y, z + dz);
        return !!n && FULL_SUPPORT.has(n.t);
      }
      return belowFull();
    }
    return true;
  }

  place(x: number, y: number, z: number, p: PlacedCell): void {
    this.cells.set(keyOf(x, y, z), makeCell(p));
  }

  remove(x: number, y: number, z: number): boolean {
    return this.cells.delete(keyOf(x, y, z));
  }

  /** 清空所有元件并重置 tick（“清空画布”用） */
  clear(): void {
    this.cells.clear();
    this.tick = 0;
  }

  clearRuntime(): void {
    this.tick = 0;
    for (const c of this.cells.values()) {
      const fresh = makeCell({ t: c.t, f: c.f, on: c.on, d: c.d, m: c.m, w: c.wall, n: c.n, dot: c.dot });
      fresh.pitch = c.pitch;
      Object.assign(c, fresh);
    }
  }

  /** 完整运行时快照（调试模式的时间旅行用）：布局 + 全部运行时字段 + tick */
  snapshot(): { tick: number; cells: Array<[string, SimCell]> } {
    const cells: Array<[string, SimCell]> = [];
    for (const [k, c] of this.cells) cells.push([k, { ...c }]);
    return { tick: this.tick, cells };
  }

  /** 恢复快照：布局与运行时状态一并还原 */
  restoreSnapshot(s: { tick: number; cells: Array<[string, SimCell]> }): void {
    this.cells.clear();
    for (const [k, c] of s.cells) this.cells.set(k, { ...c });
    this.tick = s.tick;
  }

  /** 读取某个坐标邻居作为输入的信号强度（供 UI 显示各边输入） */
  readInput(x: number, y: number, z: number): number {
    return this.inputLevel(x, y, z);
  }

  /** 当前运行时状态签名（帧静态/动态判定用，见 cellsSignature） */
  stateSignature(): string {
    return cellsSignature(this.cells);
  }

  toJSON(): CircuitData {
    const cells: Record<string, PlacedCell> = {};
    for (const [k, c] of this.cells) {
      const p: PlacedCell = { t: c.t, f: c.f };
      if (c.t === "lever") p.on = c.on;
      if (c.t === "repeater") p.d = c.d;
      if (c.t === "comparator") p.m = c.m;
      if (c.t === "torch" && c.wall) p.w = true;
      if (c.t === "note_block" && c.pitch > 0) p.pitch = c.pitch;
      if (c.t === "container" && c.n > 0) p.n = c.n;
      if (c.t === "dust" && c.dot) p.dot = true;
      cells[k] = p;
    }
    return { version: 1, cells };
  }

  static fromJSON(data: CircuitData): World {
    const w = new World();
    for (const [k, p] of Object.entries(data.cells)) {
      // 跳过已下架的元件类型（兼容旧存档）
      if (!(BLOCK_TYPES as readonly string[]).includes(p.t)) continue;
      const [x, y, z] = parseKey(k);
      w.place(x, y, z, p);
    }
    return w;
  }

  // ---------------------------------------------------------------
  // 信号传导
  // ---------------------------------------------------------------

  /** 某个电源类元件直接向邻格输出的强度（弱充能方向无关部分） */
  private sourceWeak(c: SimCell): number {
    switch (c.t) {
      case "lever":
        return c.on ? 15 : 0;
      case "button":
        return this.tick < c.pressedUntil ? 15 : 0;
      default:
        return 0;
    }
  }

  /**
   * cell c 在 (x,y,z) 向目标格 (tx,ty,tz) 的“直接输出”（中继器/比较器/侦测器的定向输出）
   * 返回 -1 表示没有输出到该格。
   */
  private directedOutput(
    c: SimCell,
    x: number,
    y: number,
    z: number,
    tx: number,
    ty: number,
    tz: number,
  ): number {
    if (y !== ty) return -1;
    const [dx, dz] = DIRS[c.f];
    switch (c.t) {
      case "repeater":
        if (x + dx !== tx || z + dz !== tz) return -1;
        return c.output > 0 ? 15 : -1;
      case "comparator":
        if (x + dx !== tx || z + dz !== tz) return -1;
        return c.output > 0 ? c.output : -1;
      case "observer":
        // 侦测器从“背面”（脸的反方向）输出
        if (x - dx !== tx || z - dz !== tz) return -1;
        return this.tick < c.pulseUntil ? 15 : -1;
      default:
        return -1;
    }
  }

  /** 火把附着格：wall 态依附朝向侧方块，否则立于脚下方块 */
  private torchAnchor(x: number, y: number, z: number, c: SimCell): SimCell | undefined {
    if (c.wall) {
      const [dx, dz] = DIRS[c.f];
      const side = this.get(x + dx, y, z + dz);
      return side && SOLID.has(side.t) ? side : undefined;
    }
    const below = this.get(x, y - 1, z);
    if (below && SOLID.has(below.t)) return below;
    return undefined;
  }

  /**
   * 一个实体方块（block/lamp/note_block）当前的总充能（弱+强）是否大于 0
   * 供火把反相、机械激活判断使用。
   */
  private blockPowered(c: SimCell): boolean {
    return c.power > 0 || c.strong > 0;
  }

  /**
   * 计算瞬时信号网络：红石粉强度、实体方块弱/强充能。
   * 通过松弛迭代直到稳定。
   */
  private solveInstant(): void {
    // 1) 重置
    for (const c of this.cells.values()) {
      if (c.t === "dust") c.power = 0;
      if (POWERABLE_SOLID.has(c.t)) {
        c.power = 0;
        c.strong = 0;
      }
    }

    const entries = [...this.cells.entries()];
    // 2) 松弛迭代
    for (let pass = 0; pass < 64; pass++) {
      let changed = false;
      for (const [k, c] of entries) {
        const [x, y, z] = parseKey(k);

        if (c.t === "dust") {
          let best = 0;
          // 邻接红石粉：同层 4 方向 + 上一层 4 方向 + 下一层 4 方向
          for (const [dx, dz] of DIRS) {
            const same = this.get(x + dx, y, z + dz);
            if (same?.t === "dust") best = Math.max(best, same.power - 1);
            // 上方的粉：要求 (x,y+1,z) 不是实体方块压住
            const aboveSelf = this.get(x, y + 1, z);
            if (!(aboveSelf && SOLID.has(aboveSelf.t))) {
              const up = this.get(x + dx, y + 1, z + dz);
              if (up?.t === "dust") best = Math.max(best, up.power - 1);
            }
            // 下方的粉：要求目标粉上方没有被实体方块压住
            const aboveTarget = this.get(x + dx, y + 1, z + dz);
            if (!(aboveTarget && SOLID.has(aboveTarget.t))) {
              const down = this.get(x + dx, y - 1, z + dz);
              if (down?.t === "dust") best = Math.max(best, down.power - 1);
            }
          }
          // 六个方向的邻居：电源弱充能 / 定向输出 / 强充能方块 / 火把从下方顶上来
          for (const [ox, oy, oz] of [
            [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0],
          ] as const) {
            const n = this.get(x + ox, y + oy, z + oz);
            if (!n) continue;
            best = Math.max(best, this.sourceWeak(n));
            const dir = this.directedOutput(n, x + ox, y + oy, z + oz, x, y, z);
            if (dir > 0) best = Math.max(best, dir);
            if (POWERABLE_SOLID.has(n.t) && n.strong > 0) best = Math.max(best, n.strong);
            if (n.t === "torch" && n.lit && oy === -1) best = Math.max(best, 15);
            // 火把充能同层相邻的粉（MC 行为：立于地面或附墙的火把都向四周的粉供能）
            if (n.t === "torch" && n.lit && oy === 0) best = Math.max(best, 15);
          }
          if (best !== c.power) {
            c.power = best;
            changed = true;
          }
          continue;
        }

        if (POWERABLE_SOLID.has(c.t)) {
          let weak = 0;
          let strong = 0;
          for (const [ox, oy, oz] of [
            [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0],
          ] as const) {
            const nx = x + ox, ny = y + oy, nz = z + oz;
            const n = this.get(nx, ny, nz);
            if (!n) continue;
            // 电源直接供能
            weak = Math.max(weak, this.sourceWeak(n));
            // 相邻红石粉弱充能（近似：不要求指向）
            if (n.t === "dust" && n.power > 0) weak = Math.max(weak, n.power);
            // 标靶特性：红石粉会被主动吸引转向它，指向它的粉对其「强充能」，
            // 因此标靶能像中继节点一样把信号转发给另一侧的红石粉（普通实体方块做不到）
            if (n.t === "dust" && n.power > 0 && c.t === "target") strong = Math.max(strong, n.power);
            // 头顶红石粉强充能
            if (n.t === "dust" && n.power > 0 && oy === 1) strong = Math.max(strong, n.power);
            // 火把从下方顶上
            if (n.t === "torch" && n.lit && oy === -1) weak = Math.max(weak, 15);
            // 定向输出（中继器/比较器/侦测器 强充能方块）
            const dir = this.directedOutput(n, nx, ny, nz, x, y, z);
            if (dir > 0) {
              strong = Math.max(strong, dir);
              weak = Math.max(weak, dir);
            }
            // 按钮/拉杆 附着强充能：附着在脚下的
            if ((n.t === "lever" || n.t === "button") && oy === 1) {
              const lv = this.sourceWeak(n);
              if (lv > 0) strong = Math.max(strong, lv);
            }
          }
          if (weak !== c.power || strong !== c.strong) {
            c.power = weak;
            c.strong = strong;
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
  }

  /**
   * 判断位于 (x,y,z) 的机械/输入端是否被“激活”：
   * 自身充能，或六邻居中有指向它的输出 / 供能 / 强充能方块 / 脚下火把。
   */
  private isActivated(x: number, y: number, z: number): boolean {
    const self = this.get(x, y, z);
    if (self && POWERABLE_SOLID.has(self.t) && this.blockPowered(self)) return true;
    for (const [ox, oy, oz] of [
      [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0],
    ] as const) {
      const nx = x + ox, ny = y + oy, nz = z + oz;
      const n = this.get(nx, ny, nz);
      if (!n) continue;
      if (this.sourceWeak(n) > 0) return true;
      if (n.t === "dust" && n.power > 0) return true;
      if (n.t === "torch" && n.lit && oy === -1) return true;
      if (POWERABLE_SOLID.has(n.t) && this.blockPowered(n)) return true;
      if (this.directedOutput(n, nx, ny, nz, x, y, z) > 0) return true;
    }
    return false;
  }

  /** 读取 (x,y,z) 处作为中继器/比较器输入端的信号强度 */
  private inputLevel(x: number, y: number, z: number): number {
    const c = this.get(x, y, z);
    if (!c) return 0;
    if (c.t === "dust") return c.power;
    if (POWERABLE_SOLID.has(c.t)) return Math.max(c.power, c.strong);
    const sw = this.sourceWeak(c);
    if (sw > 0) return sw;
    if (c.t === "torch" && c.lit) return 15;
    if (c.t === "repeater") return c.output > 0 ? 15 : 0;
    if (c.t === "comparator") return c.output;
    if (c.t === "observer") return this.tick < c.pulseUntil ? 15 : 0;
    if (c.t === "container") return c.n;
    return 0;
  }

  /** 侦测器观察格的签名 */
  private observeSignature(x: number, y: number, z: number): string {
    const c = this.get(x, y, z);
    if (!c) return "air";
    let sig = `${c.t}:${c.f}:${c.power}:${c.strong}:${c.lit ? 1 : 0}:${c.extended ? 1 : 0}:${c.on ? 1 : 0}`;
    // 侦测器/按钮的脉冲状态也属于“变化”，否则侦测器对拍时钟无法互相触发
    if (c.t === "observer") sig += `:${this.tick < c.pulseUntil ? 1 : 0}`;
    if (c.t === "button") sig += `:${this.tick < c.pressedUntil ? 1 : 0}`;
    return sig;
  }

  /** 推进一个红石刻，返回本 tick 产生的事件 */
  step(): SimEvent[] {
    this.tick++;
    const events: SimEvent[] = [];

    // 1) 应用到期的计划任务
    for (const c of this.cells.values()) {
      if (c.pendingField && c.pendingTick <= this.tick) {
        if (c.pendingField === "lit") c.lit = c.pendingValue > 0;
        else if (c.pendingField === "output") c.output = c.pendingValue;
        else if (c.pendingField === "extended") c.extended = c.pendingValue > 0;
        c.pendingField = "";
        c.pendingTick = -1;
      }
    }

    // 2) 解算瞬时网络
    this.solveInstant();

    // 3) 评估各元件，安排下一状态
    for (const [k, c] of this.cells) {
      const [x, y, z] = parseKey(k);
      switch (c.t) {
        case "torch": {
          const anchor = this.torchAnchor(x, y, z, c);
          const wantLit = !(anchor && POWERABLE_SOLID.has(anchor.t) && this.blockPowered(anchor));
          if (wantLit !== c.lit && c.pendingField !== "lit") {
            c.pendingField = "lit";
            c.pendingValue = wantLit ? 1 : 0;
            c.pendingTick = this.tick + 1; // 火把延迟 1RT
          }
          break;
        }
        case "repeater": {
          // 锁存：侧面有中继器/比较器输出指向它
          const [dx, dz] = DIRS[c.f];
          const left = DIRS[(c.f + 3) % 4];
          const right = DIRS[(c.f + 1) % 4];
          let locked = false;
          for (const [lx, lz] of [left, right]) {
            const side = this.get(x + lx, y, z + lz);
            if (!side) continue;
            if (
              (side.t === "repeater" || side.t === "comparator") &&
              this.directedOutput(side, x + lx, y, z + lz, x, y, z) > 0
            ) {
              locked = true;
              break;
            }
          }
          if (!locked) {
            const input = this.inputLevel(x - dx, y, z - dz) > 0 ? 15 : 0;
            if (input !== c.output && c.pendingField !== "output") {
              c.pendingField = "output";
              c.pendingValue = input;
              c.pendingTick = this.tick + c.d; // 档位延迟
            }
          } else if (c.pendingField === "output") {
            // 锁存期间取消未应用的翻转
            c.pendingField = "";
            c.pendingTick = -1;
          }
          break;
        }
        case "comparator": {
          const [dx, dz] = DIRS[c.f];
          const back = this.inputLevel(x - dx, y, z - dz);
          const left = DIRS[(c.f + 3) % 4];
          const right = DIRS[(c.f + 1) % 4];
          const sideL = this.inputLevel(x + left[0], y, z + left[1]);
          const sideR = this.inputLevel(x + right[0], y, z + right[1]);
          const side = Math.max(sideL, sideR);
          // 容器直读其容量（不受侧面影响），否则按比较/减法运算
          const backCell = this.get(x - dx, y, z - dz);
          const out =
            backCell?.t === "container"
              ? back
              : back === 0
                ? 0
                : c.m === "subtract"
                  ? Math.max(0, back - side)
                  : back >= side
                    ? back
                    : 0;
          if (out !== c.output && c.pendingField !== "output") {
            c.pendingField = "output";
            c.pendingValue = out;
            c.pendingTick = this.tick + 1;
          }
          break;
        }
        case "observer": {
          // 观察“脸前”（朝向的反方向是输出，脸在朝向侧）
          const [dx, dz] = DIRS[c.f];
          const sig = this.observeSignature(x + dx, y, z + dz);
          if (c.observed === "") {
            c.observed = sig; // 首次建立基线，不触发
          } else if (sig !== c.observed) {
            c.observed = sig;
            // 脉冲需跨越下一整个 tick 才能被同步评估的邻居看到
            c.pulseUntil = this.tick + 2;
          }
          break;
        }
        case "piston":
        case "sticky_piston": {
          const want = this.isActivated(x, y, z);
          if (want !== c.extended && c.pendingField !== "extended") {
            c.pendingField = "extended";
            c.pendingValue = want ? 1 : 0;
            c.pendingTick = this.tick + 1;
          }
          break;
        }
        case "lamp": {
          c.lit = this.isActivated(x, y, z);
          break;
        }
        case "copper_bulb": {
          // T 触发器：充能上升沿翻转亮灭，断电后再充能才关闭（与 MC 铜灯一致）
          const powered = this.isActivated(x, y, z);
          if (powered && !c.wasPowered) c.lit = !c.lit;
          c.wasPowered = powered;
          break;
        }
        case "note_block": {
          const powered = this.isActivated(x, y, z);
          if (powered && !c.wasPowered) {
            events.push({ type: "note", x, y, z, pitch: c.pitch });
          }
          c.wasPowered = powered;
          break;
        }
        default:
          break;
      }
    }

    return events;
  }

  // ---------------------------------------------------------------
  // 交互
  // ---------------------------------------------------------------

  /** 用“交互工具”点击格子：拉杆切换 / 按钮按下 / 中继器换挡 / 比较器切模式 / 音符盒调音 */
  interact(x: number, y: number, z: number): SimEvent[] {
    const c = this.get(x, y, z);
    if (!c) return [];
    switch (c.t) {
      case "lever":
        c.on = !c.on;
        return [];
      case "button":
        c.pressedUntil = this.tick + 10; // 石头按钮 1 秒
        return [];
      case "repeater":
        c.d = ((c.d % 4) + 1) as 1 | 2 | 3 | 4;
        return [];
      case "comparator":
        c.m = c.m === "compare" ? "subtract" : "compare";
        return [];
      case "note_block":
        c.pitch = (c.pitch + 1) % 25;
        return [{ type: "note", x, y, z, pitch: c.pitch }];
      case "container":
        c.n = (c.n + 1) % 16;
        return [];
      default:
        return [];
    }
  }
}

export { CONSUMER, POWERABLE_SOLID, SOLID };

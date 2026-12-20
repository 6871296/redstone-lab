import { World } from "./engine";
import type { PlacedCell } from "@contracts/types";

type Cell = [number, number, number, PlacedCell];

/** 示例 1：火把闪烁时钟 */
function torchClock(): Cell[] {
  return [
    // 方块 + 侧插火把构成反相环：火把点亮身旁的粉，粉经 (0,0,1) 弱充能方块，方块又把火把熄灭
    [0, 0, 0, { t: "block", f: 0 }],
    [1, 0, 0, { t: "torch", f: 3, w: true }],
    [1, 0, 1, { t: "dust", f: 0 }],
    [0, 0, 1, { t: "dust", f: 0 }],
    [1, 0, 2, { t: "dust", f: 0 }],
    [1, 0, 3, { t: "dust", f: 0 }],
    [1, 0, 4, { t: "lamp", f: 0 }],
  ];
}

/** 示例 2：侦测器对拍时钟 */
function observerClock(): Cell[] {
  return [
    [2, 0, 0, { t: "observer", f: 1 }],
    [3, 0, 0, { t: "observer", f: 3 }],
    [1, 0, 0, { t: "lamp", f: 0 }],
    [4, 0, 0, { t: "lamp", f: 0 }],
    [4, 0, 1, { t: "note_block", f: 0 }],
  ];
}

/** 示例 3：按钮触发的中继器延迟链 + 活塞 + 音符盒 */
function buttonDelayChain(): Cell[] {
  return [
    [0, 0, 0, { t: "button", f: 0 }],
    [1, 0, 0, { t: "repeater", f: 1, d: 2 }],
    [2, 0, 0, { t: "repeater", f: 1, d: 2 }],
    [3, 0, 0, { t: "repeater", f: 1, d: 4 }],
    [4, 0, 0, { t: "dust", f: 0 }],
    [5, 0, 0, { t: "lamp", f: 0 }],
    // 侧路：中继器只向前输出，支路必须用中继器取信号（d=1，最先触发）
    [2, 0, 1, { t: "repeater", f: 2, d: 1 }],
    [2, 0, 2, { t: "sticky_piston", f: 0 }],
    // 音符盒支路加 4 档中继器，让时序为：活塞 → 灯 → 音符盒
    [4, 0, 1, { t: "repeater", f: 2, d: 4 }],
    [4, 0, 2, { t: "note_block", f: 0 }],
  ];
}

export interface ExampleCircuit {
  key: string;
  name: string;
  description: string;
  /** 序列化后的电路数据（与云端 circuit.data 同格式） */
  data: string;
}

function serialize(cells: Cell[]): string {
  const w = new World();
  for (const [x, y, z, c] of cells) w.place(x, y, z, c);
  return JSON.stringify(w.toJSON());
}

/** 内置示例电路：首页展示 + 编辑器一键载入 */
export const EXAMPLES: ExampleCircuit[] = [
  {
    key: "torch-clock",
    name: "火把闪烁时钟",
    description:
      "最经典的自激时钟：红石火把点亮身旁的红石粉，红石粉充能火把附着的方块，又把火把自己熄灭，循环往复。运行模拟即可看到红石灯以约 2RT 周期高速闪烁，是各种自动装置的节拍源。",
    data: serialize(torchClock()),
  },
  {
    key: "observer-clock",
    name: "侦测器对拍时钟",
    description:
      "两个侦测器面对面放置，互相检测对方的脉冲变化，形成高频自激振荡。两侧红石灯交替闪烁，上方音符盒随之发声。",
    data: serialize(observerClock()),
  },
  {
    key: "button-delay-chain",
    name: "按钮延迟链 · 活塞门铃",
    description:
      "按下按钮，信号沿中继器链逐级延迟传递：侧路中继器先触发粘性活塞，主链随后点亮红石灯，末端经 4 档延迟最后敲响音符盒。用交互工具点击按钮试试。",
    data: serialize(buttonDelayChain()),
  },
];

export function findExample(key: string | null): ExampleCircuit | null {
  if (!key) return null;
  return EXAMPLES.find((e) => e.key === key) ?? null;
}

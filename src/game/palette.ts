import type { BlockType } from "@contracts/types";

export interface BlockDef {
  type: BlockType;
  name: string;
  category: "signal" | "source" | "machine";
  /** 是否有朝向 */
  directional: boolean;
  hint: string;
}

export const BLOCK_DEFS: Record<BlockType, BlockDef> = {
  block: { type: "block", name: "实体方块", category: "signal", directional: false, hint: "可被充能并传递给元件；红石粉可放在上面；会夹断高度差 1 格的红石粉；不会吸引红石粉连线" },
  target: { type: "target", name: "标靶", category: "signal", directional: false, hint: "红石导体：主动吸引相邻红石粉转向连接，充能后向四周传递信号" },
  glass: { type: "glass", name: "玻璃", category: "signal", directional: false, hint: "红石粉可放在上面；不夹断上下层之间的红石粉（也不可被充能）" },
  dust: { type: "dust", name: "红石粉", category: "signal", directional: false, hint: "传导信号，每格衰减 1 级，最远 15 格" },
  torch: { type: "torch", name: "红石火把", category: "signal", directional: true, hint: "非门：附着的方块被充能时熄灭（1RT 延迟）" },
  repeater: { type: "repeater", name: "中继器", category: "signal", directional: true, hint: "单向二极管，延迟 1-4 档，可被侧面锁存" },
  comparator: { type: "comparator", name: "比较器", category: "signal", directional: true, hint: "比较或减法模式，保持/削弱信号" },
  lever: { type: "lever", name: "拉杆", category: "source", directional: true, hint: "手动开关，持续输出 15 级信号" },
  button: { type: "button", name: "按钮", category: "source", directional: true, hint: "按下后输出 1 秒（10RT）脉冲" },
  observer: { type: "observer", name: "侦测器", category: "source", directional: true, hint: "检测脸前方块变化，从背面输出 1RT 脉冲" },
  lamp: { type: "lamp", name: "红石灯", category: "machine", directional: false, hint: "被充能时发光" },
  copper_bulb: { type: "copper_bulb", name: "铜灯", category: "machine", directional: false, hint: "充能一次点亮，断开再充能一次熄灭（T 触发器）" },
  piston: { type: "piston", name: "活塞", category: "machine", directional: true, hint: "被激活时伸出（本模拟器不推动方块）" },
  sticky_piston: { type: "sticky_piston", name: "粘性活塞", category: "machine", directional: true, hint: "被激活时伸出（本模拟器不拉动方块）" },
  note_block: { type: "note_block", name: "音符盒", category: "machine", directional: false, hint: "信号上升沿发声，交互点击可调 25 级音高" },
  container: { type: "container", name: "容器", category: "machine", directional: false, hint: "点击循环设置容量 0-15；比较器对准它时输出该强度" },
};

export const CATEGORIES: Array<{ id: BlockDef["category"]; name: string }> = [
  { id: "signal", name: "信号传导" },
  { id: "source", name: "电源" },
  { id: "machine", name: "机械输出" },
];

export const FACING_NAMES = ["北", "东", "南", "西"] as const;

export type ToolId = "interact" | "pan" | "select" | "erase" | "picker";

export const TOOLS: Array<{ id: ToolId; name: string; hint: string }> = [
  { id: "select", name: "选择", hint: "框选元件 · 拖动移动 · Ctrl+C/X/V 复制剪切粘贴 · Del 清空" },
  { id: "interact", name: "鼠标", hint: "点击切换元件状态 · 拖到别格松开移动元件 · 右键或长按打开属性" },
  { id: "erase", name: "橡皮", hint: "按住拖动，划过的元件变成空气" },
  { id: "picker", name: "选取元件", hint: "点击元件，松开后选中它作为当前笔刷" },
  { id: "pan", name: "平移", hint: "拖动平移画布" },
];

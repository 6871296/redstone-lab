// 元件属性弹窗：右键元件打开，集中编辑朝向与状态
import { useState } from "react";
import type { LucideIcon } from "lucide-react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Play } from "lucide-react";
import type { BlockType, Facing } from "@contracts/types";
import { BLOCK_DEFS, FACING_NAMES } from "@/game/palette";
import { cellIconUrl } from "@/game/icons";
import { noteName } from "@/game/renderer";
import { playNote } from "@/game/audio";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";

export interface CellProps {
  t: string;
  f: Facing;
  on: boolean;
  d: 1 | 2 | 3 | 4;
  m: "compare" | "subtract";
  w: boolean;
  n: number;
  pitch: number;
  dot: boolean;
  // —— 运行时状态（只读展示） ——
  power: number;
  strong: number;
  lit: boolean;
  output: number;
  extended: boolean;
}

export interface PropsPatch {
  f?: Facing;
  on?: boolean;
  d?: 1 | 2 | 3 | 4;
  m?: "compare" | "subtract";
  w?: boolean;
  n?: number;
  pitch?: number;
  dot?: boolean;
}

const DIR_ARROWS: Record<Facing, { icon: LucideIcon; label: string }> = {
  0: { icon: ArrowUp, label: "北" },
  1: { icon: ArrowRight, label: "东" },
  2: { icon: ArrowDown, label: "南" },
  3: { icon: ArrowLeft, label: "西" },
};

export function CellPropsDialog({
  cell,
  readOnly,
  onApply,
  onClose,
}: {
  cell: CellProps | null;
  readOnly: boolean;
  onApply: (patch: PropsPatch) => void;
  onClose: () => void;
}) {
  // 每次打开新元件时重置草稿（配合调用处的 key={...} 重挂载）
  const [draft, setDraft] = useState<CellProps | null>(cell);
  const d = draft ?? cell;
  if (!cell || !d) return null;

  const def = BLOCK_DEFS[cell.t as keyof typeof BLOCK_DEFS];
  const name = def?.name ?? cell.t;
  const upd = (patch: Partial<CellProps>) => setDraft({ ...d, ...patch });
  const dirty =
    d.f !== cell.f || d.on !== cell.on || d.d !== cell.d || d.m !== cell.m ||
    d.w !== cell.w || d.n !== cell.n || d.pitch !== cell.pitch || d.dot !== cell.dot;

  // 实时外观图标：配置项用草稿值（改朝向/开关立即反映），运行时项用世界实际状态
  const iconUrl = cellIconUrl(cell.t as BlockType, {
    f: d.f, on: d.on, d: d.d, m: d.m, w: d.w, n: d.n, pitch: d.pitch, dot: d.dot,
    power: cell.power, strong: cell.strong, lit: cell.lit, output: cell.output, extended: cell.extended,
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xs">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5 text-sm">
            <img
              src={iconUrl}
              alt=""
              className="h-9 w-9 rounded-sm border border-border bg-background"
              style={{ imageRendering: "pixelated" }}
            />
            {name}属性
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* 红石粉：连接形态 */}
          {cell.t === "dust" && (
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">连接形态</Label>
              <RadioGroup
                value={d.dot ? "dot" : "cross"}
                onValueChange={(v) => upd({ dot: v === "dot" })}
                className="space-y-1.5"
              >
                <div className="flex items-start gap-1.5">
                  <RadioGroupItem value="cross" id="p-dust-cross" className="mt-0.5" />
                  <Label htmlFor="p-dust-cross" className="text-xs font-normal leading-snug">
                    十字形<span className="text-muted-foreground">：仅当四周都无连接时向四方整条延伸；有连接时只画真实连接线</span>
                  </Label>
                </div>
                <div className="flex items-start gap-1.5">
                  <RadioGroupItem value="dot" id="p-dust-dot" className="mt-0.5" />
                  <Label htmlFor="p-dust-dot" className="text-xs font-normal leading-snug">
                    点状<span className="text-muted-foreground">：四周无连接时仅显示圆点</span>
                  </Label>
                </div>
              </RadioGroup>
            </div>
          )}
          {/* 朝向 */}
          {def?.directional && (
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">朝向 · 当前朝{FACING_NAMES[d.f]}</Label>
              <div className="mx-auto grid w-fit grid-cols-3 gap-1">
                <span />
                <DirPick facing={0} current={d.f} onPick={(f) => upd({ f })} />
                <span />
                <DirPick facing={3} current={d.f} onPick={(f) => upd({ f })} />
                <span className="flex h-9 w-9 items-center justify-center text-[10px] text-muted-foreground">
                  {FACING_NAMES[d.f]}
                </span>
                <DirPick facing={1} current={d.f} onPick={(f) => upd({ f })} />
                <span />
                <DirPick facing={2} current={d.f} onPick={(f) => upd({ f })} />
                <span />
              </div>
            </div>
          )}

          {/* 红石火把：附着方式 */}
          {cell.t === "torch" && (
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">附着方式</Label>
              <RadioGroup
                value={d.w ? "wall" : "floor"}
                onValueChange={(v) => upd({ w: v === "wall" })}
                className="flex gap-4"
              >
                <div className="flex items-center gap-1.5">
                  <RadioGroupItem value="floor" id="p-torch-floor" />
                  <Label htmlFor="p-torch-floor" className="text-xs font-normal">立于地面</Label>
                </div>
                <div className="flex items-center gap-1.5">
                  <RadioGroupItem value="wall" id="p-torch-wall" />
                  <Label htmlFor="p-torch-wall" className="text-xs font-normal">附着侧墙</Label>
                </div>
              </RadioGroup>
            </div>
          )}

          {/* 拉杆：开关 */}
          {cell.t === "lever" && (
            <div className="flex items-center justify-between">
              <Label htmlFor="p-lever" className="text-xs text-muted-foreground">
                输出信号 · {d.on ? "开（15 级）" : "关"}
              </Label>
              <Switch id="p-lever" checked={d.on} onCheckedChange={(on) => upd({ on })} />
            </div>
          )}

          {/* 中继器：延迟拖动条 */}
          {cell.t === "repeater" && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs text-muted-foreground">延迟档位</Label>
                <span className="font-mono text-xs">{d.d} 档 · {d.d / 10}s</span>
              </div>
              <Slider
                min={1} max={4} step={1}
                value={[d.d]}
                onValueChange={([v]) => upd({ d: v as 1 | 2 | 3 | 4 })}
              />
              <div className="flex justify-between text-[10px] text-muted-foreground">
                <span>1</span><span>2</span><span>3</span><span>4</span>
              </div>
            </div>
          )}

          {/* 比较器：模式单选 */}
          {cell.t === "comparator" && (
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">工作模式</Label>
              <RadioGroup
                value={d.m}
                onValueChange={(v) => upd({ m: v as "compare" | "subtract" })}
                className="space-y-1.5"
              >
                <div className="flex items-start gap-1.5">
                  <RadioGroupItem value="compare" id="p-cmp" className="mt-0.5" />
                  <Label htmlFor="p-cmp" className="text-xs font-normal leading-snug">
                    比较模式<span className="text-muted-foreground">：后侧 ≥ 侧面时原样输出，否则输出 0</span>
                  </Label>
                </div>
                <div className="flex items-start gap-1.5">
                  <RadioGroupItem value="subtract" id="p-sub" className="mt-0.5" />
                  <Label htmlFor="p-sub" className="text-xs font-normal leading-snug">
                    减法模式<span className="text-muted-foreground">：输出 后侧 − 侧面（最小 0）</span>
                  </Label>
                </div>
              </RadioGroup>
            </div>
          )}

          {/* 音符盒：音调拖动条 + 试听 */}
          {cell.t === "note_block" && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs text-muted-foreground">音调</Label>
                <span className="font-mono text-xs">{noteName(d.pitch)} · {d.pitch}/24</span>
              </div>
              <div className="flex items-center gap-2">
                <Slider
                  className="flex-1"
                  min={0} max={24} step={1}
                  value={[d.pitch]}
                  onValueChange={([v]) => upd({ pitch: v })}
                />
                <Button
                  size="sm" variant="outline"
                  className="h-8 w-8 shrink-0 p-0"
                  aria-label="试听音调"
                  onClick={() => playNote(d.pitch)}
                >
                  <Play className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}

          {/* 容器：比较器输出拖动条 */}
          {cell.t === "container" && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs text-muted-foreground">容量 · 比较器输出</Label>
                <span className="font-mono text-xs">{d.n} / 15</span>
              </div>
              <Slider
                min={0} max={15} step={1}
                value={[d.n]}
                onValueChange={([v]) => upd({ n: v })}
              />
              <p className="text-[10px] text-muted-foreground">比较器对准容器时输出该强度</p>
            </div>
          )}

          {/* 运行时状态（只读，不可在此修改） */}
          <RuntimeState cell={cell} />
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>取消</Button>
          <Button
            size="sm"
            disabled={readOnly || !dirty}
            onClick={() => {
              onApply({ f: d.f, on: d.on, d: d.d, m: d.m, w: d.w, n: d.n, pitch: d.pitch, dot: d.dot });
              onClose();
            }}
          >
            应用
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DirPick({ facing, current, onPick }: { facing: Facing; current: Facing; onPick: (f: Facing) => void }) {
  const { icon: Icon, label } = DIR_ARROWS[facing];
  const active = facing === current;
  return (
    <button
      onClick={() => onPick(facing)}
      aria-label={`朝向${label}`}
      className={`flex h-9 w-9 items-center justify-center rounded-sm border transition-colors duration-150 ${
        active
          ? "border-primary bg-primary/15 text-primary"
          : "border-border bg-card text-muted-foreground hover:border-accent hover:text-foreground"
      }`}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

/** 运行时状态（只读）：由模拟驱动、不能直接在元件上修改的属性 */
function RuntimeState({ cell }: { cell: CellProps }) {
  const rows: Array<[string, string]> = [];
  switch (cell.t) {
    case "dust":
      rows.push(["信号强度", `${cell.power} / 15`]);
      break;
    case "block":
    case "target":
      rows.push(["弱充能", `${cell.power} / 15`]);
      rows.push(["强充能", `${cell.strong} / 15`]);
      break;
    case "torch":
      rows.push(["点亮状态", cell.lit ? "点亮" : "熄灭"]);
      break;
    case "lamp":
    case "copper_bulb":
      rows.push(["点亮状态", cell.lit ? "点亮" : "熄灭"]);
      break;
    case "repeater":
    case "comparator":
      rows.push(["当前输出", `${cell.output} / 15`]);
      break;
    case "observer":
      rows.push(["当前输出", cell.output > 0 ? `${cell.output} / 15` : "0（无脉冲）"]);
      break;
    case "piston":
    case "sticky_piston":
      rows.push(["活塞臂", cell.extended ? "已伸出" : "已缩回"]);
      break;
    case "note_block":
      rows.push(["触发状态", cell.lit ? "刚被触发" : "待触发"]);
      break;
    default:
      return null; // 拉杆/按钮/玻璃/容器等没有额外运行时状态
  }
  return (
    <div className="space-y-1 rounded-sm border border-border bg-background/60 px-2.5 py-2">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">运行时状态 · 只读</div>
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-center justify-between text-xs">
          <span className="text-muted-foreground">{k}</span>
          <span className="font-mono">{v}</span>
        </div>
      ))}
    </div>
  );
}

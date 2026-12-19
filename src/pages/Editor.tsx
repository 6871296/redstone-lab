import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams, Link } from "react-router";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/hooks/useAuth";
import { World, keyOf, parseKey, MAX_LAYER, type SimCell, type SimEvent } from "@/game/engine";
import { findExample } from "@/game/examples";
import { CELL, drawCell, drawWorld, drawWorld3D, pick3DLayer, worldBounds, SHIFT3D_X, TILT3D_C, TILT3D_S, type Camera } from "@/game/renderer";
import { BLOCK_DEFS, CATEGORIES, FACING_NAMES, TOOLS, type ToolId } from "@/game/palette";
import { blockIconUrl } from "@/game/icons";
import { playNote } from "@/game/audio";
import type { BlockType, CircuitData, Facing } from "@contracts/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Slider } from "@/components/ui/slider";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  ArrowLeft, BoxSelect, Bug, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Copy, Eraser, Globe, Layers, Layers3, Loader2,
  Mouse, Package, Pause, Pipette, Play, Redo2, Save, SkipForward, Square, Undo2, Move, Download, XIcon,
} from "lucide-react";
import { CellPropsDialog, type CellProps, type PropsPatch } from "@/components/CellPropsDialog";
import { toast } from "sonner";

const TOOL_ICONS: Record<ToolId, typeof Mouse> = {
  select: BoxSelect,
  interact: Mouse,
  erase: Eraser,
  picker: Pipette,
  pan: Move,
};

interface HistorySub {
  key: string;
  prev: string | null; // JSON of PlacedCell
  next: string | null;
}

type HistoryEntry =
  | (HistorySub & { kind: "place" | "erase" })
  | { kind: "batch"; entries: HistorySub[] };

/** 序列化单个运行时单元格为 PlacedCell JSON（与 World.toJSON 规则一致） */
function cellRaw(c: SimCell): string {
  const p: Record<string, unknown> = { t: c.t, f: c.f };
  if (c.t === "lever") p.on = c.on;
  if (c.t === "repeater") p.d = c.d;
  if (c.t === "comparator") p.m = c.m;
  if (c.t === "torch" && c.wall) p.w = true;
  if (c.t === "note_block" && c.pitch > 0) p.pitch = c.pitch;
  if (c.t === "container" && c.n > 0) p.n = c.n;
  if (c.t === "dust" && c.dot) p.dot = true;
  return JSON.stringify(p);
}

export default function Editor() {
  const { id } = useParams<{ id: string }>();
  const circuitId = id ? Number(id) : null;
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, isAuthenticated } = useAuth();

  // ---------- 世界与模拟 ----------
  const worldRef = useRef<World>(new World());
  const flashesRef = useRef<Map<string, number>>(new Map());
  const cameraRef = useRef<Camera>({ x: 200, y: 120, zoom: 1 });
  const cam3dRef = useRef<Camera>({ x: 0, y: 0, zoom: 1 }); // 3D 分层预览的独立相机
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  /** null = 放置模式（当前 brush 即为“放置工具”）；否则为选中工具 */
  const [tool, setTool] = useState<ToolId | null>(null);
  const [brush, setBrush] = useState<BlockType>("dust");
  const [facing, setFacing] = useState<Facing>(2);
  const [torchWall, setTorchWall] = useState(false);
  const [layer, setLayer] = useState(0);
  const [layerPage, setLayerPage] = useState(0); // 图层页码选择器的当前页（每页 10 层）
  const [layerInput, setLayerInput] = useState("0"); // 手动输入层号的草稿
  useEffect(() => {
    // 切层（按钮/快捷键/页码）后：同步输入框，并确保所在页可见（每页 8 层）
    setLayerInput(String(layer));
    setLayerPage((p) => {
      const want = Math.floor(layer / 8);
      return p === want ? p : want;
    });
  }, [layer]);
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(10);
  // 这两个 state 作为重渲染触发器：setter 推进模拟/编辑时调用
  // tickDisplay 同时用于调试顶栏的 TICK 显示（非记录模式）
  const [tickDisplay, setTickDisplay] = useState(0);
  const [cellCount, setCellCount] = useState(0);
  void cellCount;
  const [hoverInfo, setHoverInfo] = useState<string>("");
  const [dirty, setDirty] = useState(false);

  // ---------- 3D 分层预览（类似 PPT「重新排序对象」的层叠视图，只看不改） ----------
  const [preview3D, setPreview3D] = useState(false);
  const [gap3d, setGap3d] = useState(0.55); // 层间距（格单位）
  const downPos3dRef = useRef<{ x: number; y: number } | null>(null); // 按下点，用于区分拖动与点击
  const [hover3dLayer, setHover3dLayer] = useState<number | null>(null); // 悬停的图层卡片（更高层飞出、本层及以下关掉透明）
  const flyAnimRef = useRef<Map<number, number>>(new Map()); // 各层飞出动画的当前像素偏移（drawWorld3D 逐帧推进）

  // ---------- 调试模式：停止模拟、收起侧栏、顶部控件、可选 tick 记录与回放 ----------
  const [debugMode, setDebugMode] = useState(false);
  const [debugEntryOpen, setDebugEntryOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [viewTick, setViewTick] = useState(0); // 回放滑块当前查看的 tick
  const simWorldRef = useRef<World | null>(null); // 暂停时的真实模拟世界（恢复用）
  const snapsRef = useRef<Array<{ tick: number; cells: Array<[string, SimCell]> }>>([]);
  const MAX_SNAPS = 600; // 记录上限（内存保护）
  const [simToStatic, setSimToStatic] = useState(false); // 入口选项：模拟到第一个静态帧后暂停
  const [frameStatic, setFrameStatic] = useState(true); // 当前帧相对上一帧是否静态（tick 0 一律静态）
  const prevSigRef = useRef<string>(""); // 上一 tick 的运行时状态签名

  // 电路元信息
  const [name, setName] = useState("未命名电路");
  const [desc, setDesc] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const [ownerId, setOwnerId] = useState<number | null>(null);
  const isOwner = ownerId === null || (user != null && ownerId === user.id);
  const readOnly = !isOwner;

  const [saveOpen, setSaveOpen] = useState(false);
  const [cloneOpen, setCloneOpen] = useState(false);

  // 历史（撤销/重做）
  const undoRef = useRef<HistoryEntry[]>([]);
  const redoRef = useRef<HistoryEntry[]>([]);
  const [undoCount, setUndoCount] = useState(0); // 历史长度镜像，用于按钮禁用态
  const [redoCount, setRedoCount] = useState(0);
  const [, forceRender] = useState(0);

  // ---------- 数据加载 ----------
  const circuitQuery = trpc.circuits.get.useQuery(
    { id: circuitId! },
    { enabled: circuitId != null, retry: false },
  );
  const viewMutation = trpc.circuits.view.useMutation();
  const createMutation = trpc.circuits.create.useMutation();
  const updateMutation = trpc.circuits.update.useMutation();

  /** 将相机对准当前世界的元件包围盒 */
  const fitCamera = useCallback(() => {
    const w = worldRef.current;
    const wrap = wrapRef.current;
    if (!wrap || w.cells.size === 0) return;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const k of w.cells.keys()) {
      const [x, , z] = parseKey(k);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
    const cols = maxX - minX + 1;
    const rows = maxZ - minZ + 1;
    const zoom = Math.max(0.5, Math.min(1.5, (wrap.clientWidth * 0.75) / (cols * CELL), (wrap.clientHeight * 0.7) / (rows * CELL)));
    const s = CELL * zoom;
    cameraRef.current = {
      zoom,
      x: wrap.clientWidth / 2 - ((minX + maxX + 1) / 2) * s,
      y: wrap.clientHeight / 2 - ((minZ + maxZ + 1) / 2) * s,
    };
  }, []);

  /** 3D 分层预览：按电路包围盒（含侧转投影与层叠错位）居中取景 */
  const fit3DCamera = useCallback(() => {
    const b = worldBounds(worldRef.current);
    const wrap = wrapRef.current;
    if (!b || !wrap) return;
    const pad = 1;
    const cols = b.maxX - b.minX + 1 + pad * 2;
    const rows = b.maxZ - b.minZ + 1 + pad * 2;
    const layers = b.maxY - b.minY;
    // 侧转投影：x 轴压扁为 TILT3D_C、竖直方向额外占 TILT3D_S * cols，逐层向右上错位
    const zoom = Math.max(0.3, Math.min(2,
      (wrap.clientWidth * 0.85) / ((TILT3D_C * cols + layers * SHIFT3D_X) * CELL),
      (wrap.clientHeight * 0.8) / ((rows + TILT3D_S * cols + layers * gap3d) * CELL)));
    const s = CELL * zoom;
    const midUx = (b.minX - pad + b.maxX + 1 + pad) / 2;
    const midVz = (b.minZ - pad + b.maxZ + 1 + pad) / 2;
    const midY = (b.minY + b.maxY) / 2;
    cam3dRef.current = {
      zoom,
      x: wrap.clientWidth / 2 - midY * SHIFT3D_X * s - TILT3D_C * midUx * s,
      y: wrap.clientHeight / 2 + midY * gap3d * s + TILT3D_S * midUx * s - midVz * s,
    };
  }, [gap3d]);

  /** 将一份序列化电路数据载入画布，并自动取景、切到元件最多的图层 */
  const loadIntoCanvas = useCallback(
    (data: string) => {
      try {
        worldRef.current = World.fromJSON(JSON.parse(data) as CircuitData);
      } catch {
        worldRef.current = new World();
        toast.error("电路数据损坏，已加载为空画布");
      }
      fitCamera();
      // 自动切到元件最多的图层，打开即看到电路主体
      const perLayer = new Map<number, number>();
      for (const k of worldRef.current.cells.keys()) {
        const y = parseKey(k)[1];
        perLayer.set(y, (perLayer.get(y) ?? 0) + 1);
      }
      let bestLayer = 0;
      let bestCount = -1;
      for (const [y, n] of perLayer) {
        if (n > bestCount) {
          bestCount = n;
          bestLayer = y;
        }
      }
      setLayer(bestLayer);
      setCellCount(worldRef.current.cells.size);
      undoRef.current = [];
      redoRef.current = [];
      setUndoCount(0);
      setRedoCount(0);
    },
    [fitCamera],
  );

  useEffect(() => {
    const c = circuitQuery.data;
    if (!c) return;
    loadIntoCanvas(c.data);
    setName(c.name);
    setDesc(c.description ?? "");
    setIsPublic(c.isPublic === "1");
    setOwnerId(c.userId);
    if (!c.isOwner) viewMutation.mutate({ id: c.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [circuitQuery.data?.id]);

  // 内置示例电路：/editor?example=<key> 直接载入，可随意修改、另存为新电路
  useEffect(() => {
    if (circuitId != null) return;
    const ex = findExample(searchParams.get("example"));
    if (!ex) return;
    loadIntoCanvas(ex.data);
    setName(ex.name);
    setDesc(ex.description);
    setIsPublic(false);
    setOwnerId(null);
    setDirty(true);
    toast.success(`已载入示例「${ex.name}」，可随意修改`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // ---------- 绘制 ----------
  const hoverRef = useRef<{ x: number; z: number } | null>(null);
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const dpr = window.devicePixelRatio || 1;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // 3D 分层预览：整幅交给层叠视图，不画框选/幽灵等 2D 叠加层
    if (preview3D) {
      drawWorld3D(ctx, worldRef.current, {
        camera: cam3dRef.current,
        width: w,
        height: h,
        gap: gap3d,
        hoverLayer: hover3dLayer,
        flyAnim: flyAnimRef.current,
      });
      return;
    }
    drawWorld(ctx, worldRef.current, {
      layer,
      camera: cameraRef.current,
      width: w,
      height: h,
      hover: hoverRef.current,
      hoverValid:
        tool === null && hoverRef.current
          ? worldRef.current.canPlace(hoverRef.current.x, layer, hoverRef.current.z, {
              t: brush,
              f: BLOCK_DEFS[brush].directional ? facing : 0,
              ...(brush === "torch" && torchWall ? { w: true as const } : {}),
            })
          : undefined,
      flashes: flashesRef.current,
    });

    // 框选叠加层：虚线矩形 + 移动时的幽灵预览
    const sel = selRef.current;
    if (sel) {
      const cam = cameraRef.current;
      const s = CELL * cam.zoom;
      const drag = selDragRef.current;
      const offX = drag?.mode === "move" ? drag.dx : 0;
      const offZ = drag?.mode === "move" ? drag.dz : 0;
      if (drag?.mode === "move" && (offX !== 0 || offZ !== 0)) {
        ctx.save();
        ctx.globalAlpha = 0.5;
        for (const o of drag.origins) {
          const c = worldRef.current.cells.get(keyOf(o.x, layer, o.z));
          if (!c) continue;
          ctx.save();
          ctx.translate(cam.x + (o.x + offX) * s, cam.y + (o.z + offZ) * s);
          drawCell(ctx, worldRef.current, c, o.x + offX, layer, o.z + offZ, s, worldRef.current.tick);
          ctx.restore();
        }
        ctx.restore();
      }
      const px = cam.x + (sel.x0 + offX) * s;
      const pz = cam.y + (sel.z0 + offZ) * s;
      const sw = (sel.x1 - sel.x0 + 1) * s;
      const sh = (sel.z1 - sel.z0 + 1) * s;
      ctx.fillStyle = "rgba(255,24,65,0.08)";
      ctx.fillRect(px, pz, sw, sh);
      ctx.strokeStyle = "rgba(255,24,65,0.9)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(px + 0.5, pz + 0.5, sw - 1, sh - 1);
      ctx.setLineDash([]);
    }

    // 鼠标工具拖动单个元件的幽灵 + 来源格高亮
    const cd = cellDragRef.current;
    const dg = dragGhostRef.current;
    if (cd && dg) {
      const cam = cameraRef.current;
      const s = CELL * cam.zoom;
      // 来源格标记
      const sx = cam.x + cd.x * s;
      const sz = cam.y + cd.z * s;
      ctx.strokeStyle = "rgba(255,24,65,0.6)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(sx + 0.5, sz + 0.5, s - 1, s - 1);
      ctx.setLineDash([]);
      // 目标格幽灵
      const g = { power: 0, strong: 0, lit: false, on: false, output: 0, d: 1, m: "compare", wall: false, pulseUntil: 0, pressedUntil: 0, pitch: 0, dot: false, observed: "", pending: null, ...JSON.parse(cd.raw) } as SimCell;
      ctx.save();
      ctx.globalAlpha = 0.6;
      ctx.translate(cam.x + dg.x * s, cam.y + dg.z * s);
      drawCell(ctx, worldRef.current, g, dg.x, layer, dg.z, s, worldRef.current.tick);
      ctx.restore();
    }

    // 粘贴幽灵：跟随光标的半透明预览 + 虚线包围框
    const gAnchor = ghostAnchorRef.current;
    const gItems = clipboardRef.current;
    if (gAnchor && gItems && gItems.length > 0) {
      const cam = cameraRef.current;
      const s = CELL * cam.zoom;
      ctx.save();
      ctx.globalAlpha = 0.55;
      let minDx = Infinity, minDz = Infinity, maxDx = -Infinity, maxDz = -Infinity;
      for (const it of gItems) {
        minDx = Math.min(minDx, it.dx);
        minDz = Math.min(minDz, it.dz);
        maxDx = Math.max(maxDx, it.dx);
        maxDz = Math.max(maxDz, it.dz);
        // 补齐运行时字段，避免渲染未定义状态（如红石粉功率数字）
        const g = { power: 0, strong: 0, lit: false, on: false, output: 0, d: 1, m: "compare", wall: false, pulseUntil: 0, pressedUntil: 0, pitch: 0, dot: false, observed: "", pending: null, ...JSON.parse(it.raw) } as SimCell;
        ctx.save();
        ctx.translate(cam.x + (gAnchor.x + it.dx) * s, cam.y + (gAnchor.z + it.dz) * s);
        drawCell(ctx, worldRef.current, g, gAnchor.x + it.dx, layer, gAnchor.z + it.dz, s, worldRef.current.tick);
        ctx.restore();
      }
      ctx.restore();
      const px = cam.x + (gAnchor.x + minDx) * s;
      const pz = cam.y + (gAnchor.z + minDz) * s;
      const sw = (maxDx - minDx + 1) * s;
      const sh = (maxDz - minDz + 1) * s;
      ctx.strokeStyle = "rgba(34,211,238,0.9)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(px + 0.5, pz + 0.5, sw - 1, sh - 1);
      ctx.setLineDash([]);
    }
  }, [layer, preview3D, gap3d, hover3dLayer]);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      draw();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [draw]);

  // ---------- 模拟循环 ----------
  const handleEvents = useCallback((events: SimEvent[]) => {
    for (const e of events) {
      if (e.type === "note") {
        playNote(e.pitch);
        flashesRef.current.set(keyOf(e.x, e.y, e.z), performance.now() + 500);
      }
    }
  }, []);

  useEffect(() => {
    if (!running) return;
    const iv = setInterval(() => {
      // 记录模式：步进前先拍快照（上限内）
      if (recording && snapsRef.current.length < MAX_SNAPS) {
        snapsRef.current.push(worldRef.current.snapshot());
      }
      handleEvents(worldRef.current.step());
      // 帧静态/动态判定：与上一 tick 的运行时签名比较（prevSigRef 恒为当前 tick 的签名）
      const sig = worldRef.current.stateSignature();
      setFrameStatic(sig === prevSigRef.current);
      prevSigRef.current = sig;
      setTickDisplay(worldRef.current.tick);
      if (recording) setViewTick(worldRef.current.tick);
    }, 1000 / speed);
    return () => clearInterval(iv);
  }, [running, speed, handleEvents, recording]);

  /** 从快照重建指定 tick 的运行时签名（用于回放时的帧静态判定；t<=0 返回空串表示"无上一帧"） */
  const sigAtTick = useCallback((t: number): string => {
    if (t <= 0) return "";
    const snaps = snapsRef.current;
    let idx = -1;
    for (let i = 0; i < snaps.length; i++) {
      if (snaps[i].tick <= t) idx = i;
      else break;
    }
    const w = new World();
    if (idx >= 0) {
      w.restoreSnapshot(snaps[idx]);
      for (let k = snaps[idx].tick; k < t; k++) w.step();
    }
    return w.stateSignature();
  }, []);

  /** 若在回放历史，先恢复暂存的真实世界（继续运行/单步前调用） */
  const resumeRealWorld = useCallback(() => {
    if (simWorldRef.current) {
      worldRef.current = simWorldRef.current;
      simWorldRef.current = null;
      const sig = worldRef.current.stateSignature();
      const t = worldRef.current.tick;
      setFrameStatic(t === 0 ? true : sig === sigAtTick(t - 1));
      prevSigRef.current = sig;
      setTickDisplay(t);
      if (recording) setViewTick(t);
      forceRender((n) => n + 1);
    }
  }, [recording, sigAtTick]);

  const stepOnce = useCallback(() => {
    if (simWorldRef.current) {
      worldRef.current = simWorldRef.current;
      simWorldRef.current = null;
      // 从回放位置回到最新：签名基线同步到真实世界的当前 tick
      prevSigRef.current = worldRef.current.stateSignature();
    }
    if (recording && snapsRef.current.length < MAX_SNAPS) {
      snapsRef.current.push(worldRef.current.snapshot());
    }
    handleEvents(worldRef.current.step());
    const sig = worldRef.current.stateSignature();
    setFrameStatic(sig === prevSigRef.current);
    prevSigRef.current = sig;
    setTickDisplay(worldRef.current.tick);
    if (recording) setViewTick(worldRef.current.tick);
  }, [handleEvents, recording]);

  const resetSim = useCallback(() => {
    setRunning(false);
    worldRef.current.clearRuntime();
    setTickDisplay(0);
    flashesRef.current.clear();
    snapsRef.current = [];
    simWorldRef.current = null;
    // tick 0 一律视为静态帧，签名基线重置为初始状态
    prevSigRef.current = worldRef.current.stateSignature();
    setFrameStatic(true);
    if (recording) setViewTick(0);
    forceRender((n) => n + 1);
  }, [recording]);

  // ---------- 调试模式进出 ----------
  const enterDebug = useCallback(
    (record: boolean) => {
      setRecording(record);
      snapsRef.current = [];
      simWorldRef.current = null;
      // 进入调试 = 从干净的初始状态开始：重置运行时（元件布局保留），tick 归零
      worldRef.current.clearRuntime();
      setTickDisplay(0);
      flashesRef.current.clear();
      setViewTick(0);
      setDebugMode(true);
      setRunning(false);
      setDebugEntryOpen(false);
      // tick 0 一律视为静态帧
      const w = worldRef.current;
      let prevSig = w.stateSignature();
      setFrameStatic(true);
      if (simToStatic) {
        // 模拟到静态：连续步进（不触发音效/事件），直到某帧与上一帧签名一致，上限 600 tick。
        // 忽略 tick 1 的静态帧：tick 0 刚被清零、tick 1 尚未施加信号，
        // 两者签名必然相同，若不忽略会永远停在 tick 1。
        let settled = false;
        for (let i = 0; i < MAX_SNAPS; i++) {
          if (record && snapsRef.current.length < MAX_SNAPS) {
            snapsRef.current.push(w.snapshot());
          }
          w.step();
          const sig = w.stateSignature();
          if (w.tick > 1 && sig === prevSig) {
            settled = true;
            break;
          }
          prevSig = sig;
        }
        prevSigRef.current = w.stateSignature();
        setFrameStatic(settled);
        setTickDisplay(w.tick);
        if (record) setViewTick(w.tick);
        if (settled) {
          toast.success(`已模拟到 tick ${w.tick} 暂停：出现第一个静态帧`);
        } else {
          toast.info(`已模拟 ${MAX_SNAPS} tick 仍未出现静态帧（可能是振荡电路），已暂停`);
        }
      } else {
        prevSigRef.current = prevSig;
      }
    },
    [simToStatic]
  );

  const exitDebug = useCallback(() => {
    setDebugMode(false);
    setRecording(false);
    snapsRef.current = [];
    simWorldRef.current = null;
    prevSigRef.current = worldRef.current.stateSignature();
    setTickDisplay(worldRef.current.tick);
    forceRender((n) => n + 1);
  }, []);

  /** 回放：跳到指定 tick（仅在暂停时可用） */
  const scrubTo = useCallback(
    (target: number) => {
      const snaps = snapsRef.current;
      if (snaps.length === 0) return;
      const cur = worldRef.current.tick;
      setViewTick(target);
      if (target >= cur) {
        // 回到最新：若有暂存的真实世界则恢复
        if (simWorldRef.current) {
          worldRef.current = simWorldRef.current;
          simWorldRef.current = null;
        }
        const sig = worldRef.current.stateSignature();
        const t = worldRef.current.tick;
        setFrameStatic(t === 0 ? true : sig === sigAtTick(t - 1));
        prevSigRef.current = sig;
        return;
      }
      // 暂存真实世界（第一次往回拖时）
      if (!simWorldRef.current) simWorldRef.current = worldRef.current;
      // 找 ≤ target 的最近快照，然后快进
      let idx = -1;
      for (let i = 0; i < snaps.length; i++) {
        if (snaps[i].tick <= target) idx = i;
        else break;
      }
      const w = new World();
      if (idx >= 0) {
        w.restoreSnapshot(snaps[idx]);
        const from = snaps[idx].tick;
        for (let t = from; t < target; t++) w.step();
      }
      worldRef.current = w;
      const sig = w.stateSignature();
      setFrameStatic(target === 0 ? true : sig === sigAtTick(target - 1));
      prevSigRef.current = sig;
      setTickDisplay(target);
      forceRender((n) => n + 1);
    },
    [sigAtTick]
  );

  // ---------- 编辑操作 ----------
  const pushHistory = useCallback((e: HistoryEntry) => {
    undoRef.current.push(e);
    if (undoRef.current.length > 200) undoRef.current.shift();
    redoRef.current = [];
    setUndoCount(undoRef.current.length);
    setRedoCount(0);
    snapsRef.current = [];
    simWorldRef.current = null;
    forceRender((n) => n + 1);
  }, []);

  const placeAt = useCallback(
    (x: number, z: number) => {
      if (readOnly || debugMode) return;
      const w = worldRef.current;
      const k = keyOf(x, layer, z);
      const existing = w.cells.get(k);
      const prev = existing ? JSON.stringify({ t: existing.t, f: existing.f, on: existing.on, d: existing.d, m: existing.m }) : null;
      const def = BLOCK_DEFS[brush];
      const cell: Parameters<World["place"]>[3] = { t: brush, f: def.directional ? facing : ((0) as Facing) };
      if (brush === "torch" && torchWall) cell.w = true;
      const next = JSON.stringify(cell);
      if (prev === next) return;
      // 支撑校验：不完整方块下方需完整方块；侧插火把的附着方向也需完整方块
      if (!w.canPlace(x, layer, z, cell)) {
        toast.error(
          brush === "torch" && torchWall
            ? "侧插火把的附着方向必须是完整方块（实体方块/玻璃/灯/活塞/音符盒）"
            : "该元件下方需要是完整方块（实体方块/玻璃/灯/活塞/音符盒）",
          { className: "toast-support-error" },
        );
        return;
      }
      w.place(x, layer, z, cell);
      pushHistory({ kind: "place", key: k, prev, next });
      setCellCount(w.cells.size);
      setDirty(true);
    },
    [brush, facing, torchWall, layer, pushHistory, readOnly, debugMode],
  );

  const eraseAt = useCallback(
    (x: number, z: number) => {
      if (readOnly || debugMode) return;
      const w = worldRef.current;
      const k = keyOf(x, layer, z);
      const existing = w.cells.get(k);
      if (!existing) return;
      const prev = JSON.stringify({ t: existing.t, f: existing.f, on: existing.on, d: existing.d, m: existing.m });
      w.remove(x, layer, z);
      pushHistory({ kind: "erase", key: k, prev, next: null });
      setCellCount(w.cells.size);
      setDirty(true);
    },
    [layer, pushHistory, readOnly, debugMode],
  );

  const interactAt = useCallback(
    (x: number, z: number) => {
      if (debugMode) return; // 调试模式禁止改变元件状态
      const events = worldRef.current.interact(x, layer, z);
      handleEvents(events);
      setDirty(true);
    },
    [layer, handleEvents, debugMode],
  );

  // ---------- 元件属性弹窗（鼠标工具右键打开） ----------
  const [propsTarget, setPropsTarget] = useState<{ x: number; z: number } | null>(null);
  const propsCell: CellProps | null = (() => {
    if (!propsTarget) return null;
    const c = worldRef.current.cells.get(keyOf(propsTarget.x, layer, propsTarget.z));
    if (!c) return null;
    return {
      t: c.t, f: c.f, on: c.on, d: c.d, m: c.m, w: c.wall, n: c.n, pitch: c.pitch, dot: c.dot,
      power: c.power, strong: c.strong, lit: c.lit, output: c.output, extended: c.extended,
    };
  })();

  const applyProps = useCallback(
    (patch: PropsPatch) => {
      if (!propsTarget || readOnly || debugMode) return;
      const w = worldRef.current;
      const k = keyOf(propsTarget.x, layer, propsTarget.z);
      const c = w.cells.get(k);
      if (!c) return;
      const prev = cellRaw(c);
      if (patch.f !== undefined && BLOCK_DEFS[c.t].directional) c.f = patch.f;
      if (patch.on !== undefined) c.on = patch.on;
      if (patch.d !== undefined) c.d = patch.d;
      if (patch.m !== undefined) c.m = patch.m;
      if (patch.w !== undefined) c.wall = patch.w;
      if (patch.n !== undefined) c.n = patch.n;
      if (patch.pitch !== undefined) c.pitch = patch.pitch;
      if (patch.dot !== undefined) c.dot = patch.dot;
      const next = cellRaw(c);
      if (prev !== next) {
        pushHistory({ kind: "place", key: k, prev, next });
        setDirty(true);
      }
      forceRender((n) => n + 1);
    },
    [propsTarget, layer, readOnly, pushHistory, debugMode],
  );

  // ---------- 框选 ----------
  const selRef = useRef<{ x0: number; z0: number; x1: number; z1: number } | null>(null);
  const selDragRef = useRef<{
    mode: "new" | "move";
    anchorX: number;
    anchorZ: number;
    origins: Array<{ x: number; z: number; raw: string }>;
    dx: number;
    dz: number;
  } | null>(null);
  const [selCount, setSelCount] = useState(0);

  const clearSelection = useCallback(() => {
    selRef.current = null;
    setSelCount(0);
  }, []);

  const countCellsInSel = useCallback(() => {
    const sel = selRef.current;
    if (!sel) return 0;
    let n = 0;
    for (let x = sel.x0; x <= sel.x1; x++)
      for (let z = sel.z0; z <= sel.z1; z++)
        if (worldRef.current.cells.has(keyOf(x, layer, z))) n++;
    return n;
  }, [layer]);

  /** 提交选区移动：源格移除 + 目标格放置，合并为一条批量历史 */
  const commitSelectionMove = useCallback(
    (d: { origins: Array<{ x: number; z: number; raw: string }>; dx: number; dz: number }) => {
      const w = worldRef.current;
      const affected = new Map<string, HistorySub>();
      for (const o of d.origins) {
        const k = keyOf(o.x, layer, o.z);
        affected.set(k, { key: k, prev: o.raw, next: null });
      }
      for (const o of d.origins) {
        const dk = keyOf(o.x + d.dx, layer, o.z + d.dz);
        const existing = affected.get(dk);
        if (existing) existing.next = o.raw;
        else {
          const ex = w.cells.get(dk);
          affected.set(dk, { key: dk, prev: ex ? cellRaw(ex) : null, next: o.raw });
        }
      }
      for (const sub of affected.values()) {
        const [x, , z] = parseKey(sub.key);
        if (sub.next == null) w.remove(x, layer, z);
        else w.place(x, layer, z, JSON.parse(sub.next));
      }
      pushHistory({ kind: "batch", entries: [...affected.values()] });
      const sel = selRef.current;
      if (sel) selRef.current = { x0: sel.x0 + d.dx, z0: sel.z0 + d.dz, x1: sel.x1 + d.dx, z1: sel.z1 + d.dz };
      setCellCount(w.cells.size);
      setDirty(true);
    },
    [layer, pushHistory],
  );

  const deleteSelection = useCallback(() => {
    if (readOnly || debugMode) return;
    const sel = selRef.current;
    if (!sel) return;
    const w = worldRef.current;
    const subs: HistorySub[] = [];
    for (let x = sel.x0; x <= sel.x1; x++) {
      for (let z = sel.z0; z <= sel.z1; z++) {
        const k = keyOf(x, layer, z);
        const c = w.cells.get(k);
        if (c) {
          subs.push({ key: k, prev: cellRaw(c), next: null });
          w.remove(x, layer, z);
        }
      }
    }
    if (subs.length > 0) {
      pushHistory({ kind: "batch", entries: subs });
      setCellCount(w.cells.size);
      setDirty(true);
    }
    clearSelection();
  }, [layer, readOnly, debugMode, pushHistory, clearSelection]);

  // ---------- 剪贴板（复制/剪切/粘贴） ----------
  const clipboardRef = useRef<Array<{ dx: number; dz: number; raw: string }> | null>(null);
  const clipAnchorRef = useRef<{ x: number; z: number } | null>(null);
  const ghostAnchorRef = useRef<{ x: number; z: number } | null>(null);
  /** 结构导入预览：记录 dy 偏移，粘贴时写入对应层 */
  const [ghostOn, setGhostOn] = useState(false);
  const ghostDyRef = useRef(0);
  const [ghostInfo, setGhostInfo] = useState<string | null>(null);
  const [structOpen, setStructOpen] = useState(false);
  const structQuery = trpc.circuits.listPublic.useQuery({ limit: 24 }, { enabled: structOpen });

  const copySelection = useCallback(
    async (cut: boolean) => {
      const sel = selRef.current;
      if (!sel) return;
      const w = worldRef.current;
      const items: Array<{ dx: number; dz: number; raw: string }> = [];
      for (let x = sel.x0; x <= sel.x1; x++) {
        for (let z = sel.z0; z <= sel.z1; z++) {
          const c = w.cells.get(keyOf(x, layer, z));
          if (c) items.push({ dx: x - sel.x0, dz: z - sel.z0, raw: cellRaw(c) });
        }
      }
      if (items.length === 0) return;
      clipboardRef.current = items;
      clipAnchorRef.current = { x: sel.x0, z: sel.z0 };
      try {
        await navigator.clipboard.writeText(
          `redstone-clipboard:v1:${JSON.stringify({ y: layer, cells: items })}`,
        );
      } catch {
        // 系统剪贴板不可用时仍保留应用内剪贴板
      }
      if (cut && !readOnly) {
        deleteSelection();
        toast.success(`已剪切 ${items.length} 个元件`);
      } else {
        toast.success(`已复制 ${items.length} 个元件`);
      }
    },
    [layer, readOnly, deleteSelection],
  );

  const cancelGhost = useCallback(() => {
    ghostAnchorRef.current = null;
    ghostDyRef.current = 0;
    setGhostOn(false);
    setGhostInfo(null);
  }, []);

  /** 进入/退出 3D 分层预览（V 键或顶栏按钮）；进入时清掉选区与粘贴预览并自动取景 */
  const toggle3D = useCallback(() => {
    if (!preview3D) {
      if (worldRef.current.cells.size === 0) {
        toast.info("画布是空的，先放置一些元件再预览");
        return;
      }
      cancelGhost();
      clearSelection();
      flyAnimRef.current.clear();
      setHover3dLayer(null);
      fit3DCamera();
      setPreview3D(true);
    } else {
      flyAnimRef.current.clear();
      setHover3dLayer(null);
      setPreview3D(false);
    }
  }, [preview3D, fit3DCamera, cancelGhost, clearSelection]);

  /** 从应用内剪贴板或系统剪贴板读取并进入放置预览 */
  const startPaste = useCallback(async () => {
    if (readOnly || debugMode) return;
    let items = clipboardRef.current;
    let clipLayer = layer;
    try {
      const text = await navigator.clipboard.readText();
      if (text.startsWith("redstone-clipboard:v1:")) {
        const data = JSON.parse(text.slice("redstone-clipboard:v1:".length)) as {
          y: number;
          cells: Array<{ dx: number; dz: number; raw: string }>;
        };
        if (Array.isArray(data.cells) && data.cells.length > 0) {
          items = data.cells;
          clipLayer = data.y;
        }
      }
    } catch {
      // 读不到系统剪贴板就用应用内的
    }
    if (!items || items.length === 0) {
      toast.info("剪贴板为空：先用选择工具框选后按 Ctrl+C");
      return;
    }
    clipboardRef.current = items;
    clipAnchorRef.current = null;
    ghostDyRef.current = 0;
    // 从当前鼠标悬停位置开始预览，没悬停就放在视图中央
    const anchor = hoverRef.current ?? { x: 0, z: 0 };
    ghostAnchorRef.current = { x: anchor.x, z: anchor.z };
    setGhostOn(true);
    setGhostInfo(null);
    if (clipLayer !== layer) setLayer(clipLayer);
    toast.info("移动鼠标选择粘贴位置，点击或 Ctrl+V 放下 · Esc 取消");
  }, [layer, readOnly, debugMode]);

  /** 导入公开电路作为「结构」：整体缩放到 24 格内，跟随光标预览 */
  const startStructGhost = useCallback(
    (name: string, dataJson: string) => {
      if (readOnly || debugMode) return;
      let data: CircuitData;
      try {
        data = JSON.parse(dataJson);
      } catch {
        toast.error("结构数据解析失败");
        return;
      }
      const entries = Object.entries(data.cells ?? {});
      if (entries.length === 0) {
        toast.info("该结构是空的");
        return;
      }
      let minX = Infinity, maxX = -Infinity, minY = Infinity, minZ = Infinity, maxZ = -Infinity;
      const parsed = entries.map(([k, p]) => {
        const [x, y, z] = parseKey(k);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
        return { x, y, z, p };
      });
      // 底面压到当前层
      const dy = layer - minY;
      // 缩放：使宽高 ≤ 24 格（仅缩小）
      const wdt = maxX - minX + 1;
      const hgt = maxZ - minZ + 1;
      const sc = Math.min(1, 24 / wdt, 24 / hgt);
      const r = (v: number) => (sc >= 1 ? v : Math.round(v * sc));
      const items: Array<{ dx: number; dz: number; raw: string }> = [];
      for (const c of parsed) {
        items.push({ dx: r(c.x - minX), dz: r(c.z - minZ), raw: JSON.stringify(c.p) });
      }
      clipboardRef.current = items;
      clipAnchorRef.current = null;
      ghostDyRef.current = dy;
      const anchor = hoverRef.current ?? { x: 0, z: 0 };
      ghostAnchorRef.current = { x: anchor.x, z: anchor.z };
      setGhostOn(true);
      const dims = `${r(wdt - 1) + 1}×${r(hgt - 1) + 1}`;
      setGhostInfo(`结构「${name}」 · ${items.length} 个元件 · ${dims} 格${sc < 1 ? `（已缩放至 ${Math.round(sc * 100)}%）` : ""}`);
      setStructOpen(false);
    },
    [layer, readOnly, debugMode],
  );

  /** 在指定锚点放下剪贴板/结构内容，返回是否有实际放置 */
  const commitGhost = useCallback(() => {
    const items = clipboardRef.current;
    const anchor = ghostAnchorRef.current;
    if (!items || !anchor || readOnly) return false;
    const w = worldRef.current;
    const dy = ghostDyRef.current;
    const subs: HistorySub[] = [];
    let placed = 0;
    for (const it of items) {
      const x = anchor.x + it.dx;
      const z = anchor.z + it.dz;
      const k = keyOf(x, layer + dy, z);
      const ex = w.cells.get(k);
      const prev = ex ? cellRaw(ex) : null;
      if (prev === it.raw) continue;
      w.place(x, layer + dy, z, JSON.parse(it.raw));
      subs.push({ key: k, prev, next: it.raw });
      placed++;
    }
    if (subs.length > 0) {
      pushHistory({ kind: "batch", entries: subs });
      setCellCount(w.cells.size);
      setDirty(true);
    }
    if (placed > 0) toast.success(`已放置 ${placed} 个元件`);
    // 放下后结束预览（结构导入只放一次；Ctrl+V 可再次呼出剪贴板）
    cancelGhost();
    return placed > 0;
  }, [layer, readOnly, pushHistory, cancelGhost]);

  // 切换工具或图层时清空选区与粘贴预览
  useEffect(() => {
    clearSelection();
    cancelGhost();
  }, [tool, layer, clearSelection, cancelGhost]);

  const applyHistory = useCallback((entries: HistoryEntry[], dir: "undo" | "redo") => {
    const w = worldRef.current;
    const flat: HistorySub[] = [];
    for (const e of entries) {
      if (e.kind === "batch") flat.push(...e.entries);
      else flat.push(e);
    }
    for (const e of flat) {
      const [x, y, z] = parseKey(e.key);
      const raw = dir === "undo" ? e.prev : e.next;
      if (raw == null) w.remove(x, y, z);
      else w.place(x, y, z, JSON.parse(raw));
    }
    setCellCount(w.cells.size);
    setDirty(true);
    forceRender((n) => n + 1);
  }, []);

  const doUndo = useCallback(() => {
    const e = undoRef.current.pop();
    if (!e) return;
    redoRef.current.push(e);
    setUndoCount(undoRef.current.length);
    setRedoCount(redoRef.current.length);
    applyHistory([e], "undo");
    clearSelection();
  }, [applyHistory, clearSelection]);

  const doRedo = useCallback(() => {
    const e = redoRef.current.pop();
    if (!e) return;
    undoRef.current.push(e);
    setUndoCount(undoRef.current.length);
    setRedoCount(redoRef.current.length);
    applyHistory([e], "redo");
    clearSelection();
  }, [applyHistory, clearSelection]);

  // ---------- 指针交互 ----------
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const panStartRef = useRef<{ camX: number; camY: number; px: number; py: number } | null>(null);
  const pinchRef = useRef<{ dist: number; zoom: number; cx: number; cy: number; wx: number; wz: number } | null>(null);
  const paintModeRef = useRef<"place" | "erase" | null>(null);
  const lastCellRef = useRef<{ x: number; z: number } | null>(null);
  /** 选取元件工具：按下时暂存落点处的元件类型，松开时选中为笔刷 */
  const pickPendingRef = useRef<{ t: BlockType } | null>(null);
  /** 鼠标工具按下后拖动的元件 */
  const cellDragRef = useRef<{ x: number; z: number; raw: string } | null>(null);
  /** 拖动中的目标格（null = 还在原格，松开时切换状态） */
  const dragGhostRef = useRef<{ x: number; z: number } | null>(null);
  /** 长按打开属性弹窗的计时器；触发后记录已打开，避免松开时再切换状态 */
  const longPressRef = useRef<{ timer: ReturnType<typeof setTimeout>; fired: boolean } | null>(null);

  const toCell = useCallback((px: number, py: number) => {
    const cam = cameraRef.current;
    const s = CELL * cam.zoom;
    return {
      x: Math.floor((px - cam.x) / s),
      z: Math.floor((py - cam.y) / s),
    };
  }, []);

  const paintLine = useCallback(
    (from: { x: number; z: number }, to: { x: number; z: number }, mode: "place" | "erase") => {
      const dx = to.x - from.x;
      const dz = to.z - from.z;
      const steps = Math.max(Math.abs(dx), Math.abs(dz), 1);
      for (let i = 0; i <= steps; i++) {
        const cx = Math.round(from.x + (dx * i) / steps);
        const cz = Math.round(from.z + (dz * i) / steps);
        if (mode === "place") placeAt(cx, cz);
        else eraseAt(cx, cz);
      }
    },
    [placeAt, eraseAt],
  );

  const localPos = (e: React.PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { px: e.clientX - rect.left, py: e.clientY - rect.top };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const { px, py } = localPos(e);
    pointersRef.current.set(e.pointerId, { x: px, y: py });

    if (pointersRef.current.size === 2) {
      // 双指捏合：记录初始中点及其下的世界坐标，缩放时锚定该点
      const pts = [...pointersRef.current.values()];
      const cx = (pts[0].x + pts[1].x) / 2;
      const cy = (pts[0].y + pts[1].y) / 2;
      const cam = preview3D ? cam3dRef.current : cameraRef.current;
      const s0 = CELL * cam.zoom;
      pinchRef.current = {
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        zoom: cam.zoom,
        cx,
        cy,
        wx: (cx - cam.x) / s0,
        wz: (cy - cam.y) / s0,
      };
      paintModeRef.current = null;
      panStartRef.current = null;
      return;
    }

    if (preview3D) {
      // 3D 预览：任意按下都进入平移，同时记录按下点用于区分点击拾取
      downPos3dRef.current = { x: px, y: py };
      panStartRef.current = { camX: cam3dRef.current.x, camY: cam3dRef.current.y, px, py };
      return;
    }

    if (tool === "pan" || e.button === 1) {
      panStartRef.current = { camX: cameraRef.current.x, camY: cameraRef.current.y, px, py };
      return;
    }
    if (ghostAnchorRef.current && e.button === 0) {
      // 粘贴预览模式：点击放下
      commitGhost();
      return;
    }
    if (tool === "select") {
      const cell = toCell(px, py);
      lastCellRef.current = cell;
      const sel = selRef.current;
      const inside = sel != null && !debugMode && cell.x >= sel.x0 && cell.x <= sel.x1 && cell.z >= sel.z0 && cell.z <= sel.z1;
      if (inside && !readOnly && sel) {
        // 从选区内按下：拖动移动整组元件
        const origins: Array<{ x: number; z: number; raw: string }> = [];
        for (let x = sel.x0; x <= sel.x1; x++) {
          for (let z = sel.z0; z <= sel.z1; z++) {
            const c = worldRef.current.cells.get(keyOf(x, layer, z));
            if (c) origins.push({ x, z, raw: cellRaw(c) });
          }
        }
        selDragRef.current = { mode: "move", anchorX: cell.x, anchorZ: cell.z, origins, dx: 0, dz: 0 };
      } else {
        selDragRef.current = { mode: "new", anchorX: cell.x, anchorZ: cell.z, origins: [], dx: 0, dz: 0 };
        selRef.current = { x0: cell.x, z0: cell.z, x1: cell.x, z1: cell.z };
        setSelCount(0);
      }
      return;
    }
    if (tool === "erase") {
      if (readOnly || debugMode || e.button !== 0) return;
      // 橡皮：按住拖动，划过的元件变成空气（复用画线插值，快速拖动不跳格）
      const cell = toCell(px, py);
      lastCellRef.current = cell;
      paintModeRef.current = "erase";
      eraseAt(cell.x, cell.z);
      return;
    }
    if (tool === "picker") {
      if (e.button !== 0) return;
      // 选取元件：按下时暂存落点处的元件类型，松开时选中为笔刷
      const cell = toCell(px, py);
      lastCellRef.current = cell;
      const c = worldRef.current.cells.get(keyOf(cell.x, layer, cell.z));
      pickPendingRef.current = c ? { t: c.t } : null;
      return;
    }
    if (readOnly) return;
    const cell = toCell(px, py);
    lastCellRef.current = cell;
    if (e.button === 2) {
      if (tool === "interact") {
        // 鼠标工具右键：打开元件属性弹窗（红石粉在此切换无连接时的点状/十字形态）
        const c = worldRef.current.cells.get(keyOf(cell.x, layer, cell.z));
        if (c) setPropsTarget({ x: cell.x, z: cell.z });
      } else {
        paintModeRef.current = "erase";
        eraseAt(cell.x, cell.z);
      }
    } else if (tool === null) {
      paintModeRef.current = "place";
      placeAt(cell.x, cell.z);
    } else if (tool === "interact") {
      // 按住记录起点；拖出本格才进入移动态，原地松开 = 切换状态
      const c = worldRef.current.cells.get(keyOf(cell.x, layer, cell.z));
      if (c) {
        cellDragRef.current = { x: cell.x, z: cell.z, raw: cellRaw(c) };
        dragGhostRef.current = null;
        // 长按（约 0.5s）不移动：打开属性弹窗（触屏无右键时的入口）
        const lp = { timer: setTimeout(() => {
          lp.fired = true;
          cellDragRef.current = null;
          dragGhostRef.current = null;
          setPropsTarget({ x: cell.x, z: cell.z });
        }, 500), fired: false };
        longPressRef.current = lp;
      }
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const { px, py } = localPos(e);
    pointersRef.current.set(e.pointerId, { x: px, y: py });

    // 捏合缩放：锚定初始中点下的世界点，画面位置不随双指移动而平移
    if (pinchRef.current && pointersRef.current.size >= 2) {
      const pts = [...pointersRef.current.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const cam = preview3D ? cam3dRef.current : cameraRef.current;
      const newZoom = Math.min(3, Math.max(0.35, pinchRef.current.zoom * (dist / pinchRef.current.dist)));
      cam.zoom = newZoom;
      cam.x = pinchRef.current.cx - pinchRef.current.wx * CELL * newZoom;
      cam.y = pinchRef.current.cy - pinchRef.current.wz * CELL * newZoom;
      return;
    }

    // 3D 预览：拖动平移，不更新框选/绘制等 2D 交互；但要做图层卡片悬停拾取
    if (preview3D) {
      if (panStartRef.current) {
        cam3dRef.current.x = panStartRef.current.camX + (px - panStartRef.current.px);
        cam3dRef.current.y = panStartRef.current.camY + (py - panStartRef.current.py);
      }
      // 悬停某层卡片：比它高的层飞出画面，本层及以下关掉透明（隔离查看）
      const hit = pick3DLayer(worldRef.current, cam3dRef.current, px, py, gap3d, flyAnimRef.current);
      if (hit !== hover3dLayer) setHover3dLayer(hit);
      return;
    }

    // 悬停信息
    const cell = toCell(px, py);
    hoverRef.current = cell;
    const c = worldRef.current.cells.get(keyOf(cell.x, layer, cell.z));
    setHoverInfo(
      c
        ? `${BLOCK_DEFS[c.t].name} · (${cell.x}, ${layer}, ${cell.z})${c.t === "dust" ? ` · 信号 ${c.power}` : ""}${c.t === "note_block" ? ` · 音高 ${c.pitch}` : ""}`
        : `(${cell.x}, ${layer}, ${cell.z})`,
    );

    if (panStartRef.current) {
      cameraRef.current.x = panStartRef.current.camX + (px - panStartRef.current.px);
      cameraRef.current.y = panStartRef.current.camY + (py - panStartRef.current.py);
      return;
    }
    if (selDragRef.current && tool === "select") {
      const d = selDragRef.current;
      if (d.mode === "new") {
        selRef.current = {
          x0: Math.min(d.anchorX, cell.x),
          z0: Math.min(d.anchorZ, cell.z),
          x1: Math.max(d.anchorX, cell.x),
          z1: Math.max(d.anchorZ, cell.z),
        };
        setSelCount(countCellsInSel());
      } else {
        d.dx = cell.x - d.anchorX;
        d.dz = cell.z - d.anchorZ;
      }
      return;
    }
    if (paintModeRef.current && lastCellRef.current) {
      paintLine(lastCellRef.current, cell, paintModeRef.current);
      lastCellRef.current = cell;
    }
    if (cellDragRef.current) {
      if (cell.x !== cellDragRef.current.x || cell.z !== cellDragRef.current.z) {
        // 拖到了别的格：显示移动幽灵，不切换状态；同时取消长按
        dragGhostRef.current = { x: cell.x, z: cell.z };
        if (longPressRef.current) {
          clearTimeout(longPressRef.current.timer);
          longPressRef.current = null;
        }
      } else {
        dragGhostRef.current = null;
      }
    }
    if (ghostAnchorRef.current) ghostAnchorRef.current = cell;
  };

  const onPointerUp = (e: React.PointerEvent) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (pointersRef.current.size === 0) {
      if (preview3D) {
        // 3D 预览：原地松开（<6px）视为点击，拾取最上层卡片并跳到该层继续编辑
        if (panStartRef.current && downPos3dRef.current) {
          const { px, py } = localPos(e);
          const moved = Math.hypot(px - downPos3dRef.current.x, py - downPos3dRef.current.y);
          if (moved < 6) {
            const hit = pick3DLayer(worldRef.current, cam3dRef.current, px, py, gap3d, flyAnimRef.current);
            if (hit != null) {
              setLayer(hit);
              flyAnimRef.current.clear();
              setHover3dLayer(null);
              setPreview3D(false);
              toast.success(`已切换到图层 Y = ${hit}`);
            }
          }
        }
        panStartRef.current = null;
        downPos3dRef.current = null;
        return;
      }
      // 选取元件工具：松开时把按下时落点处的元件选为当前笔刷
      if (tool === "picker") {
        const picked = pickPendingRef.current;
        pickPendingRef.current = null;
        if (picked) {
          setBrush(picked.t);
          setTool(null);
          toast.success(`已选取「${BLOCK_DEFS[picked.t].name}」作为当前元件`);
        }
        panStartRef.current = null;
        paintModeRef.current = null;
        lastCellRef.current = null;
        return;
      }
      // 长按已触发属性弹窗：本次按压不再产生切换/移动
      const lpFired = longPressRef.current?.fired ?? false;
      if (longPressRef.current) {
        clearTimeout(longPressRef.current.timer);
        longPressRef.current = null;
      }
      // 鼠标工具（原交互）：松开位置落在别的格才算移动，否则切换状态
      const cd = cellDragRef.current;
      if (cd && !lpFired) {
        const { px: rpx, py: rpy } = localPos(e);
        const rel = toCell(rpx, rpy);
        if (debugMode) {
          // 调试模式：布局与元件状态锁定，拖动/点击均不生效
          toast.info("调试模式下电路布局已锁定：只能观察与平移，退出调试后再编辑");
        } else if (rel.x !== cd.x || rel.z !== cd.z) {
          const w = worldRef.current;
          const fromK = keyOf(cd.x, layer, cd.z);
          const toK = keyOf(rel.x, layer, rel.z);
          const dest = w.cells.get(toK);
          w.remove(cd.x, layer, cd.z);
          w.place(rel.x, layer, rel.z, JSON.parse(cd.raw));
          pushHistory({
            kind: "batch",
            entries: [
              { key: fromK, prev: cd.raw, next: null },
              { key: toK, prev: dest ? cellRaw(dest) : null, next: cd.raw },
            ],
          });
          setCellCount(w.cells.size);
          setDirty(true);
        } else {
          interactAt(cd.x, cd.z);
        }
        cellDragRef.current = null;
        dragGhostRef.current = null;
      }
      const d = selDragRef.current;
      if (d) {
        if (d.mode === "new") {
          const sel = selRef.current;
          // 单击未拖动：点在元件上则选中该格（1×1 选区），点在空白处则清除选区
          if (sel && sel.x0 === d.anchorX && sel.z0 === d.anchorZ && sel.x1 === d.anchorX && sel.z1 === d.anchorZ) {
            if (worldRef.current.cells.get(keyOf(d.anchorX, layer, d.anchorZ))) {
              setSelCount(1);
            } else {
              clearSelection();
            }
          }
        } else if (d.dx !== 0 || d.dz !== 0) {
          commitSelectionMove(d);
        }
        selDragRef.current = null;
      }
      panStartRef.current = null;
      paintModeRef.current = null;
      lastCellRef.current = null;
    }
  };

  const onWheel = (e: React.WheelEvent) => {
    const { px, py } = localPos(e as unknown as React.PointerEvent);
    const cam = preview3D ? cam3dRef.current : cameraRef.current;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const newZoom = Math.min(3, Math.max(0.35, cam.zoom * factor));
    const s0 = CELL * cam.zoom;
    const wx = (px - cam.x) / s0;
    const wz = (py - cam.y) / s0;
    cam.zoom = newZoom;
    cam.x = px - wx * CELL * newZoom;
    cam.y = py - wz * CELL * newZoom;
  };

  // 编辑器内全局禁用浏览器右键菜单（右键已被占用：放置工具擦除、鼠标工具开属性弹窗）
  useEffect(() => {
    const suppress = (e: MouseEvent) => e.preventDefault();
    document.addEventListener("contextmenu", suppress);
    return () => document.removeEventListener("contextmenu", suppress);
  }, []);

  // ---------- 快捷键 ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === "r" || e.key === "R") setFacing((f) => ((f + 1) % 4) as Facing);
      else if (e.key === " ") {
        e.preventDefault();
        // 放置火把时空格切换「立于地面 / 依附侧墙」，否则空格运行/暂停模拟
        if (tool === null && brush === "torch") setTorchWall((v) => !v);
        else setRunning((r) => {
          // 调试模式回放着历史时，恢复运行前先还原真实世界
          if (!r && simWorldRef.current) {
            worldRef.current = simWorldRef.current;
            simWorldRef.current = null;
            setTickDisplay(worldRef.current.tick);
          }
          return !r;
        });
      } else if (e.key === "[") setLayer((l) => Math.max(0, l - 1));
      else if (e.key === "]") setLayer((l) => Math.min(MAX_LAYER, l + 1));
      else if (mod && !e.shiftKey && e.key.toLowerCase() === "z") {
        if (debugMode || preview3D) return; // 调试/3D 预览下禁止撤销等编辑操作
        e.preventDefault();
        doUndo();
      } else if (mod && (e.key.toLowerCase() === "y" || (e.shiftKey && e.key.toLowerCase() === "z"))) {
        if (debugMode || preview3D) return;
        e.preventDefault();
        doRedo();
      } else if (mod && e.key.toLowerCase() === "c") {
        if (tool === "select" && selRef.current && !preview3D) {
          e.preventDefault();
          copySelection(false);
        }
      } else if (mod && e.key.toLowerCase() === "x") {
        if (tool === "select" && selRef.current && !readOnly && !debugMode && !preview3D) {
          e.preventDefault();
          copySelection(true);
        }
      } else if (mod && e.key.toLowerCase() === "v") {
        if (debugMode || preview3D) return;
        e.preventDefault();
        if (ghostOn) commitGhost();
        else startPaste();
      } else if (!mod && (e.key === "v" || e.key === "V")) {
        // V：进入/退出 3D 分层预览
        toggle3D();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (tool === "select" && selRef.current && !readOnly && !debugMode && !preview3D) {
          e.preventDefault();
          deleteSelection();
        }
      } else if (e.key === "Escape") {
        if (preview3D) toggle3D();
        else {
          cancelGhost();
          clearSelection();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [doUndo, doRedo, tool, brush, readOnly, debugMode, preview3D, toggle3D, ghostOn, copySelection, startPaste, commitGhost, deleteSelection, clearSelection, cancelGhost]);

  // ---------- 保存 ----------
  const serialize = () => JSON.stringify(worldRef.current.toJSON());

  const doSave = async (vals: { name: string; description: string; isPublic: boolean }) => {
    try {
      if (circuitId != null && isOwner) {
        await updateMutation.mutateAsync({ id: circuitId, ...vals, data: serialize() });
        toast.success("已保存");
      } else {
        const { id: newId } = await createMutation.mutateAsync({ ...vals, data: serialize() });
        toast.success("已保存到我的电路");
        navigate(`/editor/${newId}`, { replace: true });
      }
      setDirty(false);
      setName(vals.name);
      setDesc(vals.description);
      setIsPublic(vals.isPublic);
      setSaveOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "保存失败");
    }
  };

  const doClone = async (vals: { name: string; description: string; isPublic: boolean }) => {
    try {
      const { id: newId } = await createMutation.mutateAsync({ ...vals, data: serialize() });
      toast.success("已克隆到我的电路");
      navigate(`/editor/${newId}`, { replace: true });
      setCloneOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "克隆失败");
    }
  };

  /** 导出电路为本地 JSON 文件（可用“结构”功能重新导入） */
  const doExport = () => {
    const data = {
      kind: "redstone-lab/circuit",
      version: 1,
      name,
      description: desc,
      exportedAt: new Date().toISOString(),
      circuit: worldRef.current.toJSON(),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${name.trim() || "未命名电路"}.redstone.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("已导出到本地文件");
  };

  const brushDef = BLOCK_DEFS[brush];

  // ---------- 工具提示：点击工具/元件后展示介绍 1.5s（移动端为底部提示条，桌面端为悬停 Tooltip 的驻留） ----------
  const isTouchRef = useRef(false);
  useEffect(() => {
    isTouchRef.current = window.matchMedia("(pointer: coarse)").matches;
  }, []);
  /** 当前通过点击强制展示的 tooltip（驻留 1.5s 后淡出卸载） */
  const [tipOpen, setTipOpen] = useState<string | null>(null);
  /** 淡出阶段：open 交还 Radix（播退出动画），内容保留直到动画播完 */
  const [tipClosing, setTipClosing] = useState(false);
  const tipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tipFadeRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showTip = useCallback((title: string) => {
    // 受控打开：走 Radix enter 动画（时长见 tooltip.tsx）
    setTipOpen(title);
    setTipClosing(false);
    if (tipTimerRef.current) clearTimeout(tipTimerRef.current);
    if (tipFadeRef.current) clearTimeout(tipFadeRef.current);
    // 驻留 1.5s 后放开 open（Radix 播 exit 动画），动画播完再移除内容
    tipTimerRef.current = setTimeout(() => {
      setTipClosing(true);
      tipFadeRef.current = setTimeout(() => {
        setTipOpen(null);
        setTipClosing(false);
      }, 300); // 略长于退出动画，确保淡出播完再卸载
    }, 1500);
  }, []);
  useEffect(() => () => {
    if (tipTimerRef.current) clearTimeout(tipTimerRef.current);
    if (tipFadeRef.current) clearTimeout(tipFadeRef.current);
  }, []);

  // ---------- 侧边栏内容：工具固定 + 全部元件滚动 ----------
  const paletteContent = (
    // 触屏设备禁用悬停 Tooltip，点击时改用底部 1.5s 提示条
    <TooltipProvider delayDuration={150} disableHoverableContent={isTouchRef.current}>
      {/* 工具区：固定不滚动 */}
      <div className="flex shrink-0 flex-col items-center gap-1 border-b border-border py-1.5">
        {TOOLS.map((t) => {
          const Icon = TOOL_ICONS[t.id];
          return (
            <Tooltip key={`${t.id}:${tipOpen === t.name ? "on" : "off"}`} open={tipOpen === t.name && !tipClosing ? true : undefined}>
              <TooltipTrigger asChild>
                <button
                  onClick={() => {
                    setTool(t.id);
                    showTip(t.name);
                  }}
                  aria-label={t.name}
                  className={`flex h-10 w-10 items-center justify-center rounded-sm border transition-colors duration-150 ${
                    tool === t.id
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-transparent text-muted-foreground hover:border-border hover:text-foreground"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={8}>
                <div className="text-xs font-medium">{t.name}</div>
                <div className="mt-0.5 max-w-44 text-[11px] leading-snug text-muted-foreground">{t.hint}</div>
              </TooltipContent>
            </Tooltip>
          );
        })}
        <Tooltip key={tipOpen === "结构" ? "struct-on" : "struct-off"} open={tipOpen === "结构" && !tipClosing ? true : undefined}>
          <TooltipTrigger asChild>
            <button
              onClick={() => {
                setStructOpen(true);
                showTip("结构");
              }}
              aria-label="结构"
              className="flex h-10 w-10 items-center justify-center rounded-sm border border-transparent text-muted-foreground transition-colors duration-150 hover:border-border hover:text-foreground"
            >
              <Package className="h-4 w-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={8}>
            <div className="text-xs font-medium">结构</div>
            <div className="mt-0.5 max-w-44 text-[11px] leading-snug text-muted-foreground">导入公开电路作为部件放入当前作品</div>
          </TooltipContent>
        </Tooltip>
      </div>

      {/* 元件区：全部元件一列排开，高度不足时出现滚动条 */}
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto py-1.5">
        {CATEGORIES.map((cat, ci) => (
          <div key={cat.id} className={`flex flex-col items-center gap-1 ${ci > 0 ? "mt-0.5 border-t border-border pt-1.5" : ""}`}>
            {Object.values(BLOCK_DEFS)
              .filter((d) => d.category === cat.id)
              .map((d) => (
                <Tooltip key={`${d.type}:${tipOpen === d.name ? "on" : "off"}`} open={tipOpen === d.name && !tipClosing ? true : undefined}>
                  <TooltipTrigger asChild>
                    <button
                      onClick={() => {
                        setBrush(d.type);
                        setTool(null);
                        showTip(d.name);
                      }}
                      aria-label={d.name}
                      className={`relative flex h-10 w-10 items-center justify-center rounded-sm transition-colors duration-150 hover:bg-accent/60 ${
                        brush === d.type && tool === null ? "bg-primary/15" : ""
                      }`}
                    >
                      {brush === d.type && tool === null && (
                        <span className="pointer-events-none absolute inset-[4px] rounded-[2px] ring-1 ring-primary" />
                      )}
                      <img
                        src={blockIconUrl(d.type)}
                        alt=""
                        className="h-7 w-7"
                      />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right" sideOffset={8}>
                    <div className="text-xs font-medium">{d.name}</div>
                    <div className="mt-0.5 max-w-44 text-[11px] leading-snug text-muted-foreground">{d.hint}</div>
                  </TooltipContent>
                </Tooltip>
              ))}
          </div>
        ))}
      </div>
    </TooltipProvider>
  );

  const simContent = (
    <div className="space-y-5">
      {/* 模拟控制 + 调试模式入口 */}
      <div>
        <div className="label-caps mb-2 flex items-center gap-2">
          模拟
          <span className={`inline-block h-2 w-2 rounded-full ${running ? "pulse-dot bg-signal text-signal" : "bg-muted-foreground/40"}`} />
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            size="sm"
            variant="default"
            className="h-10"
            onClick={() => setRunning((r) => !r)}
            title={running ? "暂停模拟（空格）" : "继续模拟（空格）"}
          >
            {running ? <Pause className="mr-1 h-4 w-4" /> : <Play className="mr-1 h-4 w-4" />}
            {running ? "暂停" : "继续"}
          </Button>
          <Button size="sm" variant="secondary" className="h-10" onClick={() => setDebugEntryOpen(true)}>
            <Bug className="mr-1 h-4 w-4" /> 调试模式
          </Button>
        </div>
        <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">
          空格键同样可暂停/继续；调试模式会停止模拟、锁定电路布局（不可放置/擦除/改状态），可逐 tick 步进、记录并回放历史状态。
        </p>
      </div>

      <div>
        <div className="label-caps mb-2 flex items-center gap-1"><Layers className="h-3 w-3" /> 图层 Y = {layer}</div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" className="h-10 flex-1" disabled={layer <= 0} onClick={() => setLayer((l) => Math.max(0, l - 1))} title="下一层 [">
            <ChevronDown className="h-4 w-4" /> 下层 [
          </Button>
          <Button size="sm" variant="secondary" className="h-10 flex-1" disabled={layer >= MAX_LAYER} onClick={() => setLayer((l) => Math.min(MAX_LAYER, l + 1))} title="上一层 ]">
            <ChevronUp className="h-4 w-4" /> 上层 ]
          </Button>
        </div>
        <div className="mt-2 flex items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 shrink-0 p-0"
            disabled={layerPage <= 0}
            onClick={() => setLayerPage((p) => Math.max(0, p - 1))}
            title="上一页层号"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <div className="flex min-w-0 flex-1 gap-1">
            {Array.from({ length: Math.min(8, MAX_LAYER + 1 - layerPage * 8) }, (_, i) => {
              const n = layerPage * 8 + i;
              return (
                <button
                  key={n}
                  onClick={() => setLayer(n)}
                  className={`h-7 min-w-0 flex-1 rounded-sm border text-[10px] transition-colors duration-150 ${layer === n ? "border-primary bg-primary/15 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
                >
                  {n}
                </button>
              );
            })}
          </div>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 shrink-0 p-0"
            disabled={layerPage >= Math.floor(MAX_LAYER / 8)}
            onClick={() => setLayerPage((p) => Math.min(Math.floor(MAX_LAYER / 8), p + 1))}
            title="下一页层号"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
        <div className="mt-1.5 flex items-center gap-1.5">
          <Input
            value={layerInput}
            onChange={(e) => setLayerInput(e.target.value.replace(/[^\d]/g, "").slice(0, 3))}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
            onBlur={() => {
              const n = parseInt(layerInput, 10);
              if (!Number.isNaN(n)) setLayer(Math.max(0, Math.min(MAX_LAYER, n)));
              else setLayerInput(String(layer));
            }}
            className="h-7 flex-1 px-2 text-center font-mono text-[11px]"
            aria-label="输入层号"
          />
          <span className="shrink-0 text-[10px] text-muted-foreground">/ {MAX_LAYER} · Enter 跳转</span>
        </div>
        <p className="mt-1.5 text-[11px] text-muted-foreground">下方各层以残影显示，越远越淡（每远一层透明度减半）；红石粉可跨层连接。</p>
        <Button
          size="sm"
          variant={preview3D ? "default" : "secondary"}
          className="mt-2 h-10 w-full"
          onClick={toggle3D}
          title="3D 分层预览（V）：像 PPT 重新排序对象一样逐层查看电路"
        >
          <Layers3 className="mr-1 h-4 w-4" /> {preview3D ? "退出 3D 预览" : "3D 分层预览"}
        </Button>
      </div>

      <div>
        <div className="label-caps mb-2">编辑</div>
        <div className="grid grid-cols-2 gap-1">
          <Button size="sm" variant="secondary" className="h-10" disabled={readOnly || undoCount === 0} onClick={doUndo}>
            <Undo2 className="mr-1 h-3.5 w-3.5" /> 撤销
          </Button>
          <Button size="sm" variant="secondary" className="h-10" disabled={readOnly || redoCount === 0} onClick={doRedo}>
            <Redo2 className="mr-1 h-3.5 w-3.5" /> 重做
          </Button>
        </div>

        {/* 朝向提示：修改已放入元件的方向在属性弹窗中（鼠标工具右键） */}
        <p className="mt-2 text-center text-[10px] leading-snug text-muted-foreground">
          {BLOCK_DEFS[brush].directional
            ? `${brushDef.name}朝${FACING_NAMES[facing]} · R 旋转 · 右键元件可详细编辑`
            : "鼠标工具右键元件可查看/编辑属性"}
        </p>

        {brush === "torch" && (
          <button
            onClick={() => !readOnly && setTorchWall((v) => !v)}
            disabled={readOnly}
            className="mt-2 flex w-full items-center justify-between rounded-sm border border-border bg-card px-2.5 py-2 text-left transition-colors duration-150 hover:border-accent"
          >
            <span className="text-[11px] text-foreground">{torchWall ? "依附侧墙" : "立于地面"}</span>
            <span className="text-[10px] text-muted-foreground">空格切换</span>
          </button>
        )}
      </div>

      <div className="rounded-sm border border-border bg-card p-2 text-[11px] leading-relaxed text-muted-foreground">
        <div className="mb-1 text-foreground">已知简化</div>
        活塞不推动方块 · 无准连通(QC) · 1RT = 0.1s
      </div>
    </div>
  );

  // ---------- 加载态 ----------
  if (circuitId != null && circuitQuery.isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }
  if (circuitId != null && circuitQuery.isError) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-background">
        <p className="text-muted-foreground">电路不存在或未公开</p>
        <Button asChild variant="secondary"><Link to="/">返回首页</Link></Button>
      </div>
    );
  }

  const saveButton = readOnly ? (
    <Button size="sm" onClick={() => (isAuthenticated ? setCloneOpen(true) : navigate("/login"))}>
      <Copy className="mr-1 h-4 w-4" /> 克隆此电路
    </Button>
  ) : (
    <Button size="sm" onClick={() => (isAuthenticated ? setSaveOpen(true) : navigate("/login"))} disabled={updateMutation.isPending || createMutation.isPending}>
      <Save className="mr-1 h-4 w-4" /> {circuitId == null ? "保存" : dirty ? "保存*" : "保存"}
    </Button>
  );

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background">
      {/* 顶栏 */}
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-card px-3">
        <Link to="/" className="flex h-9 w-9 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:text-foreground" aria-label="返回">
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{name}</span>
            {isPublic && <Globe className="h-3.5 w-3.5 shrink-0 text-signal" />}
            {readOnly && <span className="shrink-0 rounded-sm border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">只读</span>}
          </div>
          <div className="truncate text-[10px] text-muted-foreground">{hoverInfo}</div>
        </div>
        <span className="hidden font-pixel text-[10px] text-primary/80 sm:block">REDSTONE LAB</span>
        <Button size="sm" variant="secondary" onClick={doExport} title="导出为本地 JSON 文件">
          <Download className="h-4 w-4 sm:mr-1" /> <span className="hidden sm:inline">导出</span>
        </Button>
        {saveButton}
      </header>

      {/* 调试模式顶栏：停止模拟后接管顶部，控件集中在此 */}
      {debugMode && (
        <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-primary/40 bg-card px-3 py-1.5">
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-primary">
            <Bug className="h-3.5 w-3.5" /> 调试模式 · {running ? "运行中" : "已暂停"}
          </span>
          <div className="h-5 w-px shrink-0 bg-border" />
          <Button size="sm" variant="default" className="h-8 shrink-0" onClick={() => { if (!running) resumeRealWorld(); setRunning((r) => !r); }} title={running ? "暂停" : "继续运行"}>
            {running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </Button>
          <Button size="sm" variant="secondary" className="h-8 shrink-0" onClick={stepOnce} title="单步 1 tick">
            <SkipForward className="h-3.5 w-3.5" />
          </Button>
          <Button size="sm" variant="secondary" className="h-8 shrink-0" onClick={resetSim} title="复位到初始状态">
            <Square className="h-3.5 w-3.5" />
          </Button>
          <div className="flex h-8 shrink-0 items-center gap-1">
            {[1, 10, 20].map((s) => (
              <button
                key={s}
                onClick={() => setSpeed(s)}
                className={`h-7 rounded-sm border px-2 text-[11px] transition-colors ${speed === s ? "border-primary bg-primary/15 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
              >
                {s}t/s
              </button>
            ))}
          </div>
          <div className="h-5 w-px shrink-0 bg-border" />
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
            TICK <span className="text-foreground">{recording ? viewTick : tickDisplay}</span>
            {recording && snapsRef.current.length > 0 && (
              <span className="text-muted-foreground/70"> / {snapsRef.current[snapsRef.current.length - 1].tick}</span>
            )}
          </span>
          <span
            className={`shrink-0 rounded-sm border px-1.5 py-0.5 font-mono text-[10px] leading-none ${
              frameStatic ? "border-border text-muted-foreground" : "border-signal/60 bg-signal/10 text-signal"
            }`}
            title={frameStatic ? "静态帧：所有元件状态与上一帧相同" : "动态帧：有元件状态相对上一帧发生变化"}
          >
            {frameStatic ? "静态" : "动态"}
          </span>
          {recording && snapsRef.current.length > 0 && !running && (
            <div className="flex min-w-40 flex-1 items-center gap-2">
              <Slider
                className="min-w-24 flex-1"
                min={0}
                max={snapsRef.current[snapsRef.current.length - 1].tick}
                step={1}
                value={[viewTick]}
                onValueChange={([v]) => scrubTo(v)}
              />
            </div>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {recording && <span className="text-[10px] text-signal">● 记录中</span>}
            <Button size="sm" variant="ghost" className="h-8 shrink-0 text-muted-foreground" onClick={exitDebug}>
              <XIcon className="mr-1 h-3.5 w-3.5" /> 退出调试
            </Button>
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* 左侧边栏：工具 + 全部元件，常驻窄栏，放不下时内部滚动；调试模式收起 */}
        {!debugMode && (
          <aside className="flex w-12 shrink-0 flex-col border-r border-border bg-card">
            {paletteContent}
          </aside>
        )}

        {/* 画布 */}
        <div ref={wrapRef} className="relative min-w-0 flex-1">
          <canvas
            ref={canvasRef}
            className="editor-canvas absolute inset-0 cursor-crosshair"
            style={preview3D ? { cursor: hover3dLayer != null ? "pointer" : "grab" } : undefined}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => (hoverRef.current = null)}
            onWheel={onWheel}
            onContextMenu={(e) => e.preventDefault()}
          />
          {readOnly && (
            <div className="pointer-events-none absolute left-3 top-3 rounded-sm border border-border bg-card/90 px-2 py-1 text-[11px] text-muted-foreground">
              只读预览 · 克隆后可编辑；交互工具仍可扳动拉杆
            </div>
          )}
          {tool === "select" && selCount > 0 && !preview3D && (
            <div className="pointer-events-none absolute bottom-16 left-1/2 -translate-x-1/2 rounded-sm border border-primary/50 bg-card/90 px-3 py-1.5 text-[11px] text-muted-foreground backdrop-blur sm:bottom-3">
              已选 <span className="text-foreground">{selCount}</span> 个元件 · 拖动移动 · Ctrl+C/X/V 复制剪切粘贴 · Del 清空 · Esc 取消
            </div>
          )}
          {ghostOn && !preview3D && (
            <div className="pointer-events-none absolute bottom-16 left-1/2 -translate-x-1/2 rounded-sm border border-signal/50 bg-card/90 px-3 py-1.5 text-[11px] text-muted-foreground backdrop-blur sm:bottom-3">
              {ghostInfo ? <span className="block text-center">{ghostInfo}</span> : null}
              {ghostInfo ? "点击放下 · Esc 取消" : "粘贴预览 · 点击或 Ctrl+V 放下 · Esc 取消"}
            </div>
          )}
          {preview3D && (
            <div className="absolute bottom-3 left-1/2 z-10 flex max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-3 rounded-sm border border-primary/50 bg-card/90 px-3 py-1.5 text-[11px] text-muted-foreground backdrop-blur">
              <span className="hidden md:inline">3D 分层预览 · 悬停隔离查看该层（更高层移出）· 点击进入该层编辑 · 拖动平移 · 滚轮缩放 · V / Esc 退出</span>
              <span className="md:hidden">点击图层卡片进入该层</span>
              <span className="flex shrink-0 items-center gap-1.5">
                层间距
                <Slider
                  className="w-20"
                  min={25}
                  max={110}
                  step={5}
                  value={[Math.round(gap3d * 100)]}
                  onValueChange={([v]) => setGap3d(v / 100)}
                />
              </span>
              <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2" onClick={toggle3D}>退出</Button>
            </div>
          )}
          {/* 移动端底部快捷栏；调试模式收起（控件在顶部） */}
          {!debugMode && (
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 border-t border-border bg-card/95 px-3 py-2 backdrop-blur sm:hidden">
            <div className="flex items-center gap-1">
              <Button size="sm" variant="default" className="h-11" onClick={() => setDebugEntryOpen(true)}>
                <Bug className="mr-1 h-4 w-4" /> 调试
              </Button>
            </div>
            <Sheet>
              <SheetTrigger asChild>
                <Button size="sm" variant="secondary" className="h-11">控制</Button>
              </SheetTrigger>
              <SheetContent side="right" className="no-scrollbar w-72 overflow-y-auto bg-card">
                <SheetHeader><SheetTitle>模拟与图层</SheetTitle></SheetHeader>
                <div className="mt-4">{simContent}</div>
              </SheetContent>
            </Sheet>
          </div>
          )}
        </div>

        {/* 右侧控制（桌面）；调试模式收起 */}
        {!debugMode && (
          <aside className="no-scrollbar hidden w-64 shrink-0 overflow-y-auto border-l border-border bg-card p-3 md:block">
            {simContent}
          </aside>
        )}
      </div>

      {/* 保存对话框 */}
      <CircuitMetaDialog
        open={saveOpen}
        onOpenChange={setSaveOpen}
        title="保存电路"
        defaults={{ name, description: desc, isPublic }}
        pending={createMutation.isPending || updateMutation.isPending}
        onSubmit={doSave}
      />
      <CircuitMetaDialog
        open={cloneOpen}
        onOpenChange={setCloneOpen}
        title="克隆到我的电路"
        defaults={{ name: `${name}（副本）`, description: desc, isPublic: false }}
        pending={createMutation.isPending}
        onSubmit={doClone}
      />

      {/* 调试模式入口：选择是否记录每 tick 状态 */}
      <Dialog open={debugEntryOpen} onOpenChange={setDebugEntryOpen}>
        <DialogContent className="max-w-xs bg-card">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Bug className="h-4 w-4 text-primary" /> 进入调试模式
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <p className="text-xs leading-relaxed text-muted-foreground">
              将停止模拟、收起两侧边栏，控件移到页面顶部。默认暂停，可单步逐 tick 观察。
            </p>
            <button
              onClick={() => enterDebug(true)}
              className="w-full rounded-sm border border-border bg-background/40 p-3 text-left transition-colors hover:border-primary/60 hover:bg-primary/5"
            >
              <div className="text-sm font-medium">记录每一 tick 的状态</div>
              <div className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                暂停时可用滑块倒回任意历史 tick 查看当时状态（最多 600 tick）
              </div>
            </button>
            <button
              onClick={() => enterDebug(false)}
              className="w-full rounded-sm border border-border bg-background/40 p-3 text-left transition-colors hover:border-primary/60 hover:bg-primary/5"
            >
              <div className="text-sm font-medium">不记录，直接调试</div>
              <div className="mt-0.5 text-[11px] leading-snug text-muted-foreground">仅暂停与单步，不回放历史</div>
            </button>
            <label
              htmlFor="dbg-to-static"
              className="flex cursor-pointer items-center gap-2.5 px-1 pt-1"
            >
              <Checkbox
                id="dbg-to-static"
                checked={simToStatic}
                onCheckedChange={(v) => setSimToStatic(v === true)}
              />
              <span className="text-xs text-muted-foreground">
                模拟到静态：进入后连续模拟，出现第一个静态帧即暂停（最多 600 tick）
              </span>
            </label>
          </div>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setDebugEntryOpen(false)}>取消</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 结构库：导入公开电路 */}
      {propsTarget && propsCell && (
        <CellPropsDialog
          key={`${propsTarget.x},${layer},${propsTarget.z}`}
          cell={propsCell}
          readOnly={readOnly || debugMode}
          onApply={applyProps}
          onClose={() => setPropsTarget(null)}
        />
      )}
      <Dialog open={structOpen} onOpenChange={setStructOpen}>
        <DialogContent className="bg-card sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>结构库 · 公开电路</DialogTitle>
          </DialogHeader>
          <div className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
            {structQuery.isLoading && (
              <div className="flex items-center justify-center py-10 text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            )}
            {structQuery.isError && <p className="py-8 text-center text-sm text-muted-foreground">加载失败</p>}
            {structQuery.data?.items.length === 0 && (
              <p className="py-8 text-center text-sm text-muted-foreground">还没有公开电路</p>
            )}
            {structQuery.data?.items.map((c) => {
              let cells = 0;
              let dims = "";
              try {
                const data = JSON.parse(c.data) as CircuitData;
                const keys = Object.keys(data.cells ?? {});
                cells = keys.length;
                let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
                for (const k of keys) {
                  const [x, , z] = parseKey(k);
                  minX = Math.min(minX, x);
                  maxX = Math.max(maxX, x);
                  minZ = Math.min(minZ, z);
                  maxZ = Math.max(maxZ, z);
                }
                if (cells > 0) dims = ` · ${maxX - minX + 1}×${maxZ - minZ + 1} 格`;
              } catch { /* 忽略解析失败 */ }
              return (
                <button
                  key={c.id}
                  disabled={readOnly}
                  onClick={() => startStructGhost(c.name, c.data)}
                  className="flex w-full items-center gap-3 rounded-sm border border-border bg-background/40 px-3 py-2 text-left transition-colors duration-150 hover:border-primary/60 hover:bg-primary/5 disabled:opacity-50"
                >
                  <Package className="h-4 w-4 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">{c.name}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {cells} 个元件{dims} · {c.views} 次浏览
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-muted-foreground">过大的结构会等比缩小到 24 格内；底面贴合当前图层，点击画布放下。</p>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CircuitMetaDialog(props: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  defaults: { name: string; description: string; isPublic: boolean };
  pending: boolean;
  onSubmit: (vals: { name: string; description: string; isPublic: boolean }) => void;
}) {
  const [name, setName] = useState(props.defaults.name);
  const [description, setDescription] = useState(props.defaults.description);
  const [isPublic, setIsPublic] = useState(props.defaults.isPublic);
  useEffect(() => {
    if (props.open) {
      setName(props.defaults.name);
      setDescription(props.defaults.description);
      setIsPublic(props.defaults.isPublic);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open]);
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="bg-card">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="ck-name">名称</Label>
            <Input id="ck-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="例如：3x3 活塞门" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ck-desc">简介（可选）</Label>
            <Textarea id="ck-desc" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="这个电路做什么、怎么用……" />
          </div>
          <div className="flex items-center justify-between rounded-sm border border-border p-3">
            <div>
              <div className="text-sm">公开（任何人可通过链接打开）</div>
              <div className="text-[11px] text-muted-foreground">所有人可见，可克隆</div>
            </div>
            <Switch checked={isPublic} onCheckedChange={setIsPublic} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => props.onOpenChange(false)}>取消</Button>
          <Button disabled={props.pending || !name.trim()} onClick={() => props.onSubmit({ name: name.trim(), description: description.trim(), isPublic })}>
            {props.pending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} 保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams, Link } from "react-router";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/hooks/useAuth";
import { World, keyOf, parseKey, MAX_LAYER, type SimCell, type SimEvent } from "@/game/engine";
import { findExample } from "@/game/examples";
import { CELL, drawCell, drawWorld, type Camera } from "@/game/renderer";
import { BLOCK_DEFS, CATEGORIES, FACING_NAMES, TOOLS, type ToolId } from "@/game/palette";
import { blockIconUrl } from "@/game/icons";
import { playNote } from "@/game/audio";
import type { BlockType, CircuitData, Facing } from "@contracts/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Slider } from "@/components/ui/slider";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  ArrowLeft, BoxSelect, Bug, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Copy, Eraser, Globe, Layers, Loader2,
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

/** 右侧栏宽度：拖拽左边界调整（常驻右侧不变），范围限制 + 本地持久化 */
const SIDE_W_KEY = "redstone-lab:editor-side-width";
const SIDE_W_MIN = 176;
const SIDE_W_MAX = 480;
/** 默认宽度沿用原响应式档位：窄屏 208、≥640px 256 */
const defaultSideWidth = () => (window.innerWidth < 640 ? 208 : 256);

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

  // ---------- 右侧栏宽度：拖拽左边界调整（常驻右侧不变），持久化到本地 ----------
  const [sideWidth, setSideWidth] = useState(() => {
    try {
      const n = Number(localStorage.getItem(SIDE_W_KEY));
      if (Number.isFinite(n) && n > 0) return Math.min(SIDE_W_MAX, Math.max(SIDE_W_MIN, n));
    } catch {
      // 本地存储不可用时用默认宽度
    }
    return defaultSideWidth();
  });
  useEffect(() => {
    try {
      localStorage.setItem(SIDE_W_KEY, String(sideWidth));
    } catch {
      // 忽略持久化失败
    }
  }, [sideWidth]);
  const sideDragCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => sideDragCleanupRef.current?.(), []);
  const onSideDragStart = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    sideDragCleanupRef.current?.();
    const startX = e.clientX;
    const startW = sideWidth;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    const onMove = (ev: PointerEvent) => {
      // 拖左边界：向左拖变宽、向右拖变窄；同时给画布区保留最小宽度
      const maxW = Math.min(SIDE_W_MAX, Math.max(SIDE_W_MIN, window.innerWidth - 320));
      const next = Math.min(maxW, Math.max(SIDE_W_MIN, startW + (startX - ev.clientX)));
      setSideWidth(next);
    };
    const onUp = () => {
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      sideDragCleanupRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    sideDragCleanupRef.current = onUp;
  };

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

  /** 将一份序列化电路数据载入画布，并自动取景、切到元件最多的图层 */
  const loadIntoCanvas = useCallback(
    (data: string) => {
      try {
        worldRef.current = World.fromJSON(JSON.parse(data) as CircuitData);
      } catch {
        worldRef.current = new World();
        toast.error("电路数据损坏，已加载为空画布");
      }
      fitCame
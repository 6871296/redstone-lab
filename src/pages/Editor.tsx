import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bug,
  Camera,
  CircleDot,
  Cloud,
  CloudOff,
  Clock3,
  Copy,
  Cpu,
  Download,
  Eraser,
  Eye,
  FilePlus2,
  FileText,
  Grid3X3,
  Hammer,
  Hand,
  History,
  Home,
  Lamp,
  Layers,
  Loader2,
  MousePointer2,
  Paintbrush,
  Pause,
  Pencil,
  Play,
  Redo2,
  Save,
  Slash,
  Square,
  SquareDashed,
  StepForward,
  Timer,
  Trash2,
  Undo2,
  Upload,
  Workflow,
  X,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useTheme } from "@/components/ThemeProvider";
import type { Circuit, CircuitDoc } from "@shared/circuits";
import {
  createEmptyDoc,
  deserializeCircuit,
  docFromJson,
  serializeCircuit,
} from "@shared/circuits";
import {
  TOOL_IDS,
  createDefaultRegistry,
  ticksToTime,
  type InventoryItem,
  type Signal,
  type ToolId,
} from "@/game/registry";
import {
  autoName,
  blockName,
  ghostSignature,
  inBounds,
  key,
  parseKey,
  validPlacement,
} from "@/game/engine";
import {
  boxSize,
  cloneBoxes,
  emptySelection,
  normalizeBoxes,
  pruneSelectionToCircuit,
  selectionCount,
  selectionContains,
  shiftBoxes,
  structureFromSelection,
} from "@/game/selection";
import type {
  CircuitData,
  Clipboard,
  DebugMode,
  GhostBlock,
  HistoryEntry,
  HoverInfo,
  Pos,
  SelectionState,
  SimStats,
  ToolMode,
} from "@/game/types";
import { createWorld } from "@/game/world";
import { createRenderer } from "@/game/renderer";
import {
  CameraControls,
  type CameraPreset,
  clampPitch,
  computeFrustumSize,
} from "@/game/camera";
import { trpcClient } from "@/lib/trpc";
import { exportImage, exportStructure } from "@/game/exporters";
import { readStructureFile } from "@/game/importers";

const TICK_SECONDS = [4, 2, 1, 0.5, 0.2, 0.1];
const HISTORY_LIMIT = 50;
const LOCAL_KEY = "redstone-lab:editor-autosave";
const STATUS_DOT: Record<Signal, string> = {
  off: "bg-zinc-500",
  weak: "bg-amber-400",
  strong: "bg-red-500",
};
const MODES: Array<{ id: ToolMode; name: string; icon: typeof Hammer }> = [
  { id: "build", name: "建造", icon: Hammer },
  { id: "wire", name: "连线", icon: Pencil },
  { id: "select", name: "选择", icon: SquareDashed },
];
const MODE_HINTS: Record<ToolMode, string> = {
  build: "左键放置方块，Shift+左键预览并自动放置支撑，右键拆除。",
  wire: "左键点击红石类方块切换朝向/档位等状态，右键拆除。",
  select: "左键拖拽框选（点选切换所在平面），Ctrl+左键追加；Enter 保存为结构。",
};
const PRESET_KEYS: Array<{ key: string; preset: CameraPreset }> = [
  { key: "1", preset: "front" },
  { key: "3", preset: "side" },
  { key: "7", preset: "top" },
];
const GHOST_SUPPORT_Y = 32;

interface LocalDraft {
  circuitId: string | null;
  name: string;
  doc: CircuitDoc;
  savedAt: number;
}

type CircuitListItem = Pick<
  Circuit,
  "id" | "name" | "description" | "sizeX" | "sizeY" | "sizeZ" | "updatedAt"
>;

const TOOL_OPTIONS: Array<{ id: ToolId; name: string }> = TOOL_IDS.map((id) => ({
  id,
  name: blockName(id),
}));

interface EditorProps {
  circuitId?: string;
}

export default function Editor({ circuitId: circuitIdProp }: EditorProps = {}) {
  const params = useParams<{ id: string }>();
  const circuitId = circuitIdProp ?? params.id ?? null;
  const navigate = useNavigate();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<ReturnType<typeof createRenderer> | null>(null);
  const worldRef = useRef<ReturnType<typeof createWorld> | null>(null);
  const simWorldRef = useRef<ReturnType<typeof createWorld> | null>(null);
  const simSpeedRef = useRef(2);
  const registryRef = useRef(createDefaultRegistry());
  const undoRef = useRef<HistoryEntry[]>([]);
  const redoRef = useRef<HistoryEntry[]>([]);
  const clipboardRef = useRef<Clipboard | null>(null);
  const selectionRef = useRef<SelectionState>(emptySelection());
  const lastStructureRef = useRef<CircuitDoc | null>(null);
  const hoverRef = useRef<{ x: number; z: number } | null>(null);
  const lastEmitRef = useRef(0);
  const autoSaveTimerRef = useRef<number | null>(null);
  const measureRef = useRef<{ x: number; z: number } | null>(null);
  const measureFromRef = useRef<{ x: number; z: number } | null>(null);
  const structureDragRef = useRef<{
    origin: { x: number; z: number };
    doc: CircuitDoc;
    last: { x: number; z: number };
    moved: boolean;
  } | null>(null);
  const panRef = useRef<{
    pointerId: number;
    button: number;
    startX: number;
    startY: number;
    camX: number;
    camZ: number;
    moved: boolean;
  } | null>(null);
  const orbitRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    theta: number;
    phi: number;
  } | null>(null);
  const gesturesRef = useRef({
    pointers: new Map<number, { x: number; y: number }>(),
    pinchDist: 0,
  });
  const debugRef = useRef<{
    mode: DebugMode;
    breakAt: number;
    log: string[];
  }>({
    mode: "off",
    breakAt: 0,
    log: [],
  });
  const cameraCtlRef = useRef<CameraControls | null>(null);
  const inventoryRef = useRef<InventoryItem[]>([]);
  const toolRef = useRef<ToolId>("wire");
  const modeRef = useRef<ToolMode>("build");
  const layerRef = useRef(0);
  const paintRef = useRef<{
    pointerId: number;
    button: number;
    layer: number;
    visited: Set<string>;
    moved: boolean;
    last: { x: number; z: number } | null;
  } | null>(null);
  const ghostRef = useRef<GhostBlock | null>(null);
  const ghostDyRef = useRef(0);
  const selectDragRef = useRef<{
    pointerId: number;
    start: { x: number; z: number };
    append: boolean;
    moved: boolean;
  } | null>(null);

  const [booted, setBooted] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [tool, setTool] = useState<ToolId>("wire");
  const [mode, setMode] = useState<ToolMode>("build");
  const [layer, setLayer] = useState(0);
  const [gridVisible, setGridVisible] = useState(true);
  const [hoverInfo, setHoverInfo] = useState<HoverInfo>({
    show: false,
    x: 0,
    y: 0,
    z: 0,
    screenX: 0,
    screenY: 0,
    text: "",
  });
  const [measureInfo, setMeasureInfo] = useState<{
    show: boolean;
    x: number;
    y: number;
    screenX: number;
    screenY: number;
    dist: number;
  } | null>(null);
  const [ghostOn, setGhostOn] = useState(false);
  const [selectionInfo, setSelectionInfo] = useState<{
    count: number;
    active: boolean;
  }>({ count: 0, active: false });
  const [hasClipboard, setHasClipboard] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [name, setName] = useState("未命名电路");
  const [nameDraft, setNameDraft] = useState("未命名电路");
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [cloudState, setCloudState] = useState<
    "idle" | "saving" | "saved" | "error"
  >(circuitId ? "idle" : "error");
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [invFilter, setInvFilter] = useState("");
  const [simRunning, setSimRunning] = useState(false);
  const [simTick, setSimTick] = useState(0);
  const [simSpeed, setSimSpeed] = useState(2);
  const [simStats, setSimStats] = useState<SimStats | null>(null);
  const [debugMode, setDebugMode] = useState(false);
  const [debugLog, setDebugLog] = useState<string[]>([]);
  const [breakAt, setBreakAt] = useState(0);
  const [debugState, setDebugState] = useState<DebugMode>("off");
  const [circuits, setCircuits] = useState<CircuitListItem[]>([]);
  const [cloudOk, setCloudOk] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [structuresOpen, setStructuresOpen] = useState(false);
  const [structureSearch, setStructureSearch] = useState("");
  const { theme, setTheme } = useTheme();

  const pushLog = useCallback((line: string) => {
    const t = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    debugRef.current.log.push(`[${t}] ${line}`);
    if (debugRef.current.log.length > 60) debugRef.current.log.shift();
    setDebugLog([...debugRef.current.log]);
  }, []);

  const refreshInventory = useCallback(() => {
    const world = worldRef.current;
    if (!world) return;
    const inv = world.inventory();
    inventoryRef.current = inv;
    setInventory(inv);
  }, []);

  const persistLocal = useCallback(() => {
    const world = worldRef.current;
    if (!world) return;
    try {
      const draft: LocalDraft = {
        circuitId,
        name: world.data.name,
        doc: serializeCircuit(world.data, world.blocks),
        savedAt: Date.now(),
      };
      localStorage.setItem(LOCAL_KEY, JSON.stringify(draft));
      const time = new Date(draft.savedAt).toLocaleTimeString("zh-CN", {
        hour12: false,
      });
      setSavedAt(time);
    } catch {
      // 忽略本地存储异常
    }
  }, [circuitId]);

  const scheduleAutoSave = useCallback(() => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      persistLocal();
      pushLog("自动保存完成");
    }, 3000);
  }, [persistLocal, pushLog]);

  const docFromCircuit = useCallback(
    (data: CircuitData, blocks: Map<string, number>): CircuitDoc => ({
      name: data.name,
      blocks: Array.from(blocks.entries()).map(([blockKey, id]) => {
        const [x, y, z] = blockKey.split(",").map(Number);
        return { x, y, z, id };
      }),
    }),
    [],
  );

  const updateHistoryButtons = useCallback(() => {
    setCanUndo(undoRef.current.length > 0);
    setCanRedo(redoRef.current.length > 0);
  }, []);

  const updateSelectionInfo = useCallback(() => {
    const sel = selectionRef.current;
    const count = selectionCount(sel);
    setSelectionInfo({
      count,
      active: sel.activeBox !== null || sel.boxes.length > 0,
    });
  }, []);

  const setGhost = useCallback((ghost: GhostBlock | null) => {
    ghostRef.current = ghost;
    setGhostOn(ghost !== null);
  }, []);

  const pushUndo = useCallback(
    (entry: HistoryEntry) => {
      undoRef.current.push(entry);
      if (undoRef.current.length > HISTORY_LIMIT) undoRef.current.shift();
      redoRef.current = [];
      updateHistoryButtons();
      scheduleAutoSave();
    },
    [scheduleAutoSave, updateHistoryButtons],
  );

  const refreshGhostValidity = useCallback(() => {
    const ghost = ghostRef.current;
    const world = worldRef.current;
    if (!ghost || !world) return;
    const { ok, reason } = validPlacement(world, registryRef.current, ghost.id, {
      x: ghost.x,
      y: ghost.y,
      z: ghost.z,
    });
    ghost.valid = ok;
    ghost.reason = reason;
    rendererRef.current?.setGhost(
      { ...ghost },
      registryRef.current.get(ghost.id)?.preview,
    );
  }, []);

  const ghostAllowed = useCallback((ghost: GhostBlock): boolean => {
    return ghost.valid || ghost.id === "air";
  }, []);

  const structureOriginValid = useCallback(
    (doc: CircuitDoc, origin: { x: number; z: number }) => {
      const world = worldRef.current;
      if (!world) return false;
      for (const block of doc.blocks) {
        const x = origin.x + block.x;
        const z = origin.z + block.z;
        if (
          !inBounds(world.data, x, block.y, z) ||
          world.getBlock(x, block.y, z) !== 0
        ) {
          return false;
        }
      }
      return true;
    },
    [],
  );

  const refreshStructureGhost = useCallback(() => {
    const ghost = ghostRef.current;
    if (!ghost || ghost.id !== -1) return;
    ghost.valid = structureOriginValid(ghost.doc, { x: ghost.x, z: ghost.z });
    ghost.reason = ghost.valid ? undefined : "与已有方块重叠或越界";
    rendererRef.current?.setGhost({ ...ghost });
  }, [structureOriginValid]);

  const ensureSupport = useCallback(
    (x: number, y: number, z: number, history: HistoryEntry) => {
      const world = worldRef.current;
      if (!world || y <= 0) return;
      const below = world.getBlock(x, y - 1, z);
      if (below === 0) {
        world.setBlock(x, y - 1, z, 1);
        history.changes.push({
          pos: { x, y: y - 1, z },
          from: 0,
          to: 1,
        });
      }
    },
    [],
  );

  const mutate = useCallback(
    (x: number, y: number, z: number, id: number) => {
      const world = worldRef.current;
      if (!world || simRunning) return false;
      if (!inBounds(world.data, x, y, z)) return false;
      if (id !== 0) {
        const { ok, reason } = validPlacement(
          world,
          registryRef.current,
          id,
          { x, y, z },
        );
        if (!ok) {
          if (reason) toast.error(reason);
          return false;
        }
      }
      const history: HistoryEntry = { changes: [] };
      const from = world.getBlock(x, y, z);
      if (!world.setBlock(x, y, z, id)) return false;
      history.changes.push({ pos: { x, y, z }, from, to: id });
      ensureSupport(x, y, z, history);
      pushUndo(history);
      refreshInventory();
      if (selectionRef.current.boxes.length > 0) {
        selectionRef.current = pruneSelectionToCircuit(
          selectionRef.current,
          world,
        );
        rendererRef.current?.setSelection(selectionRef.current);
        updateSelectionInfo();
      }
      refreshGhostValidity();
      return true;
    },
    [
      simRunning,
      ensureSupport,
      pushUndo,
      refreshInventory,
      refreshGhostValidity,
      updateSelectionInfo,
    ],
  );

  const mutateLine = useCallback(
    (
      from: { x: number; z: number },
      to: { x: number; z: number },
      layerY: number,
      id: number,
    ) => {
      const world = worldRef.current;
      if (!world || simRunning) return;
      const points: Array<{ x: number; z: number }> = [];
      const dx = Math.abs(to.x - from.x);
      const dz = Math.abs(to.z - from.z);
      const sx = from.x < to.x ? 1 : -1;
      const sz = from.z < to.z ? 1 : -1;
      let x = from.x;
      let z = from.z;
      let err = dx - dz;
      while (true) {
        points.push({ x, z });
        if (x === to.x && z === to.z) break;
        const e2 = err * 2;
        if (e2 > -dz) {
          err -= dz;
          x += sx;
        }
        if (e2 < dx) {
          err += dx;
          z += sz;
        }
      }
      const history: HistoryEntry = { changes: [] };
      let changed = 0;
      let blocked: string | null = null;
      for (const point of points) {
        if (!inBounds(world.data, point.x, layerY, point.z)) continue;
        if (id !== 0) {
          const { ok, reason } = validPlacement(
            world,
            registryRef.current,
            id,
            { x: point.x, y: layerY, z: point.z },
          );
          if (!ok) {
            blocked = blocked ?? reason ?? "无法放置";
            continue;
          }
        }
        const prev = world.getBlock(point.x, layerY, point.z);
        if (prev === id) continue;
        if (!world.setBlock(point.x, layerY, point.z, id)) continue;
        history.changes.push({
          pos: { x: point.x, y: layerY, z: point.z },
          from: prev,
          to: id,
        });
        ensureSupport(point.x, layerY, point.z, history);
        changed += 1;
      }
      if (changed > 0) {
        pushUndo(history);
        refreshInventory();
        refreshGhostValidity();
      }
      if (blocked && id !== 0) toast.error(blocked);
    },
    [
      simRunning,
      ensureSupport,
      pushUndo,
      refreshInventory,
      refreshGhostValidity,
    ],
  );

  const performUndo = useCallback(() => {
    const world = worldRef.current;
    const entry = undoRef.current.pop();
    if (!world || !entry || simRunning) {
      if (entry) undoRef.current.push(entry);
      return;
    }
    const reverse: HistoryEntry = { changes: [] };
    for (let i = entry.changes.length - 1; i >= 0; i -= 1) {
      const change = entry.changes[i];
      const current = world.getBlock(change.pos.x, change.pos.y, change.pos.z);
      world.setBlock(change.pos.x, change.pos.y, change.pos.z, change.from);
      reverse.changes.push({
        pos: change.pos,
        from: current,
        to: change.from,
      });
    }
    redoRef.current.push(reverse);
    if (redoRef.current.length > HISTORY_LIMIT) redoRef.current.shift();
    updateHistoryButtons();
    refreshInventory();
    if (selectionRef.current.boxes.length > 0) {
      selectionRef.current = pruneSelectionToCircuit(
        selectionRef.current,
        world,
      );
      rendererRef.current?.setSelection(selectionRef.current);
      updateSelectionInfo();
    }
    refreshGhostValidity();
    scheduleAutoSave();
  }, [
    simRunning,
    updateHistoryButtons,
    refreshInventory,
    refreshGhostValidity,
    scheduleAutoSave,
    updateSelectionInfo,
  ]);

  const performRedo = useCallback(() => {
    const world = worldRef.current;
    const entry = redoRef.current.pop();
    if (!world || !entry || simRunning) {
      if (entry) redoRef.current.push(entry);
      return;
    }
    const apply: HistoryEntry = { changes: [] };
    for (let i = entry.changes.length - 1; i >= 0; i -= 1) {
      const change = entry.changes[i];
      const current = world.getBlock(change.pos.x, change.pos.y, change.pos.z);
      world.setBlock(change.pos.x, change.pos.y, change.pos.z, change.to);
      apply.changes.push({ pos: change.pos, from: current, to: change.to });
    }
    undoRef.current.push(apply);
    if (undoRef.current.length > HISTORY_LIMIT) undoRef.current.shift();
    updateHistoryButtons();
    refreshInventory();
    if (selectionRef.current.boxes.length > 0) {
      selectionRef.current = pruneSelectionToCircuit(
        selectionRef.current,
        world,
      );
      rendererRef.current?.setSelection(selectionRef.current);
      updateSelectionInfo();
    }
    refreshGhostValidity();
    scheduleAutoSave();
  }, [
    simRunning,
    updateHistoryButtons,
    refreshInventory,
    refreshGhostValidity,
    scheduleAutoSave,
    updateSelectionInfo,
  ]);

  const clearSelection = useCallback(() => {
    selectionRef.current = emptySelection();
    rendererRef.current?.setSelection(selectionRef.current);
    updateSelectionInfo();
  }, [updateSelectionInfo]);

  const selectAll = useCallback(() => {
    const world = worldRef.current;
    if (!world) return;
    const box = {
      x1: 0,
      y1: 0,
      z1: 0,
      x2: world.data.sizeX - 1,
      y2: world.data.sizeY - 1,
      z2: world.data.sizeZ - 1,
    };
    selectionRef.current = {
      boxes: [box],
      activeBox: null,
      layer: layerRef.current,
    };
    rendererRef.current?.setSelection(selectionRef.current);
    updateSelectionInfo();
    pushLog(`全选 ${selectionCount(selectionRef.current)} 格`);
  }, [pushLog, updateSelectionInfo]);

  const deleteSelection = useCallback(() => {
    const world = worldRef.current;
    const sel = selectionRef.current;
    if (!world || sel.boxes.length === 0 || simRunning) return;
    const history: HistoryEntry = { changes: [] };
    let removed = 0;
    for (const box of sel.boxes) {
      for (let y = box.y1; y <= box.y2; y += 1) {
        for (let z = box.z1; z <= box.z2; z += 1) {
          for (let x = box.x1; x <= box.x2; x += 1) {
            const id = world.getBlock(x, y, z);
            if (id === 0) continue;
            world.setBlock(x, y, z, 0);
            history.changes.push({ pos: { x, y, z }, from: id, to: 0 });
            removed += 1;
          }
        }
      }
    }
    if (removed > 0) {
      pushUndo(history);
      refreshInventory();
      pushLog(`删除选区 ${removed} 个方块`);
    }
    clearSelection();
  }, [
    simRunning,
    pushUndo,
    refreshInventory,
    pushLog,
    clearSelection,
  ]);

  const copySelection = useCallback(
    (cut: boolean) => {
      const world = worldRef.current;
      const sel = selectionRef.current;
      if (!world || sel.boxes.length === 0) return;
      const size = boxSize(sel.boxes);
      if (size.x * size.y * size.z > 200_000) {
        toast.error("选区过大，无法复制");
        return;
      }
      clipboardRef.current = {
        boxes: cloneBoxes(sel.boxes),
        blocks: new Map(),
      };
      const clip = clipboardRef.current;
      let count = 0;
      for (const box of clip.boxes) {
        for (let y = box.y1; y <= box.y2; y += 1) {
          for (let z = box.z1; z <= box.z2; z += 1) {
            for (let x = box.x1; x <= box.x2; x += 1) {
              const id = world.getBlock(x, y, z);
              if (id === 0) continue;
              clip.blocks.set(
                key(x - box.x1, y - box.y1, z - box.z1),
                id,
              );
              count += 1;
            }
          }
        }
      }
      if (count === 0) {
        clipboardRef.current = null;
        setHasClipboard(false);
        toast.info("选区内没有方块");
        return;
      }
      setHasClipboard(true);
      pushLog(`${cut ? "剪切" : "复制"} ${count} 个方块`);
      if (cut) deleteSelection();
    },
    [pushLog, deleteSelection],
  );

  const pasteClipboard = useCallback(
    (anchor: Pos) => {
      const world = worldRef.current;
      const clip = clipboardRef.current;
      if (!world || !clip || simRunning) return;
      const first = clip.boxes[0];
      const dx = anchor.x - first.x1;
      const dy = anchor.y - first.y1;
      const dz = anchor.z - first.z1;
      const history: HistoryEntry = { changes: [] };
      let placed = 0;
      for (const box of clip.boxes) {
        for (const [blockKey, id] of clip.blocks) {
          const [rx, ry, rz] = parseKey(blockKey);
          const x = box.x1 + rx + dx;
          const y = box.y1 + ry + dy;
          const z = box.z1 + rz + dz;
          if (!inBounds(world.data, x, y, z)) continue;
          const { ok } = validPlacement(world, registryRef.current, id, {
            x,
            y,
            z,
          });
          if (!ok) continue;
          const prev = world.getBlock(x, y, z);
          if (prev === id) continue;
          world.setBlock(x, y, z, id);
          history.changes.push({ pos: { x, y, z }, from: prev, to: id });
          ensureSupport(x, y, z, history);
          placed += 1;
        }
      }
      if (placed > 0) {
        pushUndo(history);
        refreshInventory();
        pushLog(`粘贴 ${placed} 个方块`);
      } else {
        toast.info("剪贴板内容无法粘贴到当前位置");
      }
    },
    [
      simRunning,
      ensureSupport,
      pushUndo,
      refreshInventory,
      pushLog,
    ],
  );

  const saveStructure = useCallback(() => {
    const world = worldRef.current;
    const sel = selectionRef.current;
    if (!world || sel.boxes.length === 0) return;
    const doc = structureFromSelection(world, sel);
    if (!doc) {
      toast.info("选区内没有方块可保存");
      return;
    }
    lastStructureRef.current = doc;
    rendererRef.current?.previewStructure(doc);
    setStructuresOpen(true);
    pushLog(`结构预览：${doc.name}（${doc.blocks.length} 方块）`);
  }, [pushLog]);

  const placeStructure = useCallback(
    (doc: CircuitDoc, origin: { x: number; z: number }) => {
      const world = worldRef.current;
      if (!world || simRunning) return false;
      const blocks = [...doc.blocks].sort((a, b) => a.y - b.y);
      const history: HistoryEntry = { changes: [] };
      let placed = 0;
      for (const block of blocks) {
        const x = origin.x + block.x;
        const y = block.y;
        const z = origin.z + block.z;
        if (!inBounds(world.data, x, y, z)) continue;
        if (world.getBlock(x, y, z) !== 0) continue;
        const { ok } = validPlacement(world, registryRef.current, block.id, {
          x,
          y,
          z,
        });
        if (!ok) continue;
        world.setBlock(x, y, z, block.id);
        history.changes.push({ pos: { x, y, z }, from: 0, to: block.id });
        placed += 1;
      }
      if (placed === 0) {
        toast.error("无法在此放置：目标区域被占用或越界");
        return false;
      }
      pushUndo(history);
      refreshInventory();
      pushLog(`放置结构 ${doc.name}（${placed} 方块）`);
      return true;
    },
    [
      simRunning,
      pushUndo,
      refreshInventory,
      pushLog,
    ],
  );

  const placeLine = useCallback(
    (from: { x: number; z: number }, to: { x: number; z: number }) => {
      const world = worldRef.current;
      if (!world || simRunning) return;
      const points: Array<{ x: number; z: number }> = [];
      const dx = Math.abs(to.x - from.x);
      const dz = Math.abs(to.z - from.z);
      const sx = from.x < to.x ? 1 : -1;
      const sz = from.z < to.z ? 1 : -1;
      let x = from.x;
      let z = from.z;
      let err = dx - dz;
      while (true) {
        points.push({ x, z });
        if (x === to.x && z === to.z) break;
        const e2 = err * 2;
        if (e2 > -dz) {
          err -= dz;
          x += sx;
        }
        if (e2 < dx) {
          err += dx;
          z += sz;
        }
      }
      const history: HistoryEntry = { changes: [] };
      let changed = 0;
      for (const point of points) {
        if (!inBounds(world.data, point.x, 0, point.z)) continue;
        const prev = world.getBlock(point.x, 0, point.z);
        if (prev === 2) continue;
        if (!world.setBlock(point.x, 0, point.z, 2)) continue;
        history.changes.push({
          pos: { x: point.x, y: 0, z: point.z },
          from: prev,
          to: 2,
        });
        changed += 1;
      }
      if (changed > 0) {
        pushUndo(history);
        refreshInventory();
        pushLog(`连线 ${changed} 格`);
      }
    },
    [simRunning, pushUndo, refreshInventory, pushLog],
  );

  const pickBlock = useCallback((x: number, y: number, z: number) => {
    const world = worldRef.current;
    if (!world) return;
    const id = world.getBlock(x, y, z);
    if (id === 0) return;
    toolRef.current = id as ToolId;
    setTool(id as ToolId);
    modeRef.current = "build";
    setMode("build");
    pushLog(`选取方块：${blockName(id)}`);
  }, [pushLog]);

  const cycleBlock = useCallback(
    (x: number, y: number, z: number) => {
      const world = worldRef.current;
      if (!world || simRunning) return;
      const id = world.getBlock(x, y, z);
      if (id === 0) return;
      const cycled = world.cycle(x, y, z);
      if (cycled === null) {
        const def = registryRef.current.get(id);
        if (def?.rotatable) toast.info("该方块无其他状态");
        return;
      }
      if (cycled !== id) {
        const history: HistoryEntry = {
          changes: [{ pos: { x, y, z }, from: id, to: cycled }],
        };
        pushUndo(history);
      }
      const def = registryRef.current.get(cycled);
      pushLog(
        `调整 ${blockName(cycled)} → ${def?.describeState(cycled) ?? ""}`,
      );
    },
    [simRunning, pushUndo, pushLog],
  );

  const stopSim = useCallback(
    (silent = false) => {
      const world = worldRef.current;
      const sim = simWorldRef.current;
      if (!world || !sim) return;
      if (simRunning) {
        world.restore(cloneBlocks(sim.blocks));
        refreshInventory();
        if (selectionRef.current.boxes.length > 0) {
          selectionRef.current = pruneSelectionToCircuit(
            selectionRef.current,
            world,
          );
          rendererRef.current?.setSelection(selectionRef.current);
          updateSelectionInfo();
        }
        refreshGhostValidity();
      }
      setSimRunning(false);
      setSimStats(null);
      debugRef.current.mode = "off";
      setDebugState("off");
      if (!silent) pushLog("仿真结束，电路已还原");
    },
    [
      simRunning,
      refreshInventory,
      refreshGhostValidity,
      pushLog,
      updateSelectionInfo,
    ],
  );

  const startSim = useCallback(
    (modeOpt: "run" | "breakpoint" | "step") => {
      const world = worldRef.current;
      if (!world) return;
      if (world.blocks.size === 0) {
        toast.info("画布为空，无法运行仿真");
        return;
      }
      if (!simRunning) {
        const snapshot = cloneBlocks(world.blocks);
        simWorldRef.current = {
          data: world.data,
          blocks: snapshot,
          dirty: new Set(world.dirty),
          inventory: world.inventory,
          getBlock: world.getBlock,
          setBlock: world.setBlock,
          setBlocks: world.setBlocks,
          fill: world.fill,
          restore: world.restore,
          cycle: world.cycle,
        };
        setSimRunning(true);
        setSimTick(0);
      }
      if (modeOpt === "step") {
        debugRef.current.mode = "step";
        setDebugState("step");
      } else if (modeOpt === "breakpoint") {
        debugRef.current.mode = "breakpoint";
        debugRef.current.breakAt = Math.max(0, breakAt);
        setDebugState("breakpoint");
      } else {
        debugRef.current.mode = "off";
        setDebugState("off");
      }
      pushLog(
        modeOpt === "run"
          ? "开始仿真"
          : modeOpt === "step"
            ? "单步调试"
            : `断点调试 @ ${Math.max(0, breakAt)} tick`,
      );
    },
    [simRunning, breakAt, pushLog],
  );

  const stepOnce = useCallback(() => {
    if (!simRunning) {
      startSim("step");
      return;
    }
    debugRef.current.mode = "step";
    setDebugState("step");
  }, [simRunning, startSim]);

  const resumeDebug = useCallback(() => {
    if (!simRunning) return;
    debugRef.current.mode = "off";
    setDebugState("off");
  }, [simRunning]);

  useEffect(() => {
    simSpeedRef.current = simSpeed;
  }, [simSpeed]);

  useEffect(() => {
    toolRef.current = tool;
  }, [tool]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    layerRef.current = layer;
  }, [layer]);

  const switchMode = useCallback(
    (next: ToolMode) => {
      if (modeRef.current === next) return;
      modeRef.current = next;
      setMode(next);
      clearSelection();
      paintRef.current = null;
      structureDragRef.current = null;
      setGhost(null);
      ghostDyRef.current = 0;
      rendererRef.current?.setGhost(null);
    },
    [clearSelection, setGhost],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const viewport = viewportRef.current;
    if (!canvas || !viewport) return;
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    let unmounted = false;

    const boot = async () => {
      try {
        setBootError(null);
        const renderer = createRenderer(canvas);
        if (cancelled) {
          renderer.dispose();
          return;
        }
        rendererRef.current = renderer;
        renderer.setGridVisible(gridVisible);

        let data: CircuitData = {
          name: "未命名电路",
          sizeX: 96,
          sizeY: 32,
          sizeZ: 96,
        };
        let doc: CircuitDoc | null = null;
        let loadedFromCloud = false;

        if (circuitId) {
          try {
            const item = await trpcClient.circuits.get.query({ id: circuitId });
            if (cancelled) return;
            if (item) {
              data = {
                name: item.name,
                sizeX: item.sizeX,
                sizeY: item.sizeY,
                sizeZ: item.sizeZ,
              };
              try {
                doc = deserializeCircuit(item.data);
                data.name = doc.name || item.name;
                loadedFromCloud = true;
                setCloudState("saved");
              } catch {
                doc = null;
                toast.error("云端数据损坏，已使用空画布");
              }
            } else {
              toast.error("未找到该电路，已创建本地草稿");
            }
          } catch {
            if (!cancelled) {
              toast.warning("云端不可用，已切换为本地模式");
              setCloudState("error");
            }
          }
        }

        if (!loadedFromCloud) {
          try {
            const raw = localStorage.getItem(LOCAL_KEY);
            if (raw) {
              const draft = JSON.parse(raw) as LocalDraft;
              const sameCircuit =
                (draft.circuitId ?? null) === (circuitId ?? null);
              if (sameCircuit && draft.doc) {
                const localDoc = docFromJson(draft.doc);
                if (localDoc) {
                  doc = localDoc;
                  data.name = draft.name || localDoc.name || data.name;
                }
              }
            }
          } catch {
            // 忽略损坏的本地草稿
          }
        }

        const world = createWorld(data);
        worldRef.current = world;
        if (doc) {
          try {
            world.loadDoc(doc);
          } catch {
            toast.error("加载电路数据失败，已使用空画布");
          }
        }
        setName(data.name);
        setNameDraft(data.name);

        renderer.buildWorld(
          world.blocks,
          (x, y, z) => registryRef.current.get(x)?.preview,
        );
        renderer.focusWorld(data);

        const camera = new CameraControls(
          { sizeX: data.sizeX, sizeY: data.sizeY, sizeZ: data.sizeZ },
          renderer.camera,
        );
        cameraCtlRef.current = camera;
        const updateFrustum = () => {
          const rect = viewport.getBoundingClientRect();
          const size = computeFrustumSize(rect.width || 1, rect.height || 1);
          camera.setFrustumSize(size);
        };
        updateFrustum();
        const resizeObserver = new ResizeObserver(() => {
          const rect = viewport.getBoundingClientRect();
          renderer.resize(rect.width, rect.height);
          updateFrustum();
        });
        resizeObserver.observe(viewport);

        const inv = world.inventory();
        inventoryRef.current = inv;
        setInventory(inv);

        const renderLoop = () => {
          renderer.render();
        };
        renderer.engine.runRenderLoop(renderLoop);

        const emitHover = (info: HoverInfo) => setHoverInfo(info);
        const emitMeasure = (
          info: {
            show: boolean;
            x: number;
            y: number;
            screenX: number;
            screenY: number;
            dist: number;
          } | null,
        ) => setMeasureInfo(info);

        const hoverFromEvent = (e: PointerEvent | MouseEvent) => {
          const rect = canvas.getBoundingClientRect();
          const px = e.clientX - rect.left;
          const py = e.clientY - rect.top;
          const hit = renderer.pickGround(px, py, layerRef.current);
          if (!hit) {
            hoverRef.current = null;
            emitHover({
              show: false,
              x: 0,
              y: 0,
              z: 0,
              screenX: 0,
              screenY: 0,
              text: "",
            });
            return null;
          }
          hoverRef.current = { x: hit.x, z: hit.z };
          return { ...hit, px, py };
        };

        const describeHover = (x: number, z: number) => {
          const worldNow = worldRef.current;
          if (!worldNow) return "";
          const y = layerRef.current;
          const id = worldNow.getBlock(x, y, z);
          const coord = `(${x}, ${y}, ${z})`;
          if (id === 0) return `空气 ${coord}`;
          const def = registryRef.current.get(id);
          const extra = def?.describeState?.(id);
          return `${blockName(id)}${extra ? `（${extra}）` : ""} ${coord}`;
        };

        const updateGhostAt = (x: number, z: number) => {
          const worldNow = worldRef.current;
          if (!worldNow) return;
          if (modeRef.current !== "build") return;
          const toolNow = toolRef.current;
          if (toolNow === -1) {
            const docLast = lastStructureRef.current;
            if (!docLast) {
              setGhost(null);
              renderer.setGhost(null);
              return;
            }
            const ghost: GhostBlock = {
              id: -1,
              x,
              y: 0,
              z,
              valid: structureOriginValid(docLast, { x, z }),
              doc: docLast,
            };
            ghost.reason = ghost.valid ? undefined : "与已有方块重叠或越界";
            setGhost(ghost);
            renderer.setGhost(ghost);
            return;
          }
          if (toolNow === 0) {
            const ghost: GhostBlock = {
              id: 0,
              x,
              y: layerRef.current,
              z,
              valid: true,
            };
            setGhost(ghost);
            renderer.setGhost(
              ghost,
              registryRef.current.get(0)?.preview,
            );
            return;
          }
          const { ok, reason } = validPlacement(
            worldNow,
            registryRef.current,
            toolNow,
            { x, y: layerRef.current, z },
          );
          const ghost: GhostBlock = {
            id: toolNow,
            x,
            y: layerRef.current,
            z,
            valid: ok,
            reason,
          };
          setGhost(ghost);
          renderer.setGhost(
            ghost,
            registryRef.current.get(toolNow)?.preview,
          );
        };

        const handlePointerDown = (e: PointerEvent) => {
          if (e.pointerType === "touch") {
            gesturesRef.current.pointers.set(e.pointerId, {
              x: e.clientX,
              y: e.clientY,
            });
            if (gesturesRef.current.pointers.size === 2) {
              const pts = [...gesturesRef.current.pointers.values()];
              gesturesRef.current.pinchDist = Math.hypot(
                pts[0].x - pts[1].x,
                pts[0].y - pts[1].y,
              );
            }
            return;
          }
          canvas.setPointerCapture(e.pointerId);
          const hit = hoverFromEvent(e);
          if (e.button === 1 || toolRef.current === ("pan" as ToolId)) {
            panRef.current = {
              pointerId: e.pointerId,
              button: e.button,
              startX: e.clientX,
              startY: e.clientY,
              camX: camera.target.x,
              camZ: camera.target.z,
              moved: false,
            };
            return;
          }
          if (e.button === 2) {
            orbitRef.current = {
              pointerId: e.pointerId,
              startX: e.clientX,
              startY: e.clientY,
              theta: Math.atan2(
                renderer.camera.position.x - camera.target.x,
                renderer.camera.position.z - camera.target.z,
              ),
              phi: Math.acos(
                (renderer.camera.position.y - camera.target.y) /
                  Math.max(
                    1,
                    Math.hypot(
                      renderer.camera.position.x - camera.target.x,
                      renderer.camera.position.y - camera.target.y,
                      renderer.camera.position.z - camera.target.z,
                    ),
                  ),
              ),
            };
            return;
          }
          if (e.button !== 0 || !hit) return;
          const modeNow = modeRef.current;
          const toolNow = toolRef.current;
          if (modeNow === "build") {
            if (toolNow === -1) {
              const docLast = lastStructureRef.current;
              if (!docLast) return;
              structureDragRef.current = {
                origin: { x: hit.x, z: hit.z },
                doc: docLast,
                last: { x: hit.x, z: hit.z },
                moved: false,
              };
              return;
            }
            if (e.shiftKey && toolNow !== 0) {
              const supportY = GHOST_SUPPORT_Y;
              mutate(hit.x, supportY, hit.z, toolNow);
              return;
            }
            const id = toolNow === 0 ? 0 : toolNow;
            mutate(hit.x, layerRef.current, hit.z, id);
            paintRef.current = {
              pointerId: e.pointerId,
              button: e.button,
              layer: layerRef.current,
              visited: new Set([key(hit.x, hit.z, 0)]),
              moved: false,
              last: { x: hit.x, z: hit.z },
            };
            return;
          }
          if (modeNow === "wire") {
            if (toolNow === 0) {
              mutate(hit.x, layerRef.current, hit.z, 0);
              return;
            }
            cycleBlock(hit.x, layerRef.current, hit.z);
            return;
          }
          if (modeNow === "select") {
            selectDragRef.current = {
              pointerId: e.pointerId,
              start: { x: hit.x, z: hit.z },
              append: e.ctrlKey || e.metaKey,
              moved: false,
            };
          }
        };

        const handlePointerMove = (e: PointerEvent) => {
          if (e.pointerType === "touch") {
            const pointers = gesturesRef.current.pointers;
            if (pointers.has(e.pointerId)) {
              pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
              if (pointers.size === 2) {
                const pts = [...pointers.values()];
                const dist = Math.hypot(
                  pts[0].x - pts[1].x,
                  pts[0].y - pts[1].y,
                );
                if (gesturesRef.current.pinchDist > 0) {
                  const scale = gesturesRef.current.pinchDist / dist;
                  camera.zoomBy(scale);
                }
                gesturesRef.current.pinchDist = dist;
              }
            }
            return;
          }
          const hit = hoverFromEvent(e);
          if (panRef.current && panRef.current.pointerId === e.pointerId) {
            const dx = e.clientX - panRef.current.startX;
            const dy = e.clientY - panRef.current.startY;
            if (Math.abs(dx) + Math.abs(dy) > 2) panRef.current.moved = true;
            const scale = camera.frustumSize / 600;
            camera.setTarget(
              panRef.current.camX - dx * scale,
              panRef.current.camZ - dy * scale,
            );
            return;
          }
          if (orbitRef.current && orbitRef.current.pointerId === e.pointerId) {
            const dx = e.clientX - orbitRef.current.startX;
            const dy = e.clientY - orbitRef.current.startY;
            const theta = orbitRef.current.theta - dx * 0.006;
            const phi = clampPitch(orbitRef.current.phi - dy * 0.006);
            camera.setOrbit(theta, phi);
            return;
          }
          if (!hit) return;
          const now = performance.now();
          if (now - lastEmitRef.current > 50) {
            lastEmitRef.current = now;
            const rect = canvas.getBoundingClientRect();
            emitHover({
              show: true,
              x: hit.x,
              y: layerRef.current,
              z: hit.z,
              screenX: e.clientX - rect.left,
              screenY: e.clientY - rect.top,
              text: describeHover(hit.x, hit.z),
            });
            if (measureFromRef.current) {
              const dist =
                Math.abs(hit.x - measureFromRef.current.x) +
                Math.abs(hit.z - measureFromRef.current.z);
              emitMeasure({
                show: true,
                x: hit.x,
                y: layerRef.current,
                screenX: e.clientX - rect.left,
                screenY: e.clientY - rect.top,
                dist,
              });
            }
          }
          if (modeRef.current === "build") {
            updateGhostAt(hit.x, hit.z);
            const paint = paintRef.current;
            if (paint && paint.pointerId === e.pointerId) {
              const id = paint.button === 2 ? 0 : toolRef.current;
              const targetId = id === -1 ? 0 : id;
              const cur = { x: hit.x, z: hit.z };
              if (paint.last && (paint.last.x !== cur.x || paint.last.z !== cur.z)) {
                paint.moved = true;
                mutateLine(paint.last, cur, paint.layer, targetId);
                paint.last = cur;
              }
            }
            const drag = structureDragRef.current;
            if (drag) {
              if (drag.last.x !== hit.x || drag.last.z !== hit.z) {
                drag.moved = true;
                drag.last = { x: hit.x, z: hit.z };
                const ghost = ghostRef.current;
                if (ghost && ghost.id === -1) {
                  ghost.x = hit.x;
                  ghost.z = hit.z;
                  refreshStructureGhost();
                }
              }
            }
            return;
          }
          if (modeRef.current === "select") {
            const drag = selectDragRef.current;
            if (drag && drag.pointerId === e.pointerId) {
              if (drag.start.x !== hit.x || drag.start.z !== hit.z) {
                drag.moved = true;
                const box = normalizeBoxes(
                  drag.start.x,
                  layerRef.current,
                  drag.start.z,
                  hit.x,
                  layerRef.current,
                  hit.z,
                );
                if (drag.append) {
                  selectionRef.current = {
                    boxes: [...selectionRef.current.boxes.filter(Boolean), box],
                    activeBox: box,
                    layer: layerRef.current,
                  };
                } else {
                  selectionRef.current = {
                    boxes: [box],
                    activeBox: box,
                    layer: layerRef.current,
                  };
                }
                renderer.setSelection(selectionRef.current);
                updateSelectionInfo();
              }
            }
          }
        };

        const handlePointerUp = (e: PointerEvent) => {
          if (e.pointerType === "touch") {
            gesturesRef.current.pointers.delete(e.pointerId);
            if (gesturesRef.current.pointers.size < 2) {
              gesturesRef.current.pinchDist = 0;
            }
            return;
          }
          try {
            canvas.releasePointerCapture(e.pointerId);
          } catch {
            // ignore
          }
          if (panRef.current && panRef.current.pointerId === e.pointerId) {
            panRef.current = null;
            return;
          }
          if (orbitRef.current && orbitRef.current.pointerId === e.pointerId) {
            orbitRef.current = null;
            return;
          }
          const paint = paintRef.current;
          if (paint && paint.pointerId === e.pointerId) {
            paintRef.current = null;
            return;
          }
          const drag = structureDragRef.current;
          if (drag) {
            structureDragRef.current = null;
            if (drag.moved) {
              placeStructure(drag.doc, drag.last);
              setGhost(null);
              renderer.setGhost(null);
            }
            return;
          }
          const sel = selectDragRef.current;
          if (sel && sel.pointerId === e.pointerId) {
            selectDragRef.current = null;
            if (!sel.moved) {
              const hit = hoverFromEvent(e);
              if (hit) {
                if (!sel.append) {
                  const exists = selectionRef.current.boxes.some((box) =>
                    selectionContains(box, hit.x, layerRef.current, hit.z),
                  );
                  if (exists) {
                    clearSelection();
                  } else {
                    const box = normalizeBoxes(
                      hit.x,
                      layerRef.current,
                      hit.z,
                      hit.x,
                      layerRef.current,
                      hit.z,
                    );
                    selectionRef.current = {
                      boxes: [box],
                      activeBox: box,
                      layer: layerRef.current,
                    };
                    renderer.setSelection(selectionRef.current);
                    updateSelectionInfo();
                  }
                } else {
                  const box = normalizeBoxes(
                    hit.x,
                    layerRef.current,
                    hit.z,
                    hit.x,
                    layerRef.current,
                    hit.z,
                  );
                  selectionRef.current = {
                    boxes: [...selectionRef.current.boxes, box],
                    activeBox: box,
                    layer: layerRef.current,
                  };
                  renderer.setSelection(selectionRef.current);
                  updateSelectionInfo();
                }
              }
            }
          }
        };

        const handleWheel = (e: WheelEvent) => {
          e.preventDefault();
          if (e.ctrlKey || e.metaKey) {
            setLayer((prev) => {
              const next = prev + (e.deltaY < 0 ? 1 : -1);
              return Math.min(data.sizeY - 1, Math.max(0, next));
            });
            return;
          }
          camera.zoomBy(e.deltaY > 0 ? 1.12 : 0.89);
        };

        const handleContextMenu = (e: MouseEvent) => e.preventDefault();

        const handleDoubleClick = (e: MouseEvent) => {
          const hit = hoverFromEvent(e);
          if (!hit) return;
          pickBlock(hit.x, layerRef.current, hit.z);
        };

        canvas.addEventListener("pointerdown", handlePointerDown);
        canvas.addEventListener("pointermove", handlePointerMove);
        canvas.addEventListener("pointerup", handlePointerUp);
        canvas.addEventListener("pointercancel", handlePointerUp);
        canvas.addEventListener("wheel", handleWheel, { passive: false });
        canvas.addEventListener("contextmenu", handleContextMenu);
        canvas.addEventListener("dblclick", handleDoubleClick);

        const keyHandler = (e: KeyboardEvent) => {
          const target = e.target as HTMLElement | null;
          if (
            target &&
            (target.tagName === "INPUT" ||
              target.tagName === "TEXTAREA" ||
              target.isContentEditable)
          ) {
            return;
          }
          const keyName = e.key.toLowerCase();
          if ((e.ctrlKey || e.metaKey) && keyName === "z") {
            e.preventDefault();
            if (e.shiftKey) {
              performRedo();
            } else {
              performUndo();
            }
            return;
          }
          if ((e.ctrlKey || e.metaKey) && keyName === "y") {
            e.preventDefault();
            performRedo();
            return;
          }
          if ((e.ctrlKey || e.metaKey) && keyName === "a") {
            e.preventDefault();
            selectAll();
            return;
          }
          if ((e.ctrlKey || e.metaKey) && keyName === "c") {
            e.preventDefault();
            copySelection(false);
            return;
          }
          if ((e.ctrlKey || e.metaKey) && keyName === "x") {
            e.preventDefault();
            copySelection(true);
            return;
          }
          if ((e.ctrlKey || e.metaKey) && keyName === "v") {
            e.preventDefault();
            const hover = hoverRef.current;
            if (hover) pasteClipboard({ x: hover.x, y: layerRef.current, z: hover.z });
            return;
          }
          if (keyName === "delete" || keyName === "backspace") {
            e.preventDefault();
            deleteSelection();
            return;
          }
          if (keyName === "enter") {
            e.preventDefault();
            saveStructure();
            return;
          }
          if (keyName === "escape") {
            clearSelection();
            setGhost(null);
            ghostDyRef.current = 0;
            renderer.setGhost(null);
            return;
          }
          if (keyName === "b") {
            switchMode("build");
            return;
          }
          if (keyName === "w") {
            switchMode("wire");
            return;
          }
          if (keyName === "v" && !e.ctrlKey && !e.metaKey) {
            switchMode("select");
            return;
          }
          if (keyName === "g") {
            setGridVisible((prev) => {
              const next = !prev;
              renderer.setGridVisible(next);
              return next;
            });
            return;
          }
          if (keyName === "m") {
            measureRef.current = measureRef.current ? null : { x: 0, z: 0 };
            measureFromRef.current = hoverRef.current;
            if (!measureRef.current) setMeasureInfo(null);
            return;
          }
          if (keyName === " ") {
            e.preventDefault();
            if (simRunning) {
              stopSim();
            } else {
              startSim("run");
            }
            return;
          }
          const preset = PRESET_KEYS.find((p) => p.key === keyName);
          if (preset) {
            camera.applyPreset(preset.preset);
            return;
          }
          if (keyName === "pageup") {
            setLayer((prev) => Math.min(data.sizeY - 1, prev + 1));
            return;
          }
          if (keyName === "pagedown") {
            setLayer((prev) => Math.max(0, prev - 1));
          }
        };
        window.addEventListener("keydown", keyHandler);

        const cloudRefresh = async () => {
          try {
            const list = await trpcClient.circuits.list.query();
            if (!cancelled) {
              setCircuits(list);
              setCloudOk(true);
            }
          } catch {
            if (!cancelled) setCloudOk(false);
          }
        };
        void cloudRefresh();

        cleanup = () => {
          window.removeEventListener("keydown", keyHandler);
          canvas.removeEventListener("pointerdown", handlePointerDown);
          canvas.removeEventListener("pointermove", handlePointerMove);
          canvas.removeEventListener("pointerup", handlePointerUp);
          canvas.removeEventListener("pointercancel", handlePointerUp);
          canvas.removeEventListener("wheel", handleWheel);
          canvas.removeEventListener("contextmenu", handleContextMenu);
          canvas.removeEventListener("dblclick", handleDoubleClick);
          resizeObserver.disconnect();
          renderer.engine.stopRenderLoop();
          renderer.dispose();
          rendererRef.current = null;
          worldRef.current = null;
          simWorldRef.current = null;
          cameraCtlRef.current = null;
        };

        if (!cancelled) setBooted(true);
      } catch (err) {
        if (!cancelled) {
          setBootError(err instanceof Error ? err.message : "初始化失败");
        }
      }
    };

    void boot();

    return () => {
      cancelled = true;
      if (unmounted) return;
      unmounted = true;
      cleanup?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [circuitId]);

  useEffect(() => {
    rendererRef.current?.setGridVisible(gridVisible);
  }, [gridVisible]);

  useEffect(() => {
    rendererRef.current?.setLayer(layer);
    const ghost = ghostRef.current;
    if (ghost) {
      ghost.y = ghost.id === -1 ? 0 : layer;
      if (ghost.id === -1) {
        refreshStructureGhost();
      } else {
        refreshGhostValidity();
      }
    }
    setHoverInfo((prev) => ({ ...prev, show: false }));
  }, [layer, refreshGhostValidity, refreshStructureGhost]);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (!simRunning) return;
      const world = worldRef.current;
      if (!world) return;
      const speed = TICK_SECONDS[simSpeedRef.current] ?? 0.5;
      world.tick();
      setSimTick((prev) => prev + 1);
      const stats = world.stats();
      setSimStats(stats);
      const dbg = debugRef.current;
      if (dbg.mode === "breakpoint" && stats.tick >= dbg.breakAt) {
        dbg.mode = "off";
        setDebugState("off");
        pushLog(`命中断点 @ tick ${stats.tick}`);
        toast.info(`已暂停在 tick ${stats.tick}`);
      }
    }, Math.max(30, (TICK_SECONDS[simSpeed] ?? 0.5) * 1000));
    return () => window.clearInterval(id);
  }, [simRunning, simSpeed, pushLog]);

  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, []);

  const filteredInventory = useMemo(() => {
    if (!invFilter.trim()) return inventory;
    const q = invFilter.trim().toLowerCase();
    return inventory.filter((item) => {
      const nameNow = blockName(item.id).toLowerCase();
      return nameNow.includes(q) || String(item.id).includes(q);
    });
  }, [inventory, invFilter]);

  const filteredStructures = useMemo(() => {
    if (!structureSearch.trim()) return circuits;
    const q = structureSearch.trim().toLowerCase();
    return circuits.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        (item.description ?? "").toLowerCase().includes(q),
    );
  }, [circuits, structureSearch]);

  const simContent = (
    <div className="space-y-5">
      <section className="space-y-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Play className="h-4 w-4 text-emerald-400" /> 仿真控制
        </h3>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => (simRunning ? stopSim() : startSim("run"))}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-md border px-2 py-2 text-xs font-medium transition-colors",
              simRunning
                ? "border-red-500/40 bg-red-500/15 text-red-300 hover:bg-red-500/25"
                : "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25",
            )}
          >
            {simRunning ? (
              <>
                <Square className="h-3.5 w-3.5" /> 停止
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" /> 运行
              </>
            )}
          </button>
          <button
            type="button"
            onClick={stepOnce}
            className="flex items-center justify-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted"
          >
            <StepForward className="h-3.5 w-3.5" /> 单步
          </button>
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1">
              <Clock3 className="h-3 w-3" /> 速度
            </span>
            <span>{TICK_SECONDS[simSpeed]}s / tick</span>
          </div>
          <input
            type="range"
            min={0}
            max={TICK_SECONDS.length - 1}
            value={simSpeed}
            onChange={(e) => setSimSpeed(Number(e.target.value))}
            className="w-full accent-red-500"
          />
        </div>
        <div className="rounded-md border border-border bg-muted/30 p-2 text-[11px] text-muted-foreground">
          {simRunning ? (
            <>
              <p>
                Tick <span className="font-mono text-foreground">{simTick}</span>
                {" · "}
                {ticksToTime(simTick)}
              </p>
              {simStats && (
                <p className="mt-1">
                  活动 {simStats.active} · 变更 {simStats.changed}
                </p>
              )}
            </>
          ) : (
            <p>运行仿真可实时观察信号传播与器件状态。</p>
          )}
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Bug className="h-4 w-4 text-amber-400" /> 调试
        </h3>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setDebugMode((v) => !v)}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-md border px-2 py-2 text-xs font-medium transition-colors",
              debugMode
                ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                : "border-border bg-muted/40 text-muted-foreground hover:bg-muted",
            )}
          >
            <Bug className="h-3.5 w-3.5" /> 调试模式
          </button>
          <button
            type="button"
            onClick={resumeDebug}
            disabled={debugState === "off"}
            className="flex items-center justify-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted disabled:opacity-40"
          >
            <Play className="h-3.5 w-3.5" /> 继续
          </button>
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1">
              <Timer className="h-3 w-3" /> 断点 tick
            </span>
          </div>
          <input
            type="number"
            min={0}
            value={breakAt}
            onChange={(e) => setBreakAt(Math.max(0, Number(e.target.value) || 0))}
            className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs outline-none focus:border-red-500/60"
          />
        </div>
        <button
          type="button"
          onClick={() => startSim("breakpoint")}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted"
        >
          <Zap className="h-3.5 w-3.5" /> 运行到断点
        </button>
      </section>

      <section className="space-y-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Cpu className="h-4 w-4 text-sky-400" /> 方块清单
        </h3>
        <input
          type="text"
          value={invFilter}
          onChange={(e) => setInvFilter(e.target.value)}
          placeholder="搜索方块…"
          className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs outline-none placeholder:text-muted-foreground/60 focus:border-red-500/60"
        />
        <div className="max-h-48 space-y-1 overflow-y-auto pr-1">
          {filteredInventory.length === 0 ? (
            <p className="py-3 text-center text-[11px] text-muted-foreground">
              暂无方块
            </p>
          ) : (
            filteredInventory.map((item) => {
              const def = registryRef.current.get(item.id);
              const sig: Signal = def?.signal ?? "off";
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-2 rounded-md border border-border/60 bg-muted/20 px-2 py-1.5 text-xs"
                >
                  <span
                    className={cn(
                      "h-2 w-2 shrink-0 rounded-full",
                      STATUS_DOT[sig],
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {blockName(item.id)}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                    ×{item.count}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </section>

      {debugMode && (
        <section className="space-y-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <FileText className="h-4 w-4 text-violet-400" /> 调试日志
          </h3>
          <div className="max-h-40 space-y-0.5 overflow-y-auto rounded-md border border-border bg-muted/20 p-2 font-mono text-[10px] text-muted-foreground">
            {debugLog.length === 0 ? (
              <p className="py-2 text-center">暂无日志</p>
            ) : (
              debugLog.map((line, i) => <p key={i}>{line}</p>)
            )}
          </div>
        </section>
      )}
    </div>
  );

  const selCount = selectionInfo.count;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background text-foreground">
      {/* 顶栏 */}
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-card px-2 sm:gap-3 sm:px-4">
        <button
          type="button"
          onClick={() => navigate("/")}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          title="返回首页"
        >
          <Home className="h-4 w-4" />
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Workflow className="h-4 w-4 shrink-0 text-red-500" />
          <input
            type="text"
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={() => {
              const next = nameDraft.trim() || "未命名电路";
              setNameDraft(next);
              setName(next);
              const world = worldRef.current;
              if (world) {
                world.data.name = next;
                scheduleAutoSave();
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
            className="min-w-0 flex-1 rounded-md bg-transparent px-1 py-0.5 text-sm font-medium outline-none transition-colors hover:bg-muted/60 focus:bg-muted/60 sm:max-w-xs"
          />
          {savedAt && (
            <span className="hidden shrink-0 text-[11px] text-muted-foreground md:inline">
              已自动保存 {savedAt}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span
            className={cn(
              "mr-1 hidden items-center gap-1 text-[11px] sm:flex",
              cloudState === "saved"
                ? "text-emerald-400"
                : cloudState === "saving"
                  ? "text-amber-400"
                  : "text-muted-foreground",
            )}
            title={
              cloudState === "saved"
                ? "已连接云端"
                : cloudState === "saving"
                  ? "正在保存"
                  : "本地模式"
            }
          >
            {cloudState === "saved" ? (
              <Cloud className="h-3.5 w-3.5" />
            ) : (
              <CloudOff className="h-3.5 w-3.5" />
            )}
          </span>
          <button
            type="button"
            onClick={performUndo}
            disabled={!canUndo}
            className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-30"
            title="撤销 (Ctrl+Z)"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={performRedo}
            disabled={!canRedo}
            className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-30"
            title="重做 (Ctrl+Y)"
          >
            <Redo2 className="h-4 w-4" />
          </button>
          <div className="mx-1 h-5 w-px bg-border" />
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title="版本历史"
          >
            <History className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setStructuresOpen(true)}
            className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title="我的结构"
          >
            <Layers className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              const world = worldRef.current;
              if (!world) return;
              const doc = docFromCircuit(world.data, world.blocks);
              exportStructure(doc, `${name || "电路"}.json`);
              pushLog("已导出结构文件");
            }}
            className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title="导出结构"
          >
            <Download className="h-4 w-4" />
          </button>
          <label
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title="导入结构"
          >
            <Upload className="h-4 w-4" />
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                try {
                  const doc = await readStructureFile(file);
                  lastStructureRef.current = doc;
                  rendererRef.current?.previewStructure(doc);
                  toast.success(`已导入结构 ${doc.name}`);
                } catch (err) {
                  toast.error(
                    err instanceof Error ? err.message : "导入失败",
                  );
                }
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => {
              const renderer = rendererRef.current;
              if (!renderer) return;
              exportImage(renderer.engine, renderer.scene, name || "电路");
              pushLog("已导出截图");
            }}
            className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title="导出截图"
          >
            <Camera className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              const next = theme === "dark" ? "light" : "dark";
              setTheme(next);
            }}
            className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title="切换主题"
          >
            <Eye className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={async () => {
              const world = worldRef.current;
              if (!world) return;
              setSaving(true);
              setCloudState("saving");
              try {
                const doc = docFromCircuit(world.data, world.blocks);
                doc.name = name;
                const payload = serializeCircuit(world.data, world.blocks);
                payload.name = name;
                if (circuitId) {
                  await trpcClient.circuits.update.mutate({
                    id: circuitId,
                    name,
                    data: payload,
                  });
                } else {
                  const created = await trpcClient.circuits.create.mutate({
                    name,
                    description: "",
                    sizeX: world.data.sizeX,
                    sizeY: world.data.sizeY,
                    sizeZ: world.data.sizeZ,
                    data: payload,
                  });
                  if (created?.id) {
                    navigate(`/editor/${created.id}`, { replace: true });
                  }
                }
                setCloudState("saved");
                pushLog("已保存到云端");
                toast.success("保存成功");
              } catch {
                setCloudState("error");
                persistLocal();
                toast.warning("云端保存失败，已保存到本地");
              } finally {
                setSaving(false);
              }
            }}
            className="ml-1 flex h-8 items-center gap-1.5 rounded-md bg-red-600 px-3 text-xs font-medium text-white transition-colors hover:bg-red-500 disabled:opacity-50"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">保存</span>
          </button>
        </div>
      </header>

      {/* 调试顶栏 */}
      {debugMode && (
        <div className="flex h-9 shrink-0 items-center gap-3 border-b border-amber-500/30 bg-amber-500/10 px-3 text-[11px] text-amber-200">
          <span className="flex items-center gap-1 font-medium">
            <Bug className="h-3.5 w-3.5" /> 调试模式
          </span>
          <span>
            状态：
            {debugState === "off"
              ? "运行中"
              : debugState === "step"
                ? "单步"
                : `断点 @ ${debugRef.current.breakAt}`}
          </span>
          <span className="text-amber-200/70">
            编辑已锁定，退出调试模式后继续编辑
          </span>
          <button
            type="button"
            onClick={() => setDebugMode(false)}
            className="ml-auto flex items-center gap-1 rounded-md border border-amber-500/40 px-2 py-0.5 transition-colors hover:bg-amber-500/20"
          >
            <X className="h-3 w-3" /> 退出
          </button>
        </div>
      )}

      {/* 主体 */}
      <div className="flex min-h-0 flex-1">
        {/* 左侧工具栏 */}
        <aside className="flex w-12 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-border bg-card py-2">
          {MODES.map((m) => {
            const Icon = m.icon;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => switchMode(m.id)}
                className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-md transition-colors",
                  mode === m.id
                    ? "bg-red-600 text-white"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
                title={`${m.name}模式`}
              >
                <Icon className="h-4 w-4" />
              </button>
            );
          })}
          <div className="my-1 h-px w-6 bg-border" />
          {TOOL_OPTIONS.map((t) => {
            const active = tool === t.id && mode === "build";
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTool(t.id);
                  if (mode !== "build") switchMode("build");
                }}
                className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-md text-[10px] transition-colors",
                  active
                    ? "bg-red-600/90 text-white"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
                title={t.name}
              >
                {t.id === 0 ? (
                  <Eraser className="h-4 w-4" />
                ) : t.id === 1 ? (
                  <Square className="h-4 w-4" />
                ) : t.id === 2 ? (
                  <Slash className="h-4 w-4" />
                ) : t.id === 3 ? (
                  <Zap className="h-4 w-4" />
                ) : t.id === 4 ? (
                  <Lamp className="h-4 w-4" />
                ) : t.id === 5 ? (
                  <CircleDot className="h-4 w-4" />
                ) : (
                  <Grid3X3 className="h-4 w-4" />
                )}
              </button>
            );
          })}
          <div className="my-1 h-px w-6 bg-border" />
          <button
            type="button"
            onClick={() => {
              setGridVisible((prev) => {
                const next = !prev;
                rendererRef.current?.setGridVisible(next);
                return next;
              });
            }}
            className={cn(
              "flex h-9 w-9 items-center justify-center rounded-md transition-colors",
              gridVisible
                ? "text-foreground"
                : "text-muted-foreground/50 hover:bg-muted",
            )}
            title="切换网格 (G)"
          >
            <Grid3X3 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              measureRef.current = measureRef.current ? null : { x: 0, z: 0 };
              measureFromRef.current = hoverRef.current;
              if (!measureRef.current) setMeasureInfo(null);
            }}
            className={cn(
              "flex h-9 w-9 items-center justify-center rounded-md transition-colors",
              measureInfo?.show
                ? "bg-sky-600 text-white"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
            title="测量 (M)"
          >
            <ArrowRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setTool(-1 as ToolId);
              if (mode !== "build") switchMode("build");
              if (!lastStructureRef.current) {
                toast.info("尚无最近结构，可先从选区保存或导入");
              }
            }}
            className={cn(
              "flex h-9 w-9 items-center justify-center rounded-md transition-colors",
              tool === (-1 as ToolId)
                ? "bg-violet-600 text-white"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
            title="放置最近结构"
          >
            <Copy className="h-4 w-4" />
          </button>
          <div className="mt-auto flex flex-col items-center gap-1">
            <button
              type="button"
              onClick={() =>
                setLayer((prev) =>
                  Math.min((worldRef.current?.data.sizeY ?? 32) - 1, prev + 1),
                )
              }
              className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              title="上一层 (PageUp)"
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
            <span className="font-mono text-[10px] text-muted-foreground">
              Y{layer}
            </span>
            <button
              type="button"
              onClick={() => setLayer((prev) => Math.max(0, prev - 1))}
              className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              title="下一层 (PageDown)"
            >
              <ArrowDown className="h-3.5 w-3.5" />
            </button>
          </div>
        </aside>

        {/* 画布区域 */}
        <div ref={viewportRef} className="relative min-w-0 flex-1">
          {bootError ? (
            <div className="flex h-full items-center justify-center">
              <div className="max-w-sm rounded-lg border border-red-500/40 bg-red-500/10 p-6 text-center">
                <p className="mb-2 text-sm font-medium text-red-300">
                  初始化失败
                </p>
                <p className="text-xs text-muted-foreground">{bootError}</p>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="mt-4 rounded-md bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-500"
                >
                  重新加载
                </button>
              </div>
            </div>
          ) : (
            <>
              <canvas ref={canvasRef} className="block h-full w-full touch-none" />
              {!booted && (
                <div className="absolute inset-0 flex items-center justify-center bg-background/80">
                  <div className="flex flex-col items-center gap-3">
                    <Loader2 className="h-8 w-8 animate-spin text-red-500" />
                    <p className="text-sm text-muted-foreground">
                      正在初始化编辑器…
                    </p>
                  </div>
                </div>
              )}
              {/* 悬浮信息 */}
              {hoverInfo.show && (
                <div
                  className="pointer-events-none absolute z-10 rounded-md border border-border bg-card/95 px-2 py-1 text-[11px] shadow-lg backdrop-blur"
                  style={{
                    left: Math.min(hoverInfo.screenX + 12, window.innerWidth - 180),
                    top: Math.max(hoverInfo.screenY - 28, 4),
                  }}
                >
                  {hoverInfo.text}
                </div>
              )}
              {measureInfo?.show && (
                <div
                  className="pointer-events-none absolute z-10 rounded-md border border-sky-500/50 bg-sky-500/15 px-2 py-1 text-[11px] text-sky-200 shadow-lg backdrop-blur"
                  style={{
                    left: measureInfo.screenX + 12,
                    top: measureInfo.screenY - 28,
                  }}
                >
                  距离 {measureInfo.dist} 格
                </div>
              )}
              {/* 模式提示 */}
              <div className="pointer-events-none absolute left-3 top-3 z-10 max-w-[70%] rounded-md border border-border bg-card/90 px-2.5 py-1.5 text-[11px] text-muted-foreground shadow backdrop-blur">
                <span className="mr-1.5 font-medium text-foreground">
                  {MODES.find((m) => m.id === mode)?.name}
                </span>
                {MODE_HINTS[mode]}
              </div>
              {/* 相机预设 */}
              <div className="absolute right-3 top-3 z-10 flex gap-1">
                {PRESET_KEYS.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => cameraCtlRef.current?.applyPreset(p.preset)}
                    className="flex h-7 w-7 items-center justify-center rounded-md border border-border bg-card/90 text-[10px] font-medium text-muted-foreground shadow backdrop-blur transition-colors hover:bg-muted hover:text-foreground"
                    title={`视角 ${p.preset} (${p.key})`}
                  >
                    {p.preset === "front"
                      ? "前"
                      : p.preset === "side"
                        ? "侧"
                        : "顶"}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    const world = worldRef.current;
                    if (world) rendererRef.current?.focusWorld(world.data);
                  }}
                  className="flex h-7 items-center justify-center rounded-md border border-border bg-card/90 px-2 text-[10px] font-medium text-muted-foreground shadow backdrop-blur transition-colors hover:bg-muted hover:text-foreground"
                  title="重置视角"
                >
                  重置
                </button>
              </div>
              {/* 底部状态条 */}
              <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex items-center gap-2 rounded-md border border-border bg-card/90 px-2.5 py-1.5 text-[11px] text-muted-foreground shadow backdrop-blur">
                <span className="flex items-center gap-1">
                  <MousePointer2 className="h-3 w-3" />
                  {hoverRef.current
                    ? `(${hoverRef.current.x}, ${layer}, ${hoverRef.current.z})`
                    : "—"}
                </span>
                {selCount > 0 && (
                  <span className="flex items-center gap-1 text-sky-300">
                    <SquareDashed className="h-3 w-3" /> 已选 {selCount}
                  </span>
                )}
                {hasClipboard && (
                  <span className="flex items-center gap-1 text-violet-300">
                    <Copy className="h-3 w-3" /> 剪贴板
                  </span>
                )}
                {simRunning && (
                  <span className="flex items-center gap-1 text-emerald-300">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                    仿真中
                  </span>
                )}
              </div>
              {/* 选区操作浮条 */}
              {selCount > 0 && (
                <div className="pointer-events-none absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-md border border-border bg-card/95 px-1.5 py-1 shadow-lg backdrop-blur">
                  <button
                    type="button"
                    onClick={() => copySelection(false)}
                    className="pointer-events-auto flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <Copy className="h-3 w-3" /> 复制
                  </button>
                  <button
                    type="button"
                    onClick={() => copySelection(true)}
                    className="pointer-events-auto flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <Slash className="h-3 w-3" /> 剪切
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const hover = hoverRef.current;
                      if (hover)
                        pasteClipboard({
                          x: hover.x,
                          y: layer,
                          z: hover.z,
                        });
                    }}
                    disabled={!hasClipboard}
                    className="pointer-events-auto flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                  >
                    <Paintbrush className="h-3 w-3" /> 粘贴
                  </button>
                  <button
                    type="button"
                    onClick={saveStructure}
                    className="pointer-events-auto flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <FilePlus2 className="h-3 w-3" /> 存为结构
                  </button>
                  <button
                    type="button"
                    onClick={deleteSelection}
                    className="pointer-events-auto flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-red-300 transition-colors hover:bg-red-500/15"
                  >
                    <Trash2 className="h-3 w-3" /> 删除
                  </button>
                  <button
                    type="button"
                    onClick={clearSelection}
                    className="pointer-events-auto flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}
              {/* 幽灵预览提示 */}
              {ghostOn && (
                <div className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-md border border-border bg-card/95 px-2.5 py-1 text-[11px] text-muted-foreground shadow-lg backdrop-blur">
                  {ghostRef.current?.valid
                    ? ghostRef.current.id === -1
                      ? "点击放置结构，拖动调整位置"
                      : "点击放置，Shift+点击高空放置"
                    : (ghostRef.current?.reason ?? "无法放置")}
                </div>
              )}
            </>
          )}
        </div>

        {/* 右侧控制：常驻右侧，任何屏幕宽度都不收起、不折叠为底栏；仅调试模式收起（控件移到顶栏） */}
        {!debugMode && (
          <aside className="no-scrollbar w-52 shrink-0 overflow-y-auto border-l border-border bg-card p-3 sm:w-64">
            {simContent}
          </aside>
        )}
      </div>

      {/* 版本历史抽屉 */}
      {historyOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50" onClick={() => setHistoryOpen(false)}>
          <div
            className="h-full w-full max-w-sm overflow-y-auto border-l border-border bg-card p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <History className="h-4 w-4 text-red-500" /> 版本历史
              </h2>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {!cloudOk ? (
              <p className="py-8 text-center text-xs text-muted-foreground">
                云端不可用，无法读取历史版本
              </p>
            ) : !circuitId ? (
              <p className="py-8 text-center text-xs text-muted-foreground">
                保存到云端后可查看版本历史
              </p>
            ) : (
              <HistoryList circuitId={circuitId} onRestore={(doc) => {
                const world = worldRef.current;
                if (!world) return;
                world.restore(new Map(doc.blocks.map((b) => [key(b.x, b.y, b.z), b.id])));
                refreshInventory();
                pushLog(`已恢复版本：${doc.name}`);
                setHistoryOpen(false);
              }} />
            )}
          </div>
        </div>
      )}

      {/* 结构库抽屉 */}
      {structuresOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50" onClick={() => setStructuresOpen(false)}>
          <div
            className="h-full w-full max-w-sm overflow-y-auto border-l border-border bg-card p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Layers className="h-4 w-4 text-violet-400" /> 我的结构
              </h2>
              <button
                type="button"
                onClick={() => setStructuresOpen(false)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {lastStructureRef.current && (
              <div className="mb-4 rounded-lg border border-violet-500/40 bg-violet-500/10 p-3">
                <p className="mb-1 text-xs font-medium text-violet-200">
                  最近结构：{lastStructureRef.current.name}
                </p>
                <p className="mb-2 text-[11px] text-muted-foreground">
                  {lastStructureRef.current.blocks.length} 个方块
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTool(-1 as ToolId);
                      if (mode !== "build") switchMode("build");
                      setStructuresOpen(false);
                      toast.info("在画布上点击以放置结构");
                    }}
                    className="flex h-7 items-center gap-1 rounded-md bg-violet-600 px-2.5 text-[11px] font-medium text-white hover:bg-violet-500"
                  >
                    <Copy className="h-3 w-3" /> 放置
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const doc = lastStructureRef.current;
                      if (doc) exportStructure(doc, `${doc.name}.json`);
                    }}
                    className="flex h-7 items-center gap-1 rounded-md border border-border px-2.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <Download className="h-3 w-3" /> 导出
                  </button>
                </div>
              </div>
            )}
            <input
              type="text"
              value={structureSearch}
              onChange={(e) => setStructureSearch(e.target.value)}
              placeholder="搜索云端电路…"
              className="mb-3 w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs outline-none placeholder:text-muted-foreground/60 focus:border-violet-500/60"
            />
            {!cloudOk ? (
              <p className="py-8 text-center text-xs text-muted-foreground">
                云端不可用
              </p>
            ) : filteredStructures.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted-foreground">
                暂无保存的电路
              </p>
            ) : (
              <div className="space-y-2">
                {filteredStructures.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-border bg-muted/20 p-3 transition-colors hover:border-violet-500/40"
                  >
                    <p className="truncate text-xs font-medium">{item.name}</p>
                    <p className="mt-0.5 text-[10px] text-muted-foreground">
                      {item.sizeX}×{item.sizeY}×{item.sizeZ} ·{" "}
                      {new Date(item.updatedAt).toLocaleDateString("zh-CN")}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const full = await trpcClient.circuits.get.query({
                              id: item.id,
                            });
                            if (!full) return;
                            const doc = deserializeCircuit(full.data);
                            lastStructureRef.current = doc;
                            rendererRef.current?.previewStructure(doc);
                            setTool(-1 as ToolId);
                            if (mode !== "build") switchMode("build");
                            setStructuresOpen(false);
                            toast.info("在画布上点击以放置结构");
                          } catch {
                            toast.error("加载失败");
                          }
                        }}
                        className="flex h-7 items-center gap-1 rounded-md bg-violet-600 px-2.5 text-[11px] font-medium text-white hover:bg-violet-500"
                      >
                        <Copy className="h-3 w-3" /> 引用
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate(`/editor/${item.id}`)}
                        className="flex h-7 items-center gap-1 rounded-md border border-border px-2.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <ArrowLeft className="h-3 w-3 rotate-180" /> 打开
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function HistoryList({
  circuitId,
  onRestore,
}: {
  circuitId: string;
  onRestore: (doc: CircuitDoc) => void;
}) {
  const [versions, setVersions] = useState<
    Array<{ id: string; createdAt: string; note: string | null }>
  >([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await trpcClient.circuits.versions.query({ id: circuitId });
        if (!cancelled) setVersions(list);
      } catch {
        // ignore
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [circuitId]);

  if (loading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (versions.length === 0) {
    return (
      <p className="py-8 text-center text-xs text-muted-foreground">
        暂无历史版本
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {versions.map((v) => (
        <div
          key={v.id}
          className="flex items-center gap-2 rounded-lg border border-border bg-muted/20 p-3"
        >
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium">
              {new Date(v.createdAt).toLocaleString("zh-CN")}
            </p>
            {v.note && (
              <p className="truncate text-[10px] text-muted-foreground">
                {v.note}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={async () => {
              try {
                const full = await trpcClient.circuits.versionData.query({
                  id: v.id,
                });
                if (full) {
                  const doc = deserializeCircuit(full.data);
                  onRestore(doc);
                  toast.success("已恢复该版本");
                }
              } catch {
                toast.error("恢复失败");
              }
            }}
            className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-border px-2.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <History className="h-3 w-3" /> 恢复
          </button>
        </div>
      ))}
    </div>
  );
}

function cloneBlocks(blocks: Map<string, number>): Map<string, number> {
  return new Map(blocks);
}

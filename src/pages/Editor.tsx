import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, Link } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { getLoginUrl } from "@/const";
import { CircuitEngine, buildSubcircuitTemplate, instantiateTemplate } from "@/game/engine";
import {
  BLOCK_DEFS,
  DUST,
  LEVER,
  TORCH,
  REPEATER,
  LAMP,
  NOTE,
  PISTON,
  STICKY_PISTON,
  OBSERVER,
  COMPARATOR,
  SLAB,
  TARGET,
  type Block,
  type CircuitData,
  type BlockType,
} from "@/game/types";
import { CELL, drawCell, drawWorld, drawWorld3D, pick3DLayer, worldBounds, SKEW3D, type Camera } from "@/game/renderer";
import { themeById } from "@/game/themes";
import {
  type ToolId,
  type MenuAction,
  TOOLBAR,
  blockMenuActions,
  pickerGroups,
} from "@/game/toolbox";
import { blocksFromLayers, blocksToLayers, emptyLayers, LAYER_STEP } from "@/game/layers";
import {
  parseCircuitJson,
  parseSchematic,
  parseStructureNbt,
  sniffFormat,
  serializeCircuit,
  serializeStructureNbt,
  serializeSchematic,
  downloadBlob,
  PASTE_FORMATS,
} from "@/game/io";
import { Icon, type IconName } from "@/components/Icon";
import { CatalogDialog } from "@/components/CatalogDialog";
import { ExamplesDialog } from "@/components/ExamplesDialog";
import { ShareDialog } from "@/components/ShareDialog";
import { EmbedDialog } from "@/components/EmbedDialog";
import { PublishWorkDialog } from "@/components/PublishWorkDialog";
import { MobileCatalogSheet } from "@/components/MobileCatalogSheet";
import { LayersPanel } from "@/components/LayersPanel";
import { AboutDialog } from "@/components/AboutDialog";
import { ExportDialog } from "@/components/ExportDialog";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { cn } from "@/lib/utils";
import { detectLang, t, type Lang } from "@/i18n";
import { Analytics } from "@/lib/analytics";

/* ================= 小工具 ================= */

function download(filename: string, text: string) {
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** 画布的屏幕 DPR 上限：2K 显示器(native≈1.25–1.75)画布物理像素最好不大于 CSS 像素，
 *  只按格子数决定；像素分辨率交给 hyperscript 下的高分屏体验( cap 2 ) */
function dprFor(cols: number, rows: number): number {
  const longest = Math.max(cols, rows);
  if (longest >= 200) return 1;
  if (longest >= 64) return 1.5;
  return Math.min(2, window.devicePixelRatio || 1);
}

interface HistoryEntry {
  blocks: [string, Block][];
  tick: number;
}

/* ================= 工具提示 ================= */

function Tooltips({ lang }: { lang: Lang }) {
  return (
    <span className="hidden group-hover/tip:block absolute left-1/2 -translate-x-1/2 top-full mt-1 z-50 bg-stone-800 border border-stone-600 rounded px-1.5 py-0.5 text-[10px] text-stone-200 whitespace-nowrap pointer-events-none normal-case tracking-normal font-normal">
      {lang}
    </span>
  );
}

/* ================= 菜单按钮 ================= */

function MenuBtn({
  icon,
  label,
  onClick,
  danger,
  disabled,
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      className={cn(
        "w-full flex items-center gap-2 px-2.5 py-1.5 text-xs rounded-md transition-colors text-left",
        danger ? "text-red-300 hover:bg-red-500/15" : "text-stone-200 hover:bg-stone-700/70",
        disabled && "opacity-40 pointer-events-none"
      )}
      onClick={onClick}
    >
      <Icon name={icon} size={14} className="shrink-0 opacity-80" />
      {label}
    </button>
  );
}

function DropMenu({
  label,
  icon,
  children,
  badge,
}: {
  label: string;
  icon: IconName;
  children: React.ReactNode;
  badge?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button
        className={cn(
          "flex items-center gap-1 h-8 px-2 rounded-lg text-xs font-medium transition-colors",
          open ? "bg-stone-700 text-stone-100" : "text-stone-300 hover:bg-stone-800 hover:text-stone-100"
        )}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name={icon} size={14} />
        <span>{label}</span>
        {badge && (
          <span className="max-w-24 truncate text-[10px] text-stone-500 font-normal">{badge}</span>
        )}
        <Icon name="chevron-down" size={12} className={cn("transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div
          className="absolute left-0 top-full mt-1 z-50 min-w-44 rounded-xl border border-stone-700 bg-stone-850 bg-stone-900/95 backdrop-blur p-1.5 shadow-2xl shadow-black/50"
          onClick={() => setOpen(false)}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/* ================= 方块的自定义属性编辑 ================= */

interface CellPropsPanelProps {
  block: Block;
  lang: Lang;
  onChange: (mut: (b: Block) => void) => void;
  onClose: () => void;
}

function CellPropsPanel({ block, lang, onChange, onClose }: CellPropsPanelProps) {
  const def = BLOCK_DEFS[block.type];
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("mousedown", h);
    return () => window.removeEventListener("mousedown", h);
  }, [onClose]);
  return (
    <div
      ref={wrapRef}
      className="absolute z-50 w-44 rounded-xl border border-stone-600 bg-stone-900/95 backdrop-blur p-2.5 shadow-2xl shadow-black/60 space-y-2"
      style={{ left: 8, top: 8 }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-bold text-stone-200">{def.label[lang]}</span>
        <button className="text-stone-500 hover:text-stone-300" onClick={onClose}>
          <Icon name="x" size={12} />
        </button>
      </div>
      {block.type === REPEATER && (
        <label className="block">
          <span className="text-[10px] text-stone-400">{t("prop.delay", lang)}</span>
          <select
            className="w-full mt-0.5 bg-stone-800 border border-stone-600 rounded px-1.5 py-1 text-xs text-stone-200"
            value={block.delay}
            onChange={(e) => onChange((b) => void (b.delay = Number(e.target.value)))}
          >
            {[1, 2, 3, 4].map((d) => (
              <option key={d} value={d}>
                {d} ({d * 100}ms)
              </option>
            ))}
          </select>
        </label>
      )}
      {block.type === COMPARATOR && (
        <label className="flex items-center gap-1.5 text-xs text-stone-300 cursor-pointer">
          <input
            type="checkbox"
            checked={block.mode === 1}
            onChange={(e) => onChange((b) => void (b.mode = e.target.checked ? 1 : 0))}
          />
          {t("prop.subtract", lang)}
        </label>
      )}
      {block.type === NOTE && (
        <label className="block">
          <span className="text-[10px] text-stone-400">
            {t("prop.note", lang)}: {block.delay}
          </span>
          <input
            type="range"
            min={0}
            max={24}
            value={block.delay}
            onChange={(e) => onChange((b) => void (b.delay = Number(e.target.value)))}
            className="w-full"
          />
        </label>
      )}
    </div>
  );
}

/* ================= 编辑器主组件 ================= */

export default function Editor() {
  const params = useParams<{ id?: string }>();
  const [lang, setLang] = useState<Lang>(() => detectLang());
  useEffect(() => Analytics.lang(lang), [lang]);
  const { user, isAuthenticated, loading: authLoading } = useAuth();
  const utils = trpc.useUtils();
  const isAdmin = !!user && (user.role === "admin" || user.role === "user");

  /* ---------- 引擎与画布状态 ---------- */
  const [engine, setEngine] = useState(() => new CircuitEngine(32, 6, 32));
  const [running, setRunning] = useState(false);
  const [tickRate, setTickRate] = useState(10);
  const [tickCount, setTickCount] = useState(0);
  const [tool, setTool] = useState<ToolId>(LEVER);
  const [custom, setCustom] = useState<Partial<Block>>({});
  const [layers, setLayers] = useState(() => emptyLayers(6));
  const [activeLayer, setActiveLayer] = useState(0);
  const [viewMode, setViewMode] = useState<"single" | "all" | "3d">("single");
  const [status, setStatus] = useState("");
  const [history, setHistory] = useState<{ undo: HistoryEntry[]; redo: HistoryEntry[] }>({
    undo: [],
    redo: [],
  });

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const camRef = useRef<Camera>({ zoom: 1, x: 40, y: 40 });
  const cam3dRef = useRef<Camera>({ zoom: 0.8, x: 120, y: 60 });
  const engineRef = useRef(engine);
  engineRef.current = engine;
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const runningRef = useRef(running);
  runningRef.current = running;
  const tickRateRef = useRef(tickRate);
  tickRateRef.current = tickRate;
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const customRef = useRef(custom);
  customRef.current = custom;
  const activeLayerRef = useRef(activeLayer);
  activeLayerRef.current = activeLayer;
  const viewRef = useRef(viewMode);
  viewRef.current = viewMode;
  const rafRef = useRef(0);
  const historyRef = useRef(history);
  historyRef.current = history;

  /* ---------- 项目管理 ---------- */
  const [projectId, setProjectId] = useState<number | null>(params.id ? Number(params.id) : null);
  const [projectName, setProjectName] = useState(t("app.untitled", lang));
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "idle">("idle");
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogTab, setCatalogTab] = useState<"mine" | "examples" | "templates">("mine");
  const [templateGroups, setTemplateGroups] = useState<{ label: { zh: string; en: string }; items: { name: { zh: string; en: string }; data: CircuitData }[] }[]>([]);
  const [examplesOpen, setExamplesOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState("");
  const [embedOpen, setEmbedOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [mobileCatalogOpen, setMobileCatalogOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [autoNewOpen, setAutoNewOpen] = useState(false);
  const [autoNewName, setAutoNewName] = useState("");
  const pendingShareGenRef = useRef<number>(0);
  const [cloudTemplatesOpen, setCloudTemplatesOpen] = useState(false);
  const [propsFor, setPropsFor] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState<string | null>(null);

  /* ---------- 服务端交互 ---------- */
  const saveMut = trpc.projects.save.useMutation();
  const createShareMut = trpc.shares.create.useMutation();
  const publishMut = trpc.works.publish.useMutation();
  const importTemplateMut = trpc.templates.importFile.useMutation();
  const quickShareMut = trpc.shares.quickSaveAndShare.useMutation();
  const projectQ = trpc.projects.byId.useQuery(
    { id: projectId! },
    { enabled: projectId != null && isAuthenticated }
  );

  /* ================= 历史 ================= */

  const snapshot = useCallback((): HistoryEntry => {
    return { blocks: [...engineRef.current.blocks.entries()], tick: engineRef.current.tick };
  }, []);

  const pushHistory = useCallback(() => {
    const h = historyRef.current;
    const undo = [...h.undo.slice(-49), snapshot()];
    const nh = { undo, redo: [] as HistoryEntry[] };
    historyRef.current = nh;
    setHistory(nh);
    setDirty(true);
  }, [snapshot]);

  const restore = useCallback((entry: HistoryEntry) => {
    const e = engineRef.current;
    e.blocks = new Map(entry.blocks.map(([k, b]) => [k, { ...b }]));
    e.tick = entry.tick;
    e.queue = [];
    e.dirty = true;
    e.step();
    setTickCount(e.tick);
    setLayers(blocksToLayers(e.blocks, e.layers));
  }, []);

  const undo = useCallback(() => {
    const h = historyRef.current;
    if (!h.undo.length) return;
    const entry = h.undo[h.undo.length - 1];
    const nh = { undo: h.undo.slice(0, -1), redo: [...h.redo, snapshot()] };
    historyRef.current = nh;
    setHistory(nh);
    restore(entry);
    setDirty(true);
  }, [restore, snapshot]);

  const redo = useCallback(() => {
    const h = historyRef.current;
    if (!h.redo.length) return;
    const entry = h.redo[h.redo.length - 1];
    const nh = { undo: [...h.undo, snapshot()], redo: h.redo.slice(0, -1) };
    historyRef.current = nh;
    setHistory(nh);
    restore(entry);
    setDirty(true);
  }, [restore, snapshot]);

  /* ================= 电路操作 ================= */

  const applyBlocks = useCallback(
    (blocks: Map<string, Block>) => {
      const e = engineRef.current;
      e.blocks = blocks;
      e.queue = [];
      e.tick = 0;
      e.dirty = true;
      e.step();
      setTickCount(0);
      setLayers(blocksToLayers(e.blocks, e.layers));
      setDirty(true);
    },
    []
  );

  const resizeLayers = useCallback(
    (n: number) => {
      pushHistory();
      const e = engineRef.current.cloneResize(n);
      setEngine(e);
      setLayers(blocksToLayers(e.blocks, e.layers));
      setActiveLayer((a) => Math.min(a, n - 1));
    },
    [pushHistory]
  );

  const resizePlane = useCallback(
    (w: number, d: number) => {
      pushHistory();
      const e = engineRef.current.cloneResize(undefined, w, d);
      setEngine(e);
      setLayers(blocksToLayers(e.blocks, e.layers));
    },
    [pushHistory]
  );

  /** 从模板替换当前画布 */
  const loadTemplate = useCallback(
    (data: CircuitData) => {
      const e = new CircuitEngine(data.cols, data.layers, data.rows);
      e.blocks = new Map();
      for (const b of data.blocks) e.setBlock(b.x, b.y, b.z, { ...b }, true);
      e.step();
      setEngine(e);
      setLayers(blocksToLayers(e.blocks, e.layers));
      setTickCount(0);
      setHistory({ undo: [], redo: [] });
      historyRef.current = { undo: [], redo: [] };
      setRunning(false);
      setDirty(true);
    },
    []
  );

  const circuitData = useCallback((): CircuitData => {
    const e = engineRef.current;
    return {
      version: 2,
      cols: e.cols,
      rows: e.rows,
      layers: e.layers,
      blocks: [...e.blocks.values()].map((b) => ({ ...b })),
    };
  }, []);

  const syncFromEngine = useCallback(() => {
    setLayers(blocksToLayers(engineRef.current.blocks, engineRef.current.layers));
  }, []);

  /* ================= 打开 / 保存 ================= */

  const openData = useCallback(
    (name: string, data: CircuitData, id: number | null) => {
      setProjectId(id);
      setProjectName(name);
      loadTemplate(data);
      setDirty(false);
      setSaveState("saved");
      setStatus(t("status.opened", lang, { name }));
    },
    [loadTemplate, lang]
  );

  useEffect(() => {
    if (projectQ.data) {
      const d = projectQ.data.data as CircuitData;
      if (d && Array.isArray(d.blocks)) {
        openData(projectQ.data.name, d, projectQ.data.id);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectQ.data]);

  const doSave = useCallback(
    async (name?: string) => {
      if (!isAuthenticated) {
        window.location.href = getLoginUrl();
        return;
      }
      const saveName = (name ?? projectName).trim() || t("app.untitled", lang);
      setSaveState("saving");
      try {
        const res = await saveMut.mutateAsync({
          id: projectId ?? undefined,
          name: saveName,
          data: circuitData(),
        });
        setProjectId(res.id);
        setProjectName(saveName);
        setDirty(false);
        setSaveState("saved");
        setStatus(t("status.saved", lang, { name: saveName }));
        utils.projects.mine.invalidate();
      } catch (err: any) {
        setSaveState("idle");
        toast.error(err?.message ?? t("status.saveFail", lang));
      }
    },
    [isAuthenticated, projectId, projectName, lang, saveMut, circuitData, utils]
  );

  const doShare = useCallback(async () => {
    if (!isAuthenticated) {
      window.location.href = getLoginUrl();
      return;
    }
    const gen = ++pendingShareGenRef.current;
    setShareUrl("");
    setShareOpen(true);
    const genUrl = (id: number) => `${location.origin}/s/${id}`;
    try {
      const data = circuitData();
      const name = projectName || t("app.untitled", lang);
      if (projectId != null) {
        // 已有项目：直接创建分享，不改动项目本身
        const res = await createShareMut.mutateAsync({ projectId, data, name });
        if (pendingShareGenRef.current !== gen) return;
        setShareUrl(genUrl(res.id));
        utils.shares.mine.invalidate();
        return;
      }
      // 未保存的新项目：先快速保存再分享
      const res = await quickShareMut.mutateAsync({ name, data });
      if (pendingShareGenRef.current !== gen) return;
      setProjectId(res.projectId);
      setDirty(false);
      setSaveState("saved");
      setShareUrl(genUrl(res.shareId));
      utils.shares.mine.invalidate();
      utils.projects.mine.invalidate();
    } catch {
      if (pendingShareGenRef.current !== gen) return;
      setShareOpen(false);
      toast.error(t("status.shareFail", lang));
    }
  }, [isAuthenticated, projectId, projectName, lang, createShareMut, quickShareMut, circuitData, utils]);

  /* ================= 方块放置 / 擦除 ================= */

  const rotateCustom = useCallback((dir: 1 | -1) => {
    setCustom((c) => ({ ...c, dir: (((c.dir ?? 0) + dir + 4) % 4) as 0 | 1 | 2 | 3 }));
  }, []);

  const placeAt = useCallback(
    (x: number, y: number, z: number) => {
      const e = engineRef.current;
      const t0 = toolRef.current;
      const existing = e.getBlock(x, y, z);
      if (t0 === "erase") {
        if (!existing) return;
        pushHistory();
        e.removeBlock(x, y, z);
        syncFromEngine();
        return;
      }
      if (t0 === "pick") {
        if (existing) {
          setTool(existing.type);
          setCustom({ dir: existing.dir, delay: existing.delay, mode: existing.mode });
        }
        return;
      }
      const type = t0 as BlockType;
      const def = BLOCK_DEFS[type];
      if (!def) return;
      if (existing && existing.type === type && JSON.stringify({ d: existing.dir, l: existing.delay, m: existing.mode }) === JSON.stringify({ d: customRef.current.dir ?? 0, l: customRef.current.delay ?? def.defaultDelay ?? 0, m: customRef.current.mode ?? 0 })) {
        // 同方块同参数：切换电源类状态
        if (type === LEVER || type === NOTE) {
          pushHistory();
          existing.on = !existing.on;
          e.markDirtyAround(x, y, z);
          e.step();
          syncFromEngine();
        }
        return;
      }
      pushHistory();
      e.setBlock(
        x,
        y,
        z,
        {
          type,
          x,
          y,
          z,
          dir: customRef.current.dir ?? 0,
          delay: customRef.current.delay ?? def.defaultDelay ?? 0,
          mode: customRef.current.mode ?? 0,
          on: false,
          power: 0,
        },
        true
      );
      e.step();
      syncFromEngine();
    },
    [pushHistory, syncFromEngine]
  );

  /* ================= 画布渲染循环 ================= */

  const theme = themeById("classic");

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext("2d")!;

    const render = () => {
      const e = engineRef.current;
      const mode = viewRef.current;
      const dpr = dprFor(e.cols, e.rows);
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = theme.canvasBg;
      ctx.fillRect(0, 0, w, h);
      if (mode === "3d") {
        drawWorld3D(ctx, e, cam3dRef.current, activeLayerRef.current, theme, w, h);
      } else {
        const layerBlocks = mode === "single" ? layersRef.current[activeLayerRef.current] : undefined;
        drawWorld(
          ctx,
          e,
          camRef.current,
          mode === "single" ? activeLayerRef.current : null,
          theme,
          layerBlocks as never
        );
      }
      rafRef.current = requestAnimationFrame(render);
    };
    rafRef.current = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafRef.current);
  }, [theme]);

  /* ================= 时钟 ================= */

  useEffect(() => {
    if (!running) return;
    const interval = 1000 / tickRate;
    let last = performance.now();
    let acc = 0;
    let alive = true;
    const loop = (now: number) => {
      if (!alive) return;
      acc += now - last;
      last = now;
      const e = engineRef.current;
      let stepped = false;
      while (acc >= interval) {
        e.tickOnce();
        acc -= interval;
        stepped = true;
      }
      if (stepped) {
        setTickCount(e.tick);
        syncFromEngine();
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    return () => {
      alive = false;
    };
  }, [running, tickRate, syncFromEngine]);

  const stepOnce = useCallback(() => {
    const e = engineRef.current;
    e.tickOnce();
    setTickCount(e.tick);
    syncFromEngine();
  }, [syncFromEngine]);

  /* ================= 画布交互 ================= */

  interface DragState {
    button: number;
    startX: number;
    startY: number;
    camStart: Camera;
    panning: boolean;
    painting: boolean;
    lastCell: string | null;
    pointers: Map<number, { x: number; y: number }>;
    pinchDist: number;
  }
  const dragRef = useRef<DragState | null>(null);

  const screenToCell = useCallback((sx: number, sy: number): { x: number; y: number; z: number } | null => {
    const e = engineRef.current;
    const mode = viewRef.current;
    if (mode === "3d") {
      const hit = pick3DLayer(sx, sy, cam3dRef.current, e);
      if (!hit) return null;
      if (hit.y !== activeLayerRef.current) {
        setActiveLayer(hit.y);
      }
      return { x: hit.x, y: hit.y, z: hit.z };
    }
    const cam = camRef.current;
    const s = CELL * cam.zoom;
    const x = Math.floor((sx - cam.x) / s);
    const z = Math.floor((sy - cam.y) / s);
    if (x < 0 || z < 0 || x >= e.cols || z >= e.rows) return null;
    return { x, y: activeLayerRef.current, z };
  }, []);

  const onPointerDown = useCallback(
    (ev: React.PointerEvent) => {
      (ev.target as HTMLElement).setPointerCapture(ev.pointerId);
      const sx = ev.nativeEvent.offsetX;
      const sy = ev.nativeEvent.offsetY;
      const d = dragRef.current;
      if (d) {
        d.pointers.set(ev.pointerId, { x: sx, y: sy });
        if (d.pointers.size === 2) {
          const pts = [...d.pointers.values()];
          d.pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          d.panning = false;
          d.painting = false;
        }
        return;
      }
      const isPan = ev.button === 1 || ev.button === 2 || toolRef.current === "pan";
      dragRef.current = {
        button: ev.button,
        startX: sx,
        startY: sy,
        camStart: { ...(viewRef.current === "3d" ? cam3dRef.current : camRef.current) },
        panning: isPan,
        painting: !isPan,
        lastCell: null,
        pointers: new Map([[ev.pointerId, { x: sx, y: sy }]]),
        pinchDist: 0,
      };
      if (!isPan) {
        const cell = screenToCell(sx, sy);
        if (cell) {
          dragRef.current.lastCell = `${cell.x},${cell.y},${cell.z}`;
          placeAt(cell.x, cell.y, cell.z);
        }
      }
    },
    [placeAt, screenToCell]
  );

  const onPointerMove = useCallback(
    (ev: React.PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const sx = ev.nativeEvent.offsetX;
      const sy = ev.nativeEvent.offsetY;
      if (d.pointers.has(ev.pointerId)) d.pointers.set(ev.pointerId, { x: sx, y: sy });
      if (d.pointers.size === 2) {
        const pts = [...d.pointers.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (d.pinchDist > 0) {
          const cam = viewRef.current === "3d" ? cam3dRef.current : camRef.current;
          const scale = dist / d.pinchDist;
          cam.zoom = clamp(cam.zoom * scale, 0.2, 4);
        }
        d.pinchDist = dist;
        return;
      }
      if (d.panning) {
        const cam = viewRef.current === "3d" ? cam3dRef.current : camRef.current;
        cam.x = d.camStart.x + (sx - d.startX);
        cam.y = d.camStart.y + (sy - d.startY);
        return;
      }
      if (d.painting) {
        const cell = screenToCell(sx, sy);
        if (!cell) return;
        const key = `${cell.x},${cell.y},${cell.z}`;
        if (key === d.lastCell) return;
        d.lastCell = key;
        if (toolRef.current === "erase" || BLOCK_DEFS[toolRef.current as BlockType]) placeAt(cell.x, cell.y, cell.z);
      }
    },
    [placeAt, screenToCell]
  );

  const onPointerUp = useCallback((ev: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    d.pointers.delete(ev.pointerId);
    if (d.pointers.size === 0) dragRef.current = null;
    else d.pinchDist = 0;
  }, []);

  const onWheel = useCallback((ev: React.WheelEvent) => {
    const cam = viewRef.current === "3d" ? cam3dRef.current : camRef.current;
    const factor = ev.deltaY < 0 ? 1.1 : 1 / 1.1;
    const sx = ev.nativeEvent.offsetX;
    const sy = ev.nativeEvent.offsetY;
    const before = cam.zoom;
    cam.zoom = clamp(cam.zoom * factor, 0.2, 4);
    const k = cam.zoom / before;
    cam.x = sx - (sx - cam.x) * k;
    cam.y = sy - (sy - cam.y) * k;
  }, []);

  const fitCamera = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const e = engineRef.current;
    const zoom = Math.max(
      0.3,
      Math.min(2, (wrap.clientWidth * 0.9) / (e.cols * CELL), (wrap.clientHeight * 0.9) / (e.rows * CELL))
    );
    camRef.current = {
      zoom,
      x: (wrap.clientWidth - e.cols * CELL * zoom) / 2,
      y: (wrap.clientHeight - e.rows * CELL * zoom) / 2,
    };
  }, []);

  const fit3DCamera = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const e = engineRef.current;
    const b = worldBounds(e);
    const layers = e.layers;
    const gap3d = LAYER_STEP - 1;
    const pad = 1;
    const cols = (b.maxX - b.minX + 1 + pad * 2) || e.cols;
    const rows = (b.maxZ - b.minZ + 1 + pad * 2) || e.rows;
    // 斜切会让卡片在竖直方向额外占 SKEW3D * cols 的高度，取景时一并计入
    const zoom = Math.max(0.3, Math.min(2,
      (wrap.clientWidth * 0.85) / ((cols + layers * 0.42) * CELL),
      (wrap.clientHeight * 0.8) / ((rows + SKEW3D * cols + layers * gap3d) * CELL)));
    const s = CELL * zoom;
    const centerU = ((b.minX - pad + b.maxX + 1 + pad) / 2) * s;
    cam3dRef.current = {
      zoom,
      x: wrap.clientWidth / 2 - centerU - ((b.minY + b.maxY) / 2) * 0.42 * s,
      y: wrap.clientHeight / 2 - ((b.minZ - pad + b.maxZ + 1 + pad) / 2) * s + ((b.minY + b.maxY) / 2) * gap3d * s + SKEW3D * centerU,
    };
  }, []);

  const didInitFit = useRef(false);
  useEffect(() => {
    if (didInitFit.current) return;
    didInitFit.current = true;
    fitCamera();
  }, [fitCamera]);

  /* ================= 键盘 ================= */

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.target as HTMLElement)?.tagName === "INPUT" || (ev.target as HTMLElement)?.tagName === "TEXTAREA" || (ev.target as HTMLElement)?.tagName === "SELECT") return;
      const mod = ev.ctrlKey || ev.metaKey;
      if (mod && ev.key.toLowerCase() === "z" && !ev.shiftKey) {
        ev.preventDefault();
        undo();
      } else if ((mod && ev.key.toLowerCase() === "y") || (mod && ev.shiftKey && ev.key.toLowerCase() === "z")) {
        ev.preventDefault();
        redo();
      } else if (mod && ev.key.toLowerCase() === "s") {
        ev.preventDefault();
        doSave();
      } else if (ev.key === "r" || ev.key === "R") {
        rotateCustom(1);
      } else if (ev.key === " ") {
        ev.preventDefault();
        setRunning((r) => !r);
      } else if (ev.key === "PageUp") {
        setActiveLayer((a) => Math.min(a + 1, engineRef.current.layers - 1));
      } else if (ev.key === "PageDown") {
        setActiveLayer((a) => Math.max(a - 1, 0));
      } else if (ev.key === "Delete" || ev.key === "Backspace") {
        setTool("erase");
      } else if (/^[1-9]$/.test(ev.key)) {
        const idx = Number(ev.key) - 1;
        const tb = TOOLBAR[idx];
        if (tb) setTool(tb.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, doSave, rotateCustom]);

  /* ================= 文件导入导出 ================= */

  const fileInputRef = useRef<HTMLInputElement>(null);

  const exportJson = useCallback(() => {
    const data = serializeCircuit(circuitData());
    download(`${projectName || "circuit"}.json`, data);
    Analytics.export("json");
  }, [circuitData, projectName]);

  const exportNbt = useCallback(async () => {
    const buf = await serializeStructureNbt(circuitData());
    downloadBlob(`${projectName || "circuit"}.nbt`, buf);
    Analytics.export("nbt");
  }, [circuitData, projectName]);

  const exportSchem = useCallback(async () => {
    const buf = await serializeSchematic(circuitData());
    downloadBlob(`${projectName || "circuit"}.schem`, buf);
    Analytics.export("schem");
  }, [circuitData, projectName]);

  const exportPng = useCallback(() => {
    const e = engineRef.current;
    const scale = 16;
    const cv = document.createElement("canvas");
    cv.width = e.cols * scale;
    cv.height = e.rows * scale;
    const ctx = cv.getContext("2d")!;
    ctx.fillStyle = "#1c1917";
    ctx.fillRect(0, 0, cv.width, cv.height);
    const layerBlocks = blocksFromLayers(e.blocks, e.layers);
    for (const [, b] of e.blocks) {
      if (b.y !== activeLayerRef.current) continue;
      drawCell(ctx, b, b.x * scale, b.z * scale, scale, theme, false);
    }
    void layerBlocks;
    cv.toBlob((blob) => {
      if (blob) downloadBlob(`${projectName || "circuit"}.png`, blob);
    });
    Analytics.export("png");
  }, [projectName, theme]);

  const onImportFile = useCallback(
    async (file: File) => {
      try {
        const buf = new Uint8Array(await file.arrayBuffer());
        const fmt = sniffFormat(buf, file.name);
        let data: CircuitData;
        if (fmt === "json") data = parseCircuitJson(new TextDecoder().decode(buf));
        else if (fmt === "schem") data = await parseSchematic(buf);
        else if (fmt === "nbt") data = await parseStructureNbt(buf);
        else throw new Error(t("status.importFail", lang));
        openData(file.name.replace(/\.[^.]+$/, ""), data, null);
        Analytics.import(fmt);
        setStatus(t("status.imported", lang, { name: file.name }));
      } catch (err: any) {
        toast.error(err?.message ?? t("status.importFail", lang));
      }
    },
    [lang, openData]
  );

  /* ================= 粘贴 ================= */

  useEffect(() => {
    const onPaste = async (ev: ClipboardEvent) => {
      const text = ev.clipboardData?.getData("text");
      if (!text) return;
      for (const fmt of PASTE_FORMATS) {
        if (text.startsWith(fmt.prefix)) {
          ev.preventDefault();
          try {
            const data = fmt.parse(text.slice(fmt.prefix.length));
            openData(t("app.pasted", lang), data, null);
            Analytics.import("paste");
          } catch (err: any) {
            toast.error(err?.message ?? t("status.importFail", lang));
          }
          return;
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [lang, openData]);

  /* ================= 模板 / 子电路 ================= */

  useEffect(() => {
    import("@/game/templates")
      .then((m) => setTemplateGroups(m.TEMPLATE_GROUPS))
      .catch(() => void 0);
  }, []);

  const saveAsTemplate = useCallback(() => {
    const data = circuitData();
    const name = projectName || t("app.untitled", lang);
    importTemplateMut
      .mutateAsync({ name, data })
      .then(() => {
        toast.success(t("status.templateSaved", lang));
        utils.templates.mine.invalidate();
      })
      .catch((err) => toast.error(err?.message ?? t("status.saveFail", lang)));
  }, [circuitData, projectName, lang, importTemplateMut, utils]);

  const insertSubcircuit = useCallback(
    (data: CircuitData) => {
      pushHistory();
      const e = engineRef.current;
      const tpl = buildSubcircuitTemplate(data.blocks);
      instantiateTemplate(e, tpl, 1, activeLayerRef.current, 1);
      e.step();
      syncFromEngine();
    },
    [pushHistory, syncFromEngine]
  );

  /* ================= 菜单动作 ================= */

  const onMenuAction = useCallback(
    (action: MenuAction) => {
      switch (action) {
        case "open":
          setCatalogTab("mine");
          setCatalogOpen(true);
          break;
        case "examples":
          setExamplesOpen(true);
          break;
        case "templates":
          setCloudTemplatesOpen(true);
          break;
        case "save":
          doSave();
          break;
        case "share":
          doShare();
          break;
        case "embed":
          setEmbedOpen(true);
          break;
        case "publish":
          setPublishOpen(true);
          break;
        case "export-json":
          exportJson();
          break;
        case "export-png":
          exportPng();
          break;
        case "export-more":
          setExportOpen(true);
          break;
        case "import":
          fileInputRef.current?.click();
          break;
        case "save-template":
          saveAsTemplate();
          break;
        case "about":
          setAboutOpen(true);
          break;
        case "clear":
          setClearConfirmOpen(true);
          break;
      }
    },
    [doSave, doShare, exportJson, exportPng, saveAsTemplate]
  );

  const doClear = useCallback(() => {
    pushHistory();
    applyBlocks(new Map());
    setTickCount(0);
    setRunning(false);
  }, [pushHistory, applyBlocks]);

  /* ================= 渲染 ================= */

  const groups = useMemo(() => pickerGroups(lang), [lang]);
  const blockMenu = useMemo(() => blockMenuActions(lang), [lang]);
  const selToolDef = TOOLBAR.find((tb) => tb.id === tool);
  const activeLayerBlocks = layers[activeLayer];
  const propsBlock = propsFor ? engine.blocks.get(propsFor) ?? null : null;

  const dirtyDot = dirty ? "•" : "";
  const title = `${projectName}${dirtyDot}`;

  return (
    <div className="h-screen w-screen flex flex-col bg-stone-900 text-stone-200 overflow-hidden select-none">
      {/* ============ 顶栏 ============ */}
      <header className="flex items-center gap-1 h-11 px-2 bg-stone-850 bg-stone-900 border-b border-stone-700/60 shrink-0 z-30">
        <Link href="/" className="flex items-center gap-1.5 mr-1 text-stone-200 hover:text-white">
          <Icon name="redstone" size={18} />
          <span className="font-bold text-sm hidden sm:inline">{t("app.title", lang)}</span>
        </Link>

        {/* 菜单组 */}
        <DropMenu label={t("menu.file", lang)} icon="folder">
          {blockMenu.file.map((m) => (
            <MenuBtn key={m.action} icon={m.icon} label={m.label} onClick={() => onMenuAction(m.action)} />
          ))}
        </DropMenu>
        <DropMenu label={t("menu.edit", lang)} icon="edit">
          <MenuBtn icon="undo" label={t("menu.undo", lang)} onClick={undo} disabled={!history.undo.length} />
          <MenuBtn icon="redo" label={t("menu.redo", lang)} onClick={redo} disabled={!history.redo.length} />
          <MenuBtn icon="trash" label={t("menu.clear", lang)} onClick={() => onMenuAction("clear")} danger />
        </DropMenu>
        <DropMenu label={t("menu.share", lang)} icon="share">
          {blockMenu.share.map((m) => (
            <MenuBtn key={m.action} icon={m.icon} label={m.label} onClick={() => onMenuAction(m.action)} />
          ))}
        </DropMenu>
        <DropMenu label={t("menu.help", lang)} icon="help">
          {blockMenu.help.map((m) => (
            <MenuBtn key={m.action} icon={m.icon} label={m.label} onClick={() => onMenuAction(m.action)} />
          ))}
        </DropMenu>

        <div className="w-px h-5 bg-stone-700 mx-1" />

        {/* 项目名 */}
        <input
          className="bg-transparent border border-transparent hover:border-stone-600 focus:border-amber-500/60 rounded px-1.5 h-7 text-sm w-32 sm:w-44 outline-none transition-colors"
          value={projectName}
          onChange={(e) => {
            setProjectName(e.target.value);
            setDirty(true);
          }}
        />
        <span className="text-[10px] text-stone-500 hidden md:inline">
          {saveState === "saving" ? t("status.saving", lang) : saveState === "saved" ? t("status.savedShort", lang) : ""}
        </span>

        <div className="flex-1" />

        {/* 视图切换 */}
        <div className="flex items-center bg-stone-800 rounded-lg p-0.5 mr-1">
          {(["single", "all", "3d"] as const).map((m) => (
            <button
              key={m}
              className={cn(
                "h-6 px-2 rounded-md text-[11px] font-medium transition-colors",
                viewMode === m ? "bg-amber-600 text-white" : "text-stone-400 hover:text-stone-200"
              )}
              onClick={() => {
                setViewMode(m);
                if (m === "3d") fit3DCamera();
                Analytics.viewMode(m);
              }}
            >
              {t(`view.${m}`, lang)}
            </button>
          ))}
        </div>

        {/* 运行控制 */}
        <button
          className={cn(
            "h-8 px-3 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors",
            running ? "bg-red-600 hover:bg-red-500 text-white" : "bg-emerald-600 hover:bg-emerald-500 text-white"
          )}
          onClick={() => {
            setRunning((r) => !r);
            Analytics.runToggle(!running);
          }}
        >
          <Icon name={running ? "pause" : "play"} size={13} />
          {running ? t("run.pause", lang) : t("run.start", lang)}
        </button>
        <button
          className="h-8 w-8 rounded-lg flex items-center justify-center text-stone-300 hover:bg-stone-800"
          title={t("run.step", lang)}
          onClick={stepOnce}
        >
          <Icon name="step" size={14} />
        </button>
        <select
          className="h-8 bg-stone-800 border border-stone-700 rounded-lg px-1 text-xs text-stone-300"
          value={tickRate}
          onChange={(e) => setTickRate(Number(e.target.value))}
          title={t("run.speed", lang)}
        >
          {[1, 2, 5, 10, 20, 40].map((r) => (
            <option key={r} value={r}>
              {r}t/s
            </option>
          ))}
        </select>

        <div className="w-px h-5 bg-stone-700 mx-1" />

        {/* 语言 / 用户 */}
        <button
          className="h-8 px-2 rounded-lg text-xs text-stone-300 hover:bg-stone-800"
          onClick={() => setLang((l) => (l === "zh" ? "en" : "zh"))}
        >
          {lang === "zh" ? "EN" : "中"}
        </button>
        {!authLoading &&
          (isAuthenticated ? (
            <Link
              href="/me"
              className="h-8 px-2 rounded-lg text-xs text-stone-300 hover:bg-stone-800 flex items-center gap-1"
            >
              <Icon name="user" size={14} />
              <span className="hidden sm:inline max-w-20 truncate">{user?.name ?? "me"}</span>
            </Link>
          ) : (
            <a
              href={getLoginUrl()}
              className="h-8 px-2.5 rounded-lg text-xs bg-amber-600 hover:bg-amber-500 text-white font-medium flex items-center"
            >
              {t("auth.login", lang)}
            </a>
          ))}
      </header>

      {/* ============ 工具栏 ============ */}
      <div className="flex items-stretch gap-1 px-2 py-1.5 bg-stone-900/80 border-b border-stone-800 overflow-x-auto shrink-0 z-20">
        {TOOLBAR.map((tb, i) => {
          const active = tool === tb.id;
          const label = tb.label[lang];
          return (
            <div key={tb.id} className="relative group/tip shrink-0">
              <button
                className={cn(
                  "w-11 h-11 rounded-xl flex flex-col items-center justify-center gap-0.5 border transition-all",
                  active
                    ? "bg-amber-600/90 border-amber-400 text-white shadow-lg shadow-amber-900/40"
                    : "bg-stone-800/80 border-stone-700/60 text-stone-300 hover:border-stone-500 hover:text-white"
                )}
                onClick={() => {
                  setTool(tb.id);
                  Analytics.toolPick(tb.id);
                }}
              >
                <Icon name={tb.icon} size={17} />
                <span className="text-[9px] leading-none opacity-80">{label}</span>
              </button>
              <Tooltips lang={`${i + 1}. ${label}`} />
            </div>
          );
        })}

        <div className="w-px bg-stone-700/60 mx-1 shrink-0" />

        {/* 方块拾取组 */}
        {groups.map((g) => (
          <div key={g.id} className="relative shrink-0">
            <button
              className={cn(
                "w-11 h-11 rounded-xl flex flex-col items-center justify-center gap-0.5 border transition-all",
                pickerOpen === g.id
                  ? "bg-stone-700 border-stone-500 text-white"
                  : "bg-stone-800/80 border-stone-700/60 text-stone-300 hover:border-stone-500 hover:text-white"
              )}
              onClick={() => setPickerOpen(pickerOpen === g.id ? null : g.id)}
            >
              <Icon name={g.icon} size={17} />
              <span className="text-[9px] leading-none opacity-80">{g.label}</span>
            </button>
            {pickerOpen === g.id && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setPickerOpen(null)} />
                <div className="absolute left-0 top-full mt-1 z-40 grid grid-cols-4 gap-1 rounded-xl border border-stone-700 bg-stone-900/95 backdrop-blur p-1.5 shadow-2xl shadow-black/50 w-48">
                  {g.items.map((it) => (
                    <button
                      key={it.id}
                      className={cn(
                        "w-10 h-10 rounded-lg flex flex-col items-center justify-center gap-0.5 border transition-all",
                        tool === it.id
                          ? "bg-amber-600/90 border-amber-400 text-white"
                          : "bg-stone-800/80 border-stone-700/60 text-stone-300 hover:border-stone-500"
                      )}
                      title={it.label}
                      onClick={() => {
                        setTool(it.id as ToolId);
                        setPickerOpen(null);
                        Analytics.toolPick(it.id);
                      }}
                    >
                      <Icon name={it.icon} size={15} />
                      <span className="text-[8px] leading-none opacity-80 scale-90">{it.label}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        ))}

        <div className="w-px bg-stone-700/60 mx-1 shrink-0" />

        {/* 旋转 / 属性 */}
        <button
          className="w-11 h-11 rounded-xl flex flex-col items-center justify-center gap-0.5 border bg-stone-800/80 border-stone-700/60 text-stone-300 hover:border-stone-500 hover:text-white transition-all shrink-0"
          onClick={() => rotateCustom(1)}
          title={t("tool.rotate", lang)}
        >
          <Icon name="rotate" size={17} />
          <span className="text-[9px] leading-none opacity-80">{t("tool.rotate", lang)}</span>
        </button>

        <div className="flex-1" />

        {/* 状态栏信息 */}
        <div className="hidden md:flex items-center gap-3 pr-1 text-[11px] text-stone-500 shrink-0">
          <span>
            {t("hud.tick", lang)}: <b className="text-stone-300">{tickCount}</b>
          </span>
          <span>
            {t("hud.blocks", lang)}: <b className="text-stone-300">{engine.blocks.size}</b>
          </span>
          <span className="max-w-56 truncate">{status}</span>
        </div>
      </div>

      {/* ============ 主区 ============ */}
      <div className="flex-1 flex min-h-0 relative">
        {/* 画布 */}
        <div
          ref={wrapRef}
          className="flex-1 relative overflow-hidden touch-none"
          onContextMenu={(e) => e.preventDefault()}
        >
          <canvas
            ref={canvasRef}
            className="absolute inset-0 cursor-crosshair"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onWheel={onWheel}
            onDoubleClick={(ev) => {
              const cell = screenToCell(ev.nativeEvent.offsetX, ev.nativeEvent.offsetY);
              if (cell) {
                const b = engineRef.current.getBlock(cell.x, cell.y, cell.z);
                if (b && (b.type === REPEATER || b.type === COMPARATOR || b.type === NOTE)) {
                  setPropsFor(`${cell.x},${cell.y},${cell.z}`);
                }
              }
            }}
          />
          {propsBlock && (
            <CellPropsPanel
              block={propsBlock}
              lang={lang}
              onClose={() => setPropsFor(null)}
              onChange={(mut) => {
                pushHistory();
                mut(propsBlock);
                engineRef.current.markDirtyAround(propsBlock.x, propsBlock.y, propsBlock.z);
                engineRef.current.step();
                syncFromEngine();
              }}
            />
          )}

          {/* 画布角标 */}
          <div className="absolute left-2 bottom-2 text-[10px] text-stone-600 pointer-events-none">
            {title} · {engine.cols}×{engine.rows}×{engine.layers}
          </div>

          {/* 移动端的浮动目录按钮 */}
          <button
            className="absolute right-3 bottom-3 md:hidden w-11 h-11 rounded-full bg-amber-600 text-white shadow-xl flex items-center justify-center"
            onClick={() => setMobileCatalogOpen(true)}
          >
            <Icon name="grid" size={18} />
          </button>
        </div>

        {/* 图层面板 */}
        <LayersPanel
          lang={lang}
          layers={layers}
          activeLayer={activeLayer}
          layerCount={engine.layers}
          onSelect={setActiveLayer}
          onResizeLayers={resizeLayers}
          onResizePlane={resizePlane}
          cols={engine.cols}
          rows={engine.rows}
        />
      </div>

      {/* ============ 弹窗们 ============ */}
      <CatalogDialog
        open={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        tab={catalogTab}
        onTabChange={setCatalogTab}
        lang={lang}
        isAuthenticated={isAuthenticated}
        isAdmin={isAdmin}
        onOpen={(name, data, id) => {
          openData(name, data, id);
          setCatalogOpen(false);
        }}
        onDeleteProject={() => {
          setProjectId(null);
          utils.projects.mine.invalidate();
        }}
      />
      <ExamplesDialog
        open={examplesOpen}
        onClose={() => setExamplesOpen(false)}
        lang={lang}
        onOpen={(name, data) => {
          openData(name, data, null);
          setExamplesOpen(false);
        }}
      />
      <CatalogDialog
        open={cloudTemplatesOpen}
        onClose={() => setCloudTemplatesOpen(false)}
        tab="templates"
        onTabChange={() => void 0}
        lang={lang}
        isAuthenticated={isAuthenticated}
        isAdmin={isAdmin}
        onOpen={(name, data, id) => {
          openData(name, data, id);
          setCloudTemplatesOpen(false);
        }}
        onDeleteProject={() => void 0}
      />
      <ShareDialog open={shareOpen} onClose={() => setShareOpen(false)} url={shareUrl} lang={lang} />
      <EmbedDialog open={embedOpen} onClose={() => setEmbedOpen(false)} projectId={projectId} lang={lang} />
      <PublishWorkDialog
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        lang={lang}
        projectId={projectId}
        projectName={projectName}
        data={circuitData()}
        isAuthenticated={isAuthenticated}
        publishMut={publishMut}
      />
      <MobileCatalogSheet
        open={mobileCatalogOpen}
        onClose={() => setMobileCatalogOpen(false)}
        lang={lang}
        templateGroups={templateGroups}
        onInsert={insertSubcircuit}
        onOpenTemplate={(name, data) => {
          openData(name, data, null);
          setMobileCatalogOpen(false);
        }}
      />
      <AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} lang={lang} />
      <ExportDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        lang={lang}
        onExportJson={exportJson}
        onExportNbt={exportNbt}
        onExportSchem={exportSchem}
        onExportPng={exportPng}
      />
      <ConfirmDialog
        open={clearConfirmOpen}
        onClose={() => setClearConfirmOpen(false)}
        onConfirm={() => {
          doClear();
          setClearConfirmOpen(false);
        }}
        title={t("menu.clear", lang)}
        message={t("confirm.clear", lang)}
        lang={lang}
      />
      <ConfirmDialog
        open={autoNewOpen}
        onClose={() => setAutoNewOpen(false)}
        onConfirm={() => {
          setProjectId(null);
          setProjectName(autoNewName || t("app.untitled", lang));
          applyBlocks(new Map());
          setHistory({ undo: [], redo: [] });
          historyRef.current = { undo: [], redo: [] };
          setDirty(false);
          setAutoNewOpen(false);
        }}
        title={t("menu.new", lang)}
        message={t("confirm.new", lang)}
        lang={lang}
        inputValue={autoNewName}
        onInputChange={setAutoNewName}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.nbt,.schem,.schematic"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportFile(f);
          e.target.value = "";
        }}
      />
    </div>
  );
}

import { useEffect, useRef } from "react";
import { Link, useNavigate } from "react-router";
import AppHeader from "@/components/AppHeader";
import { CircuitPreview } from "@/components/CircuitCard";
import { EXAMPLES } from "@/game/examples";
import { World } from "@/game/engine";
import { drawWorld, type Camera } from "@/game/renderer";
import { Button } from "@/components/ui/button";
import { ArrowRight, Cpu, Grid3X3, Save, Share2, Zap } from "lucide-react";

/** 首页顶部实时运行的示例电路（火把闪烁器 + 中继器延迟链 + 侦测器门铃） */
function buildDemoWorld(): World {
  const w = new World();
  // 火把闪烁器：火把点亮身旁的粉，粉经 (0,0,1) 弱充能方块反相熄灭火把（与「火把闪烁时钟」示例同构）
  w.place(0, 0, 0, { t: "block", f: 0 });
  w.place(1, 0, 0, { t: "torch", f: 3, w: true });
  w.place(1, 0, 1, { t: "dust", f: 0 });
  w.place(0, 0, 1, { t: "dust", f: 0 });
  w.place(1, 0, 2, { t: "dust", f: 0 });
  w.place(1, 0, 3, { t: "dust", f: 0 });
  w.place(1, 0, 4, { t: "lamp", f: 0 });
  // 拉杆 -> 中继器链 -> 灯
  w.place(4, 0, 2, { t: "lever", f: 0, on: true });
  w.place(5, 0, 2, { t: "repeater", f: 1, d: 2 });
  w.place(6, 0, 2, { t: "repeater", f: 1, d: 2 });
  w.place(7, 0, 2, { t: "repeater", f: 1, d: 2 });
  w.place(8, 0, 2, { t: "repeater", f: 1, d: 4 });
  w.place(9, 0, 2, { t: "dust", f: 0 });
  w.place(10, 0, 2, { t: "lamp", f: 0 });
  // 侦测器（脸朝东观察空气，放置时产生一次基线脉冲）-> 背面西侧的音符盒
  w.place(4, 0, 0, { t: "observer", f: 1 });
  w.place(3, 0, 0, { t: "note_block", f: 0 });
  w.place(5, 0, 1, { t: "dust", f: 0 });
  w.place(6, 0, 1, { t: "dust", f: 0 });
  return w;
}

function HeroCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);
  const worldRef = useRef<World | null>(null);
  useEffect(() => {
    if (!worldRef.current) worldRef.current = buildDemoWorld();
    const world = worldRef.current;
    const camera: Camera = { x: 24, y: 36, zoom: 1.5 };
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const loop = (now: number) => {
      acc += now - last;
      last = now;
      while (acc >= 100) {
        world.step();
        acc -= 100;
      }
      const canvas = ref.current;
      if (canvas) {
        const dpr = window.devicePixelRatio || 1;
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (canvas.width !== w * dpr) {
          canvas.width = w * dpr;
          canvas.height = h * dpr;
        }
        const ctx = canvas.getContext("2d")!;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawWorld(ctx, world, { layer: 0, camera, width: w, height: h, projectAll: true });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} className="h-full w-full" aria-hidden />;
}

const TRAITS = [
  { icon: Grid3X3, title: "网格画布", text: "俯视网格 + 300 个图层，拖动连铺、双指缩放，残影显示下方各层。" },
  { icon: Zap, title: "真实 tick 模拟", text: "信号衰减、火把反相、中继器锁存、比较器运算——按红石刻逐步推演。" },
  { icon: Cpu, title: "16 种元件", text: "从红石粉到侦测器、活塞、铜灯、容器，覆盖常用生存电路需求。" },
  { icon: Save, title: "云端保存", text: "登录后电路存入云端，换设备也能继续改。" },
  { icon: Share2, title: "一键分享", text: "生成公开链接，任何人都能打开、运行、克隆你的设计。" },
];

export default function Home() {
  const navigate = useNavigate();

  return (
    <div className="min-h-dvh bg-background">
      <AppHeader />

      {/* Hero */}
      <section className="border-b border-border">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-14 md:grid-cols-[1.1fr_1fr] md:items-center md:py-20">
          <div>
            <div className="label-caps mb-4 flex items-center gap-2">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-primary" />
              MINECRAFT · CIRCUIT SIMULATOR
            </div>
            <h1 className="font-pixel text-2xl leading-snug text-foreground sm:text-3xl">
              REDSTONE
              <span className="text-primary">LAB</span>
            </h1>
            <p className="mt-4 text-xl font-semibold leading-relaxed sm:text-2xl">
              在浏览器里设计、运行
              <br />
              《我的世界》红石电路
            </p>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-muted-foreground">
              铺线、放元件、扳下拉杆——信号按游戏里的红石刻真实传播。
              时钟、门锁、计算器，先在网页里调通，再进游戏照抄。
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Button size="lg" className="h-11 rounded-full px-6" onClick={() => navigate("/editor")}>
                打开编辑器 <ArrowRight className="ml-1 h-4 w-4" />
              </Button>
              <Button size="lg" variant="secondary" className="h-11 rounded-full px-6" asChild>
                <a href="#examples">查看示例</a>
              </Button>
            </div>
            <div className="mt-6 flex items-center gap-2 text-[11px] text-muted-foreground">
              <span className="pulse-dot inline-block h-2 w-2 rounded-full bg-signal text-signal" />
              电路正在实时模拟运行（10 RT/s）
            </div>
          </div>
          <div className="overflow-hidden rounded-sm border border-border bg-canvas-bg">
            <div className="flex h-8 items-center gap-2 border-b border-border px-3">
              <span className="h-2 w-2 rounded-full bg-primary/70" />
              <span className="h-2 w-2 rounded-full bg-signal-amber/70" />
              <span className="h-2 w-2 rounded-full bg-signal/70" />
              <span className="ml-2 text-[10px] uppercase tracking-[0.18em] text-muted-foreground">live demo · layer 0</span>
            </div>
            <div className="h-64 sm:h-72">
              <HeroCanvas />
            </div>
          </div>
        </div>
      </section>

      {/* 特性条 */}
      <section className="border-b border-border">
        <div className="mx-auto grid max-w-6xl grid-cols-1 gap-px bg-border px-4 py-px sm:grid-cols-2 lg:grid-cols-5">
          {TRAITS.map((t) => (
            <div key={t.title} className="bg-background py-6 sm:px-5">
              <t.icon className="h-4 w-4 text-primary" />
              <div className="mt-2 text-sm font-medium">{t.title}</div>
              <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{t.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 示例电路 */}
      <section id="examples" className="mx-auto max-w-6xl px-4 py-12">
        <div className="mb-6 flex items-end justify-between">
          <div>
            <div className="label-caps mb-1">EXAMPLES</div>
            <h2 className="text-lg font-semibold">示例电路</h2>
          </div>
          <span className="text-[11px] text-muted-foreground">{EXAMPLES.length} 个内置示例</span>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {EXAMPLES.map((e) => (
            <div
              key={e.key}
              className="group flex flex-col overflow-hidden rounded-sm border border-border bg-card transition-colors duration-150 hover:border-accent-foreground/40"
            >
              <Link to={`/editor?example=${e.key}`} className="block">
                <CircuitPreview data={e.data} className="aspect-[8/5] w-full" />
              </Link>
              <div className="flex flex-1 flex-col gap-1 p-3">
                <Link to={`/editor?example=${e.key}`} className="truncate text-sm font-medium hover:text-primary">
                  {e.name}
                </Link>
                <p className="line-clamp-2 text-[12px] leading-relaxed text-muted-foreground">{e.description}</p>
                <div className="mt-auto pt-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2.5 text-[11px]"
                    onClick={() => navigate(`/editor?example=${e.key}`)}
                  >
                    在编辑器中打开 <ArrowRight className="ml-1 h-3 w-3" />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-6 text-[11px] text-muted-foreground">
          <span className="font-pixel text-[9px] text-foreground/60">REDSTONE LAB</span>
          <span>非官方工具 · 与 Mojang / Microsoft 无关 · 模拟存在简化，以游戏实测为准</span>
        </div>
      </footer>
    </div>
  );
}

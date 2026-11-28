import { eq } from "drizzle-orm";
import { getDb } from "../api/queries/connection";
import { circuits, users } from "./schema";
import { World } from "../src/game/engine";
import type { PlacedCell } from "@contracts/types";

type Cell = [number, number, number, PlacedCell];

/** 示例 1：火把闪烁时钟 */
function torchClock(): Cell[] {
  return [
    [0, 0, 0, { t: "block", f: 0 }],
    [1, 0, 0, { t: "torch", f: 3, w: true }],
    [0, 1, 0, { t: "dust", f: 0 }],
    [1, 1, 0, { t: "dust", f: 0 }],
    [1, 1, 1, { t: "dust", f: 0 }],
    [1, 1, 2, { t: "dust", f: 0 }],
    [1, 1, 3, { t: "lamp", f: 0 }],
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
  const cells: Cell[] = [
    [0, 0, 0, { t: "button", f: 0 }],
    [1, 0, 0, { t: "repeater", f: 1, d: 2 }],
    [2, 0, 0, { t: "repeater", f: 1, d: 2 }],
    [3, 0, 0, { t: "repeater", f: 1, d: 4 }],
    [4, 0, 0, { t: "dust", f: 0 }],
    [5, 0, 0, { t: "lamp", f: 0 }],
    [2, 0, 1, { t: "dust", f: 0 }],
    [2, 0, 2, { t: "sticky_piston", f: 0 }],
    [4, 0, 1, { t: "dust", f: 0 }],
    [4, 0, 2, { t: "note_block", f: 0 }],
  ];
  return cells;
}

function serialize(cells: Cell[]): string {
  const w = new World();
  for (const [x, y, z, c] of cells) w.place(x, y, z, c);
  return JSON.stringify(w.toJSON());
}

async function seed() {
  const db = getDb();
  console.log("Seeding database...");

  const UNION_ID = "redstone-lab-official-demo";
  let [demoUser] = await db.select().from(users).where(eq(users.unionId, UNION_ID)).limit(1);
  if (!demoUser) {
    const [r] = await db.insert(users).values({ unionId: UNION_ID, name: "Redstone Lab 官方" });
    demoUser = { id: Number(r.insertId) } as typeof demoUser;
    console.log("created demo user", demoUser.id);
  }

  const demos = [
    {
      name: "火把闪烁时钟",
      description: "最经典的自激时钟：红石火把被自己点亮的方块反相熄灭，循环往复。运行模拟即可看到红石灯以 4RT 周期闪烁，是各种自动装置的节拍源。",
      cells: torchClock(),
      views: 128,
    },
    {
      name: "侦测器对拍时钟",
      description: "两个侦测器面对面放置，互相检测对方的脉冲变化，形成高频自激振荡。两侧红石灯交替闪烁，上方音符盒随之发声。",
      cells: observerClock(),
      views: 96,
    },
    {
      name: "按钮延迟链 · 活塞门铃",
      description: "按下按钮，信号沿中继器链逐级延迟传递：先点亮红石灯，途中触发粘性活塞，末端敲响音符盒。用交互工具点击按钮试试。",
      cells: buttonDelayChain(),
      views: 64,
    },
  ];

  for (const d of demos) {
    const [existing] = await db
      .select({ id: circuits.id })
      .from(circuits)
      .where(eq(circuits.name, d.name))
      .limit(1);
    if (existing) {
      await db
        .update(circuits)
        .set({ data: serialize(d.cells), description: d.description })
        .where(eq(circuits.id, existing.id));
      console.log("updated:", d.name);
      continue;
    }
    await db.insert(circuits).values({
      userId: demoUser.id,
      name: d.name,
      description: d.description,
      data: serialize(d.cells),
      isPublic: "1",
      views: d.views,
    });
    console.log("seeded:", d.name);
  }

  console.log("Done.");
  process.exit(0);
}

seed().catch((e) => {
  console.error(e);
  process.exit(1);
});

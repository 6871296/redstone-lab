import { describe, expect, it } from "vitest";
import { World, keyOf } from "./engine";

describe("红石引擎", () => {
  it("拉杆 -> 红石粉 -> 红石灯：信号衰减与开关", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "lever", f: 0, on: true });
    for (let i = 1; i <= 5; i++) w.place(i, 0, 0, { t: "dust", f: 0 });
    w.place(6, 0, 0, { t: "lamp", f: 0 });
    w.step(); w.step();
    expect(w.cells.get(keyOf(1, 0, 0))!.power).toBe(15);
    expect(w.cells.get(keyOf(5, 0, 0))!.power).toBe(11);
    expect(w.cells.get(keyOf(6, 0, 0))!.lit).toBe(true);
    w.interact(0, 0, 0);
    w.step(); w.step();
    expect(w.cells.get(keyOf(1, 0, 0))!.power).toBe(0);
    expect(w.cells.get(keyOf(6, 0, 0))!.lit).toBe(false);
  });

  it("火把闪烁器自激振荡", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "block", f: 0 });
    w.place(1, 0, 0, { t: "torch", f: 3, w: true });
    w.place(0, 1, 0, { t: "dust", f: 0 });
    w.place(1, 1, 0, { t: "dust", f: 0 });
    const states: boolean[] = [];
    for (let i = 0; i < 12; i++) {
      w.step();
      states.push(w.cells.get(keyOf(1, 0, 0))!.lit);
    }
    const flips = states.filter((s, i) => i > 0 && s !== states[i - 1]).length;
    expect(flips).toBeGreaterThanOrEqual(3);
  });

  it("火把充能同层相邻的红石粉（地面与附墙）", () => {
    // 立于地面的火把
    const w = new World();
    w.place(0, 0, 0, { t: "torch", f: 0 });
    w.place(1, 0, 0, { t: "dust", f: 0 });
    w.place(2, 0, 0, { t: "lamp", f: 0 });
    for (let i = 0; i < 3; i++) w.step();
    expect(w.cells.get(keyOf(1, 0, 0))!.power).toBe(15);
    expect(w.cells.get(keyOf(2, 0, 0))!.lit).toBe(true);

    // 附墙火把同样供能侧面的粉
    const w2 = new World();
    w2.place(0, 0, 0, { t: "block", f: 0 });
    w2.place(1, 0, 0, { t: "torch", f: 3, w: true }); // 附着在西侧方块上
    w2.place(2, 0, 0, { t: "dust", f: 0 });
    for (let i = 0; i < 3; i++) w2.step();
    expect(w2.cells.get(keyOf(2, 0, 0))!.power).toBe(15);
  });

  it("中继器按档位延迟", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "lever", f: 0, on: true });
    w.place(1, 0, 0, { t: "repeater", f: 1, d: 4 });
    w.place(2, 0, 0, { t: "dust", f: 0 });
    w.place(3, 0, 0, { t: "lamp", f: 0 });
    w.step(); w.step(); w.step();
    expect(w.cells.get(keyOf(3, 0, 0))!.lit).toBe(false);
    w.step(); w.step();
    expect(w.cells.get(keyOf(3, 0, 0))!.lit).toBe(true);
  });

  it("侦测器对拍时钟自激振荡", () => {
    const w = new World();
    w.place(2, 0, 0, { t: "observer", f: 1 });
    w.place(3, 0, 0, { t: "observer", f: 3 });
    w.place(1, 0, 0, { t: "lamp", f: 0 });
    w.place(4, 0, 0, { t: "lamp", f: 0 });
    const a: string[] = [];
    const b: string[] = [];
    for (let i = 0; i < 24; i++) {
      w.step();
      a.push(w.cells.get(keyOf(1, 0, 0))!.lit ? "1" : "0");
      b.push(w.cells.get(keyOf(4, 0, 0))!.lit ? "1" : "0");
    }
    const flips =
      a.filter((s, i) => i > 0 && s !== a[i - 1]).length +
      b.filter((s, i) => i > 0 && s !== b[i - 1]).length;
    expect(flips).toBeGreaterThanOrEqual(6);
  });

  it("火把附着在被充能方块上时熄灭", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "lever", f: 0, on: true });
    w.place(0, 1, 0, { t: "block", f: 0 });
    w.place(0, 2, 0, { t: "torch", f: 0 });
    for (let i = 0; i < 4; i++) w.step();
    expect(w.cells.get(keyOf(0, 2, 0))!.lit).toBe(false);
  });

  it("火把附着模式：立于地面不受侧方块充能影响，依附侧墙则被反相", () => {
    // 侧方块被充能
    const mk = (wall: boolean) => {
      const w = new World();
      w.place(0, 0, 0, { t: "lever", f: 0, on: true });
      w.place(1, 0, 0, { t: "block", f: 0 }); // 被拉杆充能
      w.place(2, 0, 0, { t: "torch", f: 3, w: wall }); // 朝向=西
      return w;
    };
    const floor = mk(false);
    for (let i = 0; i < 4; i++) floor.step();
    expect(floor.cells.get(keyOf(2, 0, 0))!.lit).toBe(true); // 立于地面：不受影响
    const wallW = mk(true);
    for (let i = 0; i < 4; i++) wallW.step();
    expect(wallW.cells.get(keyOf(2, 0, 0))!.lit).toBe(false); // 依附侧墙：被熄灭
  });

  it("火把附着模式序列化往返", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "torch", f: 1, w: true });
    const w2 = World.fromJSON(w.toJSON());
    expect(w2.cells.get(keyOf(0, 0, 0))!.wall).toBe(true);
  });

  it("比较器减法：14 - 15 = 0", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "lever", f: 0, on: true });
    w.place(1, 0, 0, { t: "dust", f: 0 });
    w.place(2, 0, 0, { t: "dust", f: 0 });
    w.place(3, 0, 0, { t: "comparator", f: 1, m: "subtract" });
    w.place(4, 0, 0, { t: "dust", f: 0 });
    w.place(3, 0, 1, { t: "dust", f: 0 });
    w.place(3, 0, 2, { t: "lever", f: 0, on: true });
    for (let i = 0; i < 5; i++) w.step();
    expect(w.cells.get(keyOf(3, 0, 0))!.output).toBe(0);
  });

  it("按钮输出 10RT 脉冲", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "button", f: 0 });
    w.place(1, 0, 0, { t: "lamp", f: 0 });
    w.interact(0, 0, 0);
    w.step();
    expect(w.cells.get(keyOf(1, 0, 0))!.lit).toBe(true);
    for (let i = 0; i < 12; i++) w.step();
    expect(w.cells.get(keyOf(1, 0, 0))!.lit).toBe(false);
  });

  it("电路序列化往返", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "lever", f: 2, on: true });
    w.place(1, 0, 0, { t: "repeater", f: 1, d: 3 });
    const json = JSON.stringify(w.toJSON());
    const w2 = World.fromJSON(JSON.parse(json));
    expect(w2.cells.get(keyOf(0, 0, 0))!.on).toBe(true);
    expect(w2.cells.get(keyOf(1, 0, 0))!.d).toBe(3);
  });

  it("标靶被相邻红石粉强充能并转发信号（吸引转向）", () => {
    const w = new World();
    // 拉杆 -> 粉 -> 标靶 -> 粉 -> 灯：标靶把信号接力到另一侧
    w.place(0, 0, 0, { t: "lever", f: 0, on: true });
    w.place(1, 0, 0, { t: "dust", f: 0 });
    w.place(2, 0, 0, { t: "target", f: 0 });
    w.place(3, 0, 0, { t: "dust", f: 0 });
    w.place(4, 0, 0, { t: "lamp", f: 0 });
    w.step(); w.step();
    const target = w.cells.get(keyOf(2, 0, 0))!;
    expect(target.strong).toBe(15); // 粉(15) 指向标靶 = 强充能
    expect(w.cells.get(keyOf(3, 0, 0))!.power).toBe(15); // 强充能方块点亮另一侧的粉
    expect(w.cells.get(keyOf(4, 0, 0))!.lit).toBe(true);
  });

  it("普通实体方块不转发红石粉信号（与标靶区分）", () => {
    const w = new World();
    // 同样结构换成实体方块：粉只弱充能它，另一侧的粉不会被点亮
    w.place(0, 0, 0, { t: "lever", f: 0, on: true });
    w.place(1, 0, 0, { t: "dust", f: 0 });
    w.place(2, 0, 0, { t: "block", f: 0 });
    w.place(3, 0, 0, { t: "dust", f: 0 });
    w.place(4, 0, 0, { t: "lamp", f: 0 });
    w.step(); w.step();
    const block = w.cells.get(keyOf(2, 0, 0))!;
    expect(block.power).toBeGreaterThan(0); // 弱充能
    expect(block.strong).toBe(0); // 同层粉不强充能普通方块
    expect(w.cells.get(keyOf(3, 0, 0))!.power).toBe(0);
    expect(w.cells.get(keyOf(4, 0, 0))!.lit).toBe(false);
  });
});

describe("边界用例补充", () => {
  it("比较器：比较模式与减法模式", () => {
    const w = new World();
    // 背后输入 10，侧面输入 5
    w.place(-2, 0, 0, { t: "lever", f: 1, on: true });
    for (let i = 0; i < 5; i++) w.place(-1 + i, 0, 0, { t: "dust", f: 0 }); // -1..3 x at z=0? no: place dust from x=-1..3
    // 重新布置：拉杆在 x=-3，粉 -2..-1 共两格，背后信号会衰减；简化用红石块相邻直接给满
    const w2 = new World();
    w2.place(0, 0, 0, { t: "comparator", f: 1 }); // 输出朝东
    w2.place(-1, 0, 0, { t: "lever", f: 0, on: true }); // 背后满信号
    w2.place(1, 0, 0, { t: "dust", f: 0 });
    for (let i = 0; i < 6; i++) w2.step();
    expect(w2.cells.get(keyOf(1, 0, 0))!.power).toBe(15);
    // 切到减法模式，侧面给 15 -> 输出 max(0, 15-15)=0
    w2.interact(0, 0, 0);
    w2.place(0, 0, -1, { t: "lever", f: 0, on: true });
    for (let i = 0; i < 6; i++) w2.step();
    expect(w2.cells.get(keyOf(0, 0, 0))!.output).toBe(0);
    expect(w2.cells.get(keyOf(1, 0, 0))!.power).toBe(0);
  });

  it("侦测器：面前变化触发 1RT 脉冲", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "observer", f: 1 }); // 脸朝东，背面朝西输出
    w.place(-1, 0, 0, { t: "dust", f: 0 });
    w.step(); w.step(); // 建立基线 + INIT 脉冲消化
    const base = w.cells.get(keyOf(-1, 0, 0))!.power;
    w.place(1, 0, 0, { t: "block", f: 0 }); // 脸前放置方块
    let pulsed = false;
    for (let i = 0; i < 5; i++) {
      w.step();
      if (w.cells.get(keyOf(-1, 0, 0))!.power === 15) pulsed = true;
    }
    expect(pulsed).toBe(true);
    expect(base).toBeLessThanOrEqual(15);
  });

  it("按钮：按下输出 1 秒脉冲后自动熄灭", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "button", f: 0 });
    w.place(1, 0, 0, { t: "dust", f: 0 });
    w.interact(0, 0, 0);
    w.step();
    expect(w.cells.get(keyOf(1, 0, 0))!.power).toBe(15);
    for (let i = 0; i < 12; i++) w.step();
    expect(w.cells.get(keyOf(1, 0, 0))!.power).toBe(0);
  });

  it("序列化往返：toJSON/fromJSON 保持一致", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "lever", f: 2, on: true });
    w.place(1, 0, 0, { t: "repeater", f: 1, d: 3 });
    w.place(2, 0, 0, { t: "comparator", f: 0, m: "subtract" });
    w.place(3, 1, 0, { t: "torch", f: 1, w: true });
    const json = w.toJSON();
    const w2 = World.fromJSON(JSON.parse(JSON.stringify(json)));
    const c1 = w2.cells.get(keyOf(0, 0, 0))!;
    expect(c1.t).toBe("lever");
    expect(c1.on).toBe(true);
    expect(w2.cells.get(keyOf(1, 0, 0))!.d).toBe(3);
    expect(w2.cells.get(keyOf(2, 0, 0))!.m).toBe("subtract");
    expect(w2.cells.get(keyOf(3, 1, 0))!.wall).toBe(true);
  });

  it("旧存档兼容：已删除元件被跳过", () => {
    const w = World.fromJSON({
      version: 1,
      cells: {
        "0,0,0": { t: "lever", f: 0, on: true },
        "1,0,0": { t: "pressure_plate", f: 0 } as never,
        "2,0,0": { t: "redstone_block", f: 0 } as never,
        "3,0,0": { t: "dust", f: 0 },
      },
    });
    expect(w.cells.has(keyOf(1, 0, 0))).toBe(false);
    expect(w.cells.has(keyOf(2, 0, 0))).toBe(false);
    expect(w.cells.size).toBe(2);
  });

  it("跨层传导：粉在上一层通过方块爬坡", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "lever", f: 0, on: true });
    w.place(1, 0, 0, { t: "dust", f: 0 });
    w.place(2, 0, 0, { t: "block", f: 0 });
    w.place(2, 1, 0, { t: "dust", f: 0 });
    w.place(3, 1, 0, { t: "dust", f: 0 });
    for (let i = 0; i < 4; i++) w.step();
    expect(w.cells.get(keyOf(2, 1, 0))!.power).toBeGreaterThan(0);
    expect(w.cells.get(keyOf(3, 1, 0))!.power).toBeGreaterThan(0);
  });

  it("玻璃夹断：高度差 1 格的粉不会被玻璃切断，但会被实体方块切断", () => {
    // 上层粉 → 下层粉：目标粉头顶是玻璃 -> 连通；是实体方块 -> 夹断
    const w = new World();
    w.place(0, 0, 0, { t: "lever", f: 0, on: true });
    w.place(1, 0, 0, { t: "dust", f: 0 });
    w.place(2, 0, 0, { t: "glass", f: 0 });
    w.place(2, 1, 0, { t: "dust", f: 0 });
    w.place(3, 1, 0, { t: "glass", f: 0 }); // 下层粉头顶垫玻璃，自身不夹断下层连接
    w.place(3, 0, 0, { t: "dust", f: 0 }); // 下层粉，其上方 (3,1,0) 是玻璃 -> 应保持连通
    for (let i = 0; i < 6; i++) w.step();
    expect(w.cells.get(keyOf(2, 1, 0))!.power).toBeGreaterThan(0);
    expect(w.cells.get(keyOf(3, 0, 0))!.power).toBeGreaterThan(0);

    const w2 = new World();
    w2.place(0, 0, 0, { t: "lever", f: 0, on: true });
    w2.place(1, 0, 0, { t: "dust", f: 0 });
    w2.place(2, 0, 0, { t: "glass", f: 0 });
    w2.place(2, 1, 0, { t: "dust", f: 0 });
    w2.place(3, 1, 0, { t: "block", f: 0 }); // 下层粉头顶是实体方块 -> 夹断
    w2.place(3, 0, 0, { t: "dust", f: 0 });
    for (let i = 0; i < 6; i++) w2.step();
    expect(w2.cells.get(keyOf(2, 1, 0))!.power).toBeGreaterThan(0);
    expect(w2.cells.get(keyOf(3, 0, 0))!.power).toBe(0);
  });

  it("玻璃不被充能：红石粉穿过玻璃但不点亮玻璃自身", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "lever", f: 0, on: true });
    w.place(1, 0, 0, { t: "glass", f: 0 });
    for (let i = 0; i < 4; i++) w.step();
    const g = w.cells.get(keyOf(1, 0, 0))!;
    expect(g.power).toBe(0);
    expect(g.strong).toBe(0);
  });
});

describe("铜灯与容器", () => {
  it("铜灯是 T 触发器：充能点亮，断电保持，再充能熄灭", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "lever", f: 0, on: true });
    w.place(1, 0, 0, { t: "copper_bulb", f: 0 });
    w.step();
    const bulb = w.cells.get(keyOf(1, 0, 0))!;
    expect(bulb.lit).toBe(true); // 第一次充能 -> 点亮
    w.interact(0, 0, 0); // 断电
    w.step();
    expect(bulb.lit).toBe(true); // 断电后保持亮
    w.interact(0, 0, 0); // 再充能
    w.step();
    expect(bulb.lit).toBe(false); // 熄灭
    w.interact(0, 0, 0); // 断电
    w.step();
    expect(bulb.lit).toBe(false); // 保持灭
    w.interact(0, 0, 0); // 第三次充能
    w.step();
    expect(bulb.lit).toBe(true); // 再次点亮
  });

  it("容器：比较器对准输出所设容量", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "container", f: 0 });
    // 点 5 下 -> 容量 5
    for (let i = 0; i < 5; i++) w.interact(0, 0, 0);
    expect(w.cells.get(keyOf(0, 0, 0))!.n).toBe(5);
    // 比较器背对容器（脸朝东，背后是西侧容器）
    w.place(1, 0, 0, { t: "comparator", f: 1 });
    w.place(2, 0, 0, { t: "dust", f: 0 });
    for (let i = 0; i < 6; i++) w.step();
    expect(w.cells.get(keyOf(1, 0, 0))!.output).toBe(5);
    expect(w.cells.get(keyOf(2, 0, 0))!.power).toBe(5);
    // 容量 0 时输出 0
    const c = w.cells.get(keyOf(0, 0, 0))!;
    c.n = 0;
    for (let i = 0; i < 6; i++) w.step();
    expect(w.cells.get(keyOf(1, 0, 0))!.output).toBe(0);
  });

  it("容器容量循环 0-15 并序列化", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "container", f: 0 });
    for (let i = 0; i < 16; i++) w.interact(0, 0, 0);
    expect(w.cells.get(keyOf(0, 0, 0))!.n).toBe(0);
    for (let i = 0; i < 12; i++) w.interact(0, 0, 0);
    const json = w.toJSON();
    expect(json.cells["0,0,0"].n).toBe(12);
    const w2 = World.fromJSON(JSON.parse(JSON.stringify(json)));
    expect(w2.cells.get(keyOf(0, 0, 0))!.n).toBe(12);
  });
});

describe("放置支撑判定", () => {
  it("第 0 层视为地面，不完整方块可直接放置", () => {
    const w = new World();
    for (const t of ["lever", "button", "dust", "repeater", "comparator", "observer", "container"] as const) {
      expect(w.canPlace(0, 0, 0, { t, f: 0 })).toBe(true);
    }
    expect(w.canPlace(0, 0, 0, { t: "torch", f: 0 })).toBe(true);
  });

  it("第 1 层以上：下方是完整方块才允许放置", () => {
    const w = new World();
    // 悬空：不允许
    expect(w.canPlace(0, 1, 0, { t: "lever", f: 0 })).toBe(false);
    expect(w.canPlace(0, 1, 0, { t: "dust", f: 0 })).toBe(false);
    expect(w.canPlace(0, 1, 0, { t: "repeater", f: 0 })).toBe(false);
    expect(w.canPlace(0, 1, 0, { t: "comparator", f: 0 })).toBe(false);
    // 下方是粉/火把/拉杆（不完整方块）：不允许
    w.place(0, 0, 0, { t: "dust", f: 0 });
    expect(w.canPlace(0, 1, 0, { t: "lever", f: 0 })).toBe(false);
    w.place(0, 0, 0, { t: "torch", f: 0 });
    expect(w.canPlace(0, 1, 0, { t: "dust", f: 0 })).toBe(false);
    // 下方是完整方块：允许
    for (const t of ["block", "glass", "lamp", "copper_bulb", "piston", "sticky_piston", "note_block"] as const) {
      w.place(0, 0, 0, { t, f: 0 });
      expect(w.canPlace(0, 1, 0, { t: "lever", f: 0 })).toBe(true);
      expect(w.canPlace(0, 1, 0, { t: "dust", f: 0 })).toBe(true);
      expect(w.canPlace(0, 1, 0, { t: "comparator", f: 0 })).toBe(true);
    }
  });

  it("侧插火把：附着方向必须是完整方块", () => {
    const w = new World();
    // 附着方向（东）无方块：不允许
    expect(w.canPlace(0, 0, 0, { t: "torch", f: 1, w: true })).toBe(false);
    // 附着方向是粉（不完整）：不允许
    w.place(1, 0, 0, { t: "dust", f: 0 });
    expect(w.canPlace(0, 0, 0, { t: "torch", f: 1, w: true })).toBe(false);
    // 附着方向是实体方块：允许
    w.place(1, 0, 0, { t: "block", f: 0 });
    expect(w.canPlace(0, 0, 0, { t: "torch", f: 1, w: true })).toBe(true);
    // 换方向附着：该方向无方块则不允许
    expect(w.canPlace(0, 0, 0, { t: "torch", f: 3, w: true })).toBe(false);
  });

  it("完整方块自身不受支撑限制", () => {
    const w = new World();
    for (const t of ["block", "glass", "lamp", "copper_bulb", "piston", "sticky_piston", "note_block", "target"] as const) {
      expect(w.canPlace(0, 5, 0, { t, f: 0 })).toBe(true);
    }
  });
});

describe("帧静态判定", () => {
  it("稳定电路：信号传播完成后出现静态帧", () => {
    // 拉杆(开) -> 中继器 -> 红石粉 -> 灯：几 tick 后必然稳定
    const w = new World();
    w.place(0, 0, 0, { t: "lever", f: 0, on: true });
    w.place(1, 0, 0, { t: "repeater", f: 1, d: 2 });
    w.place(2, 0, 0, { t: "dust", f: 0 });
    w.place(3, 0, 0, { t: "lamp", f: 0 });
    let prev = w.stateSignature();
    let staticTick = -1;
    for (let t = 1; t <= 20; t++) {
      w.step();
      const sig = w.stateSignature();
      if (sig === prev) { staticTick = t; break; }
      prev = sig;
    }
    expect(staticTick).toBeGreaterThan(0); // 前 20 tick 内必定稳定
  });

  it("振荡电路：火把闪烁器持续为动态帧", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "block", f: 0 });
    w.place(1, 0, 0, { t: "torch", f: 3, w: true });
    w.place(0, 1, 0, { t: "dust", f: 0 });
    w.place(1, 1, 0, { t: "dust", f: 0 });
    let prev = w.stateSignature();
    let staticCount = 0;
    for (let t = 1; t <= 12; t++) {
      w.step();
      const sig = w.stateSignature();
      if (sig === prev) staticCount++;
      prev = sig;
    }
    expect(staticCount).toBe(0); // 振荡器永远到不了静态
  });

  it("空画布第一步即静态", () => {
    const w = new World();
    const prev = w.stateSignature();
    w.step();
    expect(w.stateSignature()).toBe(prev);
  });

  it("签名与快照一致：同一状态不同世界签名相同", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "lever", f: 0, on: true });
    w.place(1, 0, 0, { t: "dust", f: 0 });
    w.step(); w.step();
    const w2 = new World();
    w2.restoreSnapshot(w.snapshot());
    expect(w2.stateSignature()).toBe(w.stateSignature());
  });

  it("侦测器：观察静止空气只在放置时产生一次基线脉冲", () => {
    const w = new World();
    w.place(0, 0, 0, { t: "observer", f: 1 });
    const pulseTicks: number[] = [];
    for (let t = 0; t < 10; t++) {
      w.step();
      const o = w.cells.get(keyOf(0, 0, 0))!;
      if (w.tick < o.pulseUntil) pulseTicks.push(w.tick);
    }
    // "INIT" 基线只触发一次：pulseUntil = tick+2，恰好覆盖 2 个 tick
    expect(pulseTicks).toEqual([1, 2]);
  });

  it("侦测器对拍：双侦测器互相触发形成持续振荡", () => {
    const w = new World();
    w.place(2, 0, 0, { t: "observer", f: 1 });
    w.place(3, 0, 0, { t: "observer", f: 3 });
    w.place(1, 0, 0, { t: "lamp", f: 0 });
    w.place(4, 0, 0, { t: "lamp", f: 0 });
    const a: boolean[] = [];
    const b: boolean[] = [];
    for (let t = 0; t < 20; t++) {
      w.step();
      a.push(w.cells.get(keyOf(1, 0, 0))!.lit);
      b.push(w.cells.get(keyOf(4, 0, 0))!.lit);
    }
    const flips = (arr: boolean[]) => arr.filter((s, i) => i > 0 && s !== arr[i - 1]).length;
    expect(flips(a)).toBeGreaterThanOrEqual(3);
    expect(flips(b)).toBeGreaterThanOrEqual(3);
  });

  it("侦测器：观察格变化触发脉冲，指向背面的灯被点亮", () => {
    const w = new World();
    w.place(1, 0, 0, { t: "observer", f: 1 }); // 脸朝东，背面朝西
    w.place(0, 0, 0, { t: "lamp", f: 0 });
    // 前几 tick 消耗掉放置基线脉冲，等灯灭
    for (let t = 0; t < 4; t++) w.step();
    expect(w.cells.get(keyOf(0, 0, 0))!.lit).toBe(false);
    // 脸前（东侧）放一个方块：状态变化 → 脉冲
    w.place(2, 0, 0, { t: "block", f: 0 });
    w.step();
    expect(w.cells.get(keyOf(0, 0, 0))!.lit).toBe(true);
  });
});

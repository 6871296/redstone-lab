# Redstone Lab · 红石电路实验室

![Redstone Lab 封面](./redstone-lab-social-card.png)

> [English README → README.en.md](README.en.md)

在浏览器里设计、运行并调试《我的世界》（Minecraft）红石电路的全栈网页应用。
铺线、放元件、扳下拉杆——信号按照游戏里的红石刻（Redstone Tick，1 RT = 0.1 s）真实传播；
时钟、门锁、计算器，先在网页里调通，再进游戏照抄。

## 功能特性

- **网格画布**：俯视网格 + 8 个图层（Y=0~7），拖动连铺、滚轮/双指缩放，下方图层以残影显示（每远一层透明度减半），红石粉可跨层连接。
- **真实 tick 模拟**：信号衰减（0~15）、红石火把反相、中继器延迟/锁存、比较器减法/测容、侦测器脉冲、活塞推拉、音符盒 24 音阶——按红石刻逐步推演。
- **16 种元件**：红石粉、红石火把（立式/侧插）、拉杆、按钮、中继器、比较器、侦测器、红石灯、铜灯、普通/粘性活塞、音符盒、容器、实体方块、玻璃、标靶。
- **调试模式**：暂停模拟后可逐 tick 步进；开启记录后可回放任意历史 tick 的完整电路状态。
- **放置校验**：拉杆、按钮、红石粉、中继器等不完整方块下方必须是完整方块；侧插火把的附着方向也必须是完整方块，非法放置实时红叉提示。
- **云端保存**：Kimi OAuth 登录后电路存入云端（MySQL），支持公开链接分享与一键克隆。
- **结构库**：把公开电路整体导入为可复用部件，跟随光标预览落位。
- **导入 / 导出**：电路可导出为 JSON 文件，也可从 JSON 导入。
- **PWA**：可安装到桌面，离线可用编辑器本体。

## 技术栈

| 层 | 技术 |
| --- | --- |
| 前端 | React 19 · TypeScript · Vite 7 · Tailwind CSS 3 · shadcn/ui (Radix) · Canvas 2D |
| 后端 | Hono · tRPC 11 · Drizzle ORM · MySQL |
| 认证 | Kimi OAuth（JWT 会话 Cookie） |
| 工程 | Vitest 单元测试 · ESLint · Prettier · vite-plugin-pwa · Docker |

模拟引擎与渲染器为零依赖纯 TypeScript（`src/game/`），可直接移植。

## 快速开始

```bash
# 1. 安装依赖
npm ci

# 2. 配置环境变量
cp .env.example .env   # 填入 DATABASE_URL、APP_ID、APP_SECRET 等

# 3. 初始化数据库（Drizzle 迁移 + 官方示例电路）
npm run db:push
npx tsx db/seed.ts

# 4. 启动开发服务器（前后端一体，默认 5173 端口）
npm run dev
```

生产构建与运行：

```bash
npm run build   # vite build + esbuild 打包服务端到 dist/boot.js
npm start       # NODE_ENV=production node dist/boot.js（默认 3000 端口）
```

Docker 一体化部署：

```bash
docker build -t redstone-lab .
docker run -p 3000:3000 --env-file .env redstone-lab
```

## 常用脚本

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动开发服务器（HMR） |
| `npm run build` | 构建前端 + 打包服务端 |
| `npm start` | 运行生产构建 |
| `npm test` | 运行 Vitest 单元测试（模拟引擎） |
| `npm run check` | TypeScript 类型检查 |
| `npm run lint` | ESLint |
| `npm run db:generate` / `db:push` / `db:migrate` | Drizzle 数据库迁移 |

## 目录结构

```
├── src/
│   ├── game/          # 模拟引擎与渲染（engine / renderer / palette / audio / examples）
│   ├── pages/         # Home（首页+示例电路）/ Editor（编辑器）/ Mine / Login
│   ├── components/    # AppHeader、CircuitCard、CellPropsDialog、ui/（shadcn）
│   └── providers/     # tRPC React 客户端
├── api/               # Hono + tRPC 服务端（boot / router / circuits / auth / kimi）
├── contracts/         # 前后端共享的类型与常量
├── db/                # Drizzle schema、迁移与官方示例 seed
├── public/            # PWA 图标、字体等静态资源
└── Dockerfile         # 一体化镜像（构建 + 运行）
```

## 已知简化

- 活塞不推动方块（只表现伸缩）。
- 无准连通（QC）。
- 1 RT = 0.1 s，信号逐刻离散传播。

## 免责声明

本项目为非官方工具，与 Mojang / Microsoft 无关；模拟存在简化，一切以游戏实测为准。

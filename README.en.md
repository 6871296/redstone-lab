# Redstone Lab

![Redstone Lab cover](./redstone-lab-social-card.png)

> [中文 README → README.md](README.md)

A full-stack web app for designing, running, and debugging Minecraft redstone circuits in the browser.
Lay dust, place components, flip the lever — signals propagate in real redstone ticks (1 RT = 0.1 s).
Clocks, door locks, calculators: get them working on the web first, then rebuild them in-game.

## Features

- **Grid canvas**: top-down grid with 8 layers (Y=0–7), drag-to-paint, wheel/pinch zoom. Lower layers render as ghost overlays (opacity halves per layer of distance); redstone dust connects across layers.
- **Real tick simulation**: signal decay (0–15), torch inversion, repeater delay/locking, comparator subtract/measure modes, observer pulses, pistons, and the 24-pitch note block — all evaluated tick by tick.
- **16 components**: redstone dust, redstone torch (standing/wall), lever, button, repeater, comparator, observer, redstone lamp, copper bulb, piston, sticky piston, note block, container, solid block, glass, target.
- **Debug mode**: pause the simulation and step tick by tick; with recording enabled, scrub back to the full circuit state at any recorded tick.
- **Placement validation**: incomplete blocks (levers, buttons, dust, repeaters, comparators, observers, containers) require a full block beneath them; wall torches require a full block on their attach side — invalid placements get instant red-cross feedback.
- **Cloud save**: sign in with Kimi OAuth to store circuits in the cloud (MySQL), share them with public links, and clone others' designs.
- **Structure library**: import any public circuit into your current work as a reusable component, with a cursor-following placement preview.
- **Import / export**: circuits serialize to portable JSON files.
- **PWA**: installable; the editor itself works offline.

## Tech stack

| Layer | Tech |
| --- | --- |
| Frontend | React 19 · TypeScript · Vite 7 · Tailwind CSS 3 · shadcn/ui (Radix) · Canvas 2D |
| Backend | Hono · tRPC 11 · Drizzle ORM · MySQL |
| Auth | Kimi OAuth (JWT session cookie) |
| Tooling | Vitest · ESLint · Prettier · vite-plugin-pwa · Docker |

The simulation engine and renderer (`src/game/`) are dependency-free pure TypeScript and can be ported anywhere.

## Quick start

```bash
# 1. Install dependencies
npm ci

# 2. Configure environment
cp .env.example .env   # fill in DATABASE_URL, APP_ID, APP_SECRET, ...

# 3. Initialize the database (Drizzle push + official example circuits)
npm run db:push
npx tsx db/seed.ts

# 4. Start the dev server (frontend + backend in one, port 5173 by default)
npm run dev
```

Production build & run:

```bash
npm run build   # vite build + esbuild bundles the server to dist/boot.js
npm start       # NODE_ENV=production node dist/boot.js (port 3000 by default)
```

All-in-one Docker deployment:

```bash
docker build -t redstone-lab .
docker run -p 3000:3000 --env-file .env redstone-lab
```

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Dev server with HMR |
| `npm run build` | Build frontend + bundle server |
| `npm start` | Run the production build |
| `npm test` | Vitest unit tests (simulation engine) |
| `npm run check` | TypeScript type check |
| `npm run lint` | ESLint |
| `npm run db:generate` / `db:push` / `db:migrate` | Drizzle database migrations |

## Project layout

```
├── src/
│   ├── game/          # Simulation & rendering (engine / renderer / palette / audio / examples)
│   ├── pages/         # Home (landing + example circuits) / Editor / Mine / Login
│   ├── components/    # AppHeader, CircuitCard, CellPropsDialog, ui/ (shadcn)
│   └── providers/     # tRPC React client
├── api/               # Hono + tRPC server (boot / router / circuits / auth / kimi)
├── contracts/         # Types & constants shared between client and server
├── db/                # Drizzle schema, migrations, and the official example seed
├── public/            # PWA icons, fonts, and other static assets
└── Dockerfile         # All-in-one image (build + runtime)
```

## Known simplifications

- Pistons do not push blocks (they only extend/retract visually).
- No quasi-connectivity (QC).
- 1 RT = 0.1 s; signals propagate discretely per tick.

## Disclaimer

This is an unofficial tool, not affiliated with Mojang or Microsoft.
The simulation is simplified — always verify against the actual game.

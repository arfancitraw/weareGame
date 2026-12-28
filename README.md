# weareGames

**Local-first interactive TikTok Live games (`1920x1080` landscape & `1080x1920` portrait @ 60 FPS) for OBS Studio & TikTok LIVE Studio.**

[![version](https://img.shields.io/badge/version-v0.1.0-0ea5e9)](https://github.com/arfancitraw/weareGame/releases)
[![node](https://img.shields.io/badge/node-%3E%3D20.0.0-44cc11)](https://nodejs.org/)
[![typescript](https://img.shields.io/badge/typescript-strict-3178c6)](https://www.typescriptlang.org/)
[![default cost](https://img.shields.io/badge/default%20cost-%240%20%2F%20Rp0-44cc11)](#support-this-project)
[![default bind](https://img.shields.io/badge/default%20bind-127.0.0.1-0ea5e9)](#quick-start)
[![Support on Saweria](https://img.shields.io/badge/Support-Saweria-f59e0b?logo=buymeacoffee&logoColor=white)](https://saweria.co/arfancitraw)

`weareGames` is a local-first monorepo of browser-based interactive games engineered to run cleanly inside **OBS Studio** and **TikTok LIVE Studio** as a *Browser Source*.

Everything is built around **zero cost**, **zero runtime dependencies**, and **strict separation from the `weareTik` daemon** (`ws://127.0.0.1:8080/ws`) so 60 FPS canvas loops never stall live event queues (`DEC-001` – `DEC-013`).

---

## System Architecture

```mermaid
flowchart LR
    Live["TikTok Live / Replay CLI\n(scripts/replay-mock-ws.mjs)"]
    Daemon["weareTik Daemon\nws://127.0.0.1:8080/ws"]
    SDK["packages/sdk-wearetik\nNormalizer + LRU Dedupe + Like Batcher"]
    Kit["packages/game-kit\nAvatarCache + Synth SFX + Lo-Fi BGM"]
    Bey["games/beyblade-arena\nPure TS Engine + Canvas 2D"]
    Mrb["games/marble-race\nPure TS Engine + Follow-Camera Canvas 2D"]
    OBS["OBS / TikTok LIVE Studio\nBrowser Source (16:9 or 9:16 @ 60 FPS)"]

    Live --> Daemon --> SDK
    SDK --> Bey
    SDK --> Mrb
    Kit --> Bey
    Kit --> Mrb
    Bey --> OBS
    Mrb --> OBS
```

---

## Tech Stack & Architecture Principles

| Layer | Technology | Details |
| --- | --- | --- |
| **Language & Modules** | TypeScript `5.7+` (`ES2022` native ESM) | `strict: true`, `noUncheckedIndexedAccess`, `noImplicitReturns`, explicit `.js` relative imports — **zero bundler** (no Webpack/Vite). |
| **Rendering** | HTML5 Canvas 2D | Native `1920x1080` (16:9) and `?layout=portrait` `1080x1920` (9:16), hard-capped particle/FX pools, zero per-event DOM allocation. |
| **Audio** | Procedural Web Audio API | Pure synth SFX (`packages/game-kit/src/synth-audio.ts`) with polyphony caps & cooldowns, plus a copyright-free procedural Lo-Fi BGM synth (`packages/game-kit/src/bgm-synth.ts`) with auto-start, gesture unlock, and visibility pause/resume. |
| **Player Identity** | `AvatarCache` (Tier-1 Procedural) | Deterministic FNV-1a hashing → unique player hue, high-contrast `#F8FAFC` monogram badges, bounded LRU cache, zero external avatar hotlinks (`docs/ASSET_POLICY.md`). |
| **Networking & Resilience** | `packages/sdk-wearetik` | Dual wire format support (**native `weareTik`** `type: "event"` & legacy `event:raw`), bounded LRU+TTL dedupe (`2048` IDs / `60s`), `300ms` like batching, `repeatEnd: true` gift streak hygiene, exponential backoff reconnect, and **loopback-only** validation (`127.0.0.1` / `localhost`). |
| **Simulation** | Pure TypeScript | Deterministic physics and state machines, zero timers (`setTimeout`/`setInterval` forbidden inside engines), clamped frame delta (`dtSec <= 0.05s`). |
| **Testing** | Vitest `3.x` | `9` test files, `80/80` tests passing across asset contracts, SDK/throttler, physics, state machines, BGM lifecycle, OBS visibility hygiene, and 500+ event soak tests. |

---

## Repository Structure

```text
weareGame/
├── assets/
│   └── backgrounds/
│       └── beyblade-portrait-9x16.jpg  # Optional original 9:16 anime energy-burst backdrop
├── docs/
│   ├── ASSET_POLICY.md                 # Tier-1 procedural & Tier-2 CC0 asset policy
│   └── DECISIONS.md                    # Architecture decision log (DEC-001 to DEC-013)
├── games/
│   ├── beyblade-arena/                 # Game #1 (tag: games-bey-v0.1.0)
│   │   ├── game.manifest.json
│   │   ├── public/index.html
│   │   └── src/
│   │       ├── audio/bey-sfx.ts
│   │       ├── engine/{arena-state,physics,queue,themes}.ts
│   │       ├── render/{arena-canvas,arena-themes,bey-sprite}.ts
│   │       ├── index.ts
│   │       └── main.ts
│   └── marble-race/                    # Game #2 (tag: games-mrb-v0.1.0)
│       ├── game.manifest.json
│       ├── public/index.html
│       └── src/
│           ├── audio/marble-sfx.ts
│           ├── engine/{course-layouts,physics,queue,race-state,themes}.ts
│           ├── render/{course-themes,marble-sprite,race-canvas}.ts
│           ├── index.ts
│           └── main.ts
├── packages/
│   ├── game-kit/src/                   # Shared AvatarCache, SynthAudio SFX & Lo-Fi BGM synth
│   └── sdk-wearetik/src/               # WS client, normalizer, throttler & manifest validator
├── scripts/
│   └── replay-mock-ws.mjs              # Zero-dependency offline replay & soak CLI
├── tests/
│   ├── bey-01-assets.test.ts
│   ├── bey-02-sdk-throttler.test.ts
│   ├── bey-03-physics-queue.test.ts
│   ├── bey-04-soak-replay.test.ts
│   ├── mrb-01-assets.test.ts
│   ├── mrb-02-course-physics.test.ts
│   ├── mrb-03-race-state-queue.test.ts
│   ├── mrb-04-soak-replay.test.ts
│   └── live-ux-upgrade.test.ts
├── AI_NOTES.md                         # Gate status & verification log
├── CLAUDE.md                           # Repository governance & hard rules
├── package.json
├── tsconfig.json
└── tsconfig.build.json
```

---

## Game Catalog & Details

### 1. Beyblade Arena (`games/beyblade-arena`) — `games-bey-v0.1.0`

A 2D spinning-top battle royale inside a circular stadium featuring collision sparks, stamina drain, like-powered shockwaves, gift-triggered stadium themes, player rosters with live mini spinning Beyblade icons, and *Sudden Death* to ensure decisive rounds.

- **Manifest Limits:** `maxActiveEntities: 16`, `maxQueueSize: 100`, `likeBatchWindowMs: 300`, `targetFps: 60`, `1920x1080` (`browser-source`).
- **Round Phases:**
  1. `idle` (Lobby) — Displays waiting banner (`< 2` players), counts down `10s` once `>= 2` players join, and starts immediately when `maxActiveEntities` is reached.
  2. `battle` — Active stadium combat with collision physics, stamina drain, and in-arena nickname pills.
  3. `sudden_death` (at `35s`) — Effective arena radius shrinks to force a decisive showdown.
  4. `victory` (`2.5s`) — Displays winner banner, increments `winStreak`, optionally carries over the champion, then returns to Lobby.
- **Stadium Themes (5 `ARENA_THEME_IDS`):** `Classic Arena` (`default`), `Glacier Bowl` (`ice`), `Magma Core` (`lava`), `Void Orbit` (`gravity`), `Volt Tempest` (`storm`).
- **FX Pools (`DEC-007`):** `maxSparks: 160`, `maxShockwaveRings: 8`.
- **Live Interactions:**
  - **Comment / Chat (`spawn_player`):** Joins the arena (or enters the bounded FIFO queue if full).
  - **Like (`arena_like_batch`):** Batches likes over `300ms` windows to trigger arena shockwaves.
  - **Gift (`arena_gift`, `repeatEnd: true`):** Switches stadium theme & physics (capped at `giftEffectMaxDurationMs: 30000`).
- **Query Parameters:**
  - `?ws=ws://127.0.0.1:8080/ws` (strict loopback-only)
  - `?max=8` (configure max active players `2..16`; instant start when full)
  - `?lobby=10` (lobby countdown duration `0..60s` once `>= 2` players join)
  - `?layout=portrait` (vertical `1080x1920` layout leaving `y: 1640..1920` clear for TikTok overlays)
  - `?bgm=0` (disable Lo-Fi BGM only; keep SFX active)
  - `?mute=1` (mute BGM and SFX)
  - `?bg=solid` (solid background for non-overlay testing)
- **Local Debug Hook:** `window.__BEYBLADE_ARENA__` (`getSnapshot()`, `getPoolStats()`, `getConnectionStatus()`, `dispose()`).

---

### 2. Marble Race (`games/marble-race`) — `games-mrb-v0.1.0`

A seeded procedural vertical marble race featuring Plinko peg grids, angled ramps, rotating spinner bars, high-restitution bumpers, funnel choke points, and directional speed pads. In 16:9 mode it uses a **3-zone `1920x1080` layout**:

- **Left HUD (`x: 0..480`):** Title, `ROUND #N`, phase badge + timer, `TRACK THEME`, **`LIVE TOP 5`** (mini marble icons, name, progress `%` / finish time, `★winStreak`), **`ACTIVE MARBLES` (`x/max`)**, **`QUEUE` (`x/128`)**, and **`REIGNING CHAMPION`**.
- **Center Track (`x: 480..1440`):** Vertical track (`960x4600`) with a **damped follow-camera** (clamped `[0, course.height - 1080]`), start gate, flush checkered finish line, pooled particles, countdown overlay, Top-3 `PODIUM` card, and WebSocket status pill.
- **Right HUD (`x: 1440..1920`):** **`TURBO METER (LIKES)`**, **Vertical Progress Minimap** (`START → FINISH`), **`ACTIVE FX`** panel with remaining timers, and **`GIFT ACTIONS`** legend.

- **Manifest Limits:** `maxActiveEntities: 24`, `maxQueuedPlayers: 128`, `likeBatchWindowMs: 300`, `targetFps: 60`, `1920x1080` (`browser-source`).
- **Round Phases (`DEC-011`, `DEC-013`):**
  1. `lobby` (`10s` once `>= 2` players join; **instant start** when hitting `maxActiveEntities`) — Fills up to 24 non-overlapping start slots.
  2. `countdown` (`3s`) — Start gate closed with `3–2–1` overlay.
  3. `racing` (`55s` DNF hard cap) — Sub-stepped 2D circle physics (`substeps: 4`), anti-stuck hop/nudge recovery (`< 12px` over `1.5s`), real-time rankings.
  4. `photo_finish` (`2.5s`) — Short window after 1st place crosses to resolve close 2nd/3rd finishes.
  5. `podium` (`4s`) — Top-3 celebration with golden-ratio fan confetti, `winStreak` update, `courseSeed` rotation, then back to `lobby`.
- **Track Themes & Physics (`DEC-010`):**
  - `default` (**Neon Circuit**): balanced gravity and bounce.
  - `ice` (**Glacier Chute**): low wall friction and air drag.
  - `lava` (**Magma Foundry**): high bumper and peg restitution.
  - `gravity` (**Zero-G Void**): low gravity (`395 px/s²`) for floaty arcs.
  - `storm` (**Thunder Spire**): oscillating lateral wind gusts.
- **FX Pools (`DEC-012`):** `maxSparks: 160`, `maxTrails: 192`, `maxConfetti: 120`, `maxShockwaveRings: 8`.
- **Live Interactions:**
  - **Comment / Chat (`spawn_player`):** Joins the lobby or bounded `128`-player FIFO queue (case-insensitive `uniqueId` dedupe).
  - **Like (`arena_like_batch`):** Charges `TURBO METER` (`+2/like`) and boosts racing marbles; reaching `100%` triggers a **`3s` Turbo Surge**.
  - **Gift (`arena_gift`, `repeatEnd: true`, capped `<= 30s`):**
    - **Tier 1 (`1–9` coins):** *Giant/Heavy Marble* (`mass: 2.2`, `radius: 22`, `12s`) + *Speed Surge* (`+260 px/s`), or VIP priority enqueue if not yet racing.
    - **Tier 2 (`10–99` coins):** *Shockwave Scatter* at pack centroid + *Spinner 2x Overdrive* (`10s`).
    - **Tier 3 (`100+` coins):** *Theme Shift* (keyword match `ice`/`lava`/`gravity`/`storm` or next theme cycle) + *Zero-G Chaos* (`gravityMultiplier: 0.72`, `12s`) + sender VIP/Giant buff.
- **Query Parameters:**
  - `?ws=ws://127.0.0.1:8080/ws` (strict loopback-only)
  - `?max=12` (configure max active racers `2..24`; instant start when full)
  - `?lobby=10` (lobby countdown duration `0.5..60s` once `>= 2` players join)
  - `?layout=portrait` (vertical `1080x1920` layout leaving `y: 1640..1920` clear for TikTok overlays)
  - `?bgm=0` (disable Lo-Fi BGM only; keep SFX active)
  - `?mute=1` (mute BGM and SFX)
  - `?bg=transparent` (transparent backdrop for overlays)
- **Local Debug Hook:** `window.__weareMarble` (`getSnapshot()`, `setTheme()`, `injectEvent()`, `setMuted()`, `getPoolStats()`, `getConnectionStatus()`, `dispose()`).

---

## Quick Start

### Prerequisites
- **Node.js `20+`** and **npm**
- *(Windows PowerShell note)* If `npm.ps1` is blocked by execution policy, use **`npm.cmd`** instead of `npm`.

### 1. Install Dependencies & Build

```bash
npm ci
npm run build
```

This compiles TypeScript into `dist/`, which each game's `public/index.html` imports directly as native ES modules.

### 2. Start a Local Static HTTP Server

From the repository root (`weareGame/`), serve static files on port `4173`:

**Option A — Python (recommended; preserves query parameters cleanly):**
```bash
python -m http.server 4173 --bind 127.0.0.1
```

**Option B — Node `npx serve`:**
```bash
npx serve -l tcp://127.0.0.1:4173 .
```
*(Note: When using `npx serve`, omit `index.html` before query parameters — e.g. `/games/beyblade-arena/public/?ws=...` — because `serve` may strip query strings when redirecting `index.html`.)*

### 3. Open the Games

| Game | Local URL (16:9 Landscape) |
| --- | --- |
| **Beyblade Arena** | `http://127.0.0.1:4173/games/beyblade-arena/public/index.html` |
| **Marble Race** | `http://127.0.0.1:4173/games/marble-race/public/index.html` |

Example URLs for TikTok LIVE Studio Portrait (9:16) connected to `weareTik` on port `3100`:
```text
http://127.0.0.1:4173/games/beyblade-arena/public/index.html?ws=ws://127.0.0.1:3100/ws&layout=portrait&max=8
http://127.0.0.1:4173/games/marble-race/public/index.html?ws=ws://127.0.0.1:3100/ws&layout=portrait&max=12
```

### 4. Live Connection & Offline Replay (`scripts/replay-mock-ws.mjs`)

- **Live Stream:** Run your local **`weareTik`** daemon (default `ws://127.0.0.1:8080/ws`, or pass `?ws=ws://127.0.0.1:<PORT>/ws`). Games automatically connect and reconnect with exponential backoff.
- **Offline Simulation / Stress Test:**

```bash
# Dry-run: inspect synthetic frame count without sending network traffic
node scripts/replay-mock-ws.mjs --dry-run --burst-likes 150 --like-step 30 --gift-combo

# Send simulated traffic via weareTik HTTP /api/simulate
node scripts/replay-mock-ws.mjs --simulate-url http://127.0.0.1:3100/api/simulate --burst-likes 80 --like-step 20 --gift-combo --repeat 2 --pace-ms 120

# Or target a local WebSocket endpoint directly
node scripts/replay-mock-ws.mjs --ws ws://127.0.0.1:8080/ws --burst-likes 120 --gift-combo --repeat 2 --pace-ms 80
```

CLI flags for `scripts/replay-mock-ws.mjs`:
- `--ws <url>` — Loopback WebSocket target (default: `ws://127.0.0.1:8080/ws`)
- `--simulate-url <url>` — Optional loopback HTTP target (e.g. `POST /api/simulate`)
- `--fixture <path>` — Custom JSONL event fixture
- `--pace-ms <ms>` — Delay between events (default: `50`)
- `--repeat <n>` — Number of replay loops (default: `1`)
- `--burst-likes <n>` — Total synthetic likes to emit
- `--like-step <n>` — Likes per emitted event (default: `1`)
- `--gift-combo` — Emits gift streak frames (`repeatEnd: false` then `true`)
- `--dry-run` — Print JSON summary without connecting to the network

---

## OBS Studio & TikTok LIVE Studio Setup

1. Add a new source → **Browser / Browser Source** (or **Link** in TikTok LIVE Studio).
2. Paste your game URL (with `?ws=...` if `weareTik` uses a non-default port).
3. Set custom resolution:
   - **16:9 Landscape:** Width `1920`, Height `1080`, FPS `60`
   - **9:16 Portrait (`?layout=portrait`):** Width `1080`, Height `1920`, FPS `60`
4. Enable **Shutdown source when not visible** (or turn off **Always keep active** in TikTok LIVE Studio) — both games handle `visibilitychange`, `pagehide`, and `beforeunload` teardown cleanly without duplicate listeners or doubled shockwaves (`DEC-007`, `DEC-012`).
5. **Audio:** Built-in Lo-Fi BGM auto-starts at `0.42` master volume. Append `&bgm=0` to mute BGM only (keeping SFX), or `&mute=1` to mute everything.
6. **Optional 9:16 Backdrop:** Add `assets/backgrounds/beyblade-portrait-9x16.jpg` as the bottom-most **Image** layer behind the portrait game source.

---

## Development, Verification & Governance

### Verification Commands

```bash
npm run typecheck   # tsc --noEmit
npm run lint        # tsc --noEmit --noUnusedLocals --noUnusedParameters --noFallthroughCasesInSwitch
npm run build       # tsc -p tsconfig.build.json -> dist/
npm test            # vitest run (9 test files, 80/80 tests)
```

### Governance Rules (`CLAUDE.md`)
1. **Assets First:** Every new game must ship a validated `game.manifest.json` and procedural/CC0 assets before merging full gameplay.
2. **Strict Scope Lock:** Only modify files owned by the active issue; avoid mutating `weareTik` internals or shared packages unnecessarily.
3. **Local & Zero-Cost:** Default to loopback `127.0.0.1`, zero external CDNs, and zero paid SaaS dependencies.
4. **Branch & PR Flow:** Branch from an up-to-date `main`, run full verification, and merge via Pull Request.

---

## Support This Project

`weareGames` is free and open-source (\$0 / Rp0 default). If it helps your live streams, overlays, or engineering workflow, you can support ongoing development here (similar to Buy Me a Coffee):

- **Saweria:** https://saweria.co/arfancitraw

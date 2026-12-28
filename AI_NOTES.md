# AI_NOTES.md — weareGames Operational Notes

## Active Game
- `beyblade-arena` (Game #1 in multi-game collection)

## Issue Status
- `BEY-01` (Assets & Manifest Contract): `Implemented (Merged to main via PR #2)` — Gate 1 (Assets First)
- `BEY-02` (SDK Client & Throttler): `Implemented (Merged to main via PR #4)` — Gate 2 (Shared SDK & Throttling)
- `BEY-03` (Physics, Queue & Arena Themes): `Implemented (Merged to main via PR #6)` — Gate 3 (Core Simulation & State Machine)
- `BEY-04` (Browser Source HUD & Soak Test): `Implemented (Merged to main via PR #8, tagged games-bey-v0.1.0)` — Gate 4 (Browser Source HUD & Soak Replay)
- `MRB-01` (Marble Race Assets & Manifest Contract): `Implemented (Merged to main via PR #12)` — Gate 1 (Assets First)
- `MRB-02` (Marble Race Course Layouts & 2D Physics): `Implemented (Merged to main via PR #14)` — Gate 2 (Course Generator & Physics Engine)
- `MRB-03` (Marble Race State Machine, Queue & Gift Chaos): `Implemented (feature/mrb-03, Issue #15)` — Gate 3 (Race State Machine & Live Interactions)

## Verification Log
- `fix/bey-live-polish` (Live Browser Source verification & polish):
  - `npm run typecheck && npm run lint && npm run build && npm test`: PASS (4 test files, 36/36 tests passed)
  - Strict static HTTP + mock native `weareTik` WS server test in browser: PASS (`16/16` requests returned `200 OK`, all 15 module scripts loaded with explicit `.js` extensions, `0` console errors, `#fallback-status` hidden, exact 16:9 circular stadium, crisp `#F8FAFC` monogram contrast across green/lime/yellow Beyblades, `ALIVE 16/16`, `QUEUE 8/100`, `MAGMA CORE` live theme switch).
- `fix/wearetik-wire-compat` (Native `weareTik` wire compatibility):
  - `node scripts/replay-mock-ws.mjs --dry-run --burst-likes 150 --like-step 30 --gift-combo`: PASS (`28` frames, native `weareTik` `type: "event"` format)
  - `npm run typecheck`: PASS (`tsc --noEmit`)
  - `npm run lint`: PASS (`tsc --noEmit --noUnusedLocals --noUnusedParameters --noFallthroughCasesInSwitch`)
  - `npm run build`: PASS (`tsc -p tsconfig.build.json`)
  - `npm test`: PASS (`vitest run` — 4 test files, 36/36 tests passed: `bey-01` 13/13 + `bey-02` 11/11 + `bey-03` 7/7 + `bey-04` 5/5)
- `feature/bey-01` (Issue #1 — `BEY-01`, merged via PR #2):
  - `npm run typecheck`: PASS (`tsc --noEmit`)
  - `npm run lint`: PASS (`tsc --noEmit --noUnusedLocals --noUnusedParameters --noFallthroughCasesInSwitch`)
  - `npm run build`: PASS (`tsc -p tsconfig.build.json`)
  - `npm test`: PASS (`vitest run` — 1 test file, 13/13 tests passed)
  - Scope locked to the 7 owned `BEY-01` files + `AI_NOTES.md`; zero external asset URLs; `ASSET_POLICY.md` Tier-1 procedural compliant.
- `feature/bey-02` (Issue #3 — `BEY-02`, merged via PR #4):
  - `npm run typecheck`: PASS (`tsc --noEmit`)
  - `npm run lint`: PASS (`tsc --noEmit --noUnusedLocals --noUnusedParameters --noFallthroughCasesInSwitch`)
  - `npm run build`: PASS (`tsc -p tsconfig.build.json`)
  - `npm test`: PASS (`vitest run` — 2 test files, 23/23 tests passed: `bey-01-assets.test.ts` 13/13 + `bey-02-sdk-throttler.test.ts` 10/10)
  - Scope locked to `packages/sdk-wearetik/*`, `tests/bey-02-sdk-throttler.test.ts`, `AI_NOTES.md`, and `docs/DECISIONS.md`.
- `feature/bey-03` (Issue #5 — `BEY-03`, merged via PR #6):
  - `npm run typecheck`: PASS (`tsc --noEmit`)
  - `npm run lint`: PASS (`tsc --noEmit --noUnusedLocals --noUnusedParameters --noFallthroughCasesInSwitch`)
  - `npm run build`: PASS (`tsc -p tsconfig.build.json`)
  - `npm test`: PASS (`vitest run` — 3 test files, 30/30 tests passed: `bey-01-assets.test.ts` 13/13 + `bey-02-sdk-throttler.test.ts` 10/10 + `bey-03-physics-queue.test.ts` 7/7)
  - Scope locked to `games/beyblade-arena/src/engine/*`, `games/beyblade-arena/src/index.ts`, `tests/bey-03-physics-queue.test.ts`, `AI_NOTES.md`, and `docs/DECISIONS.md`.
- `feature/bey-04` (Issue #7 — `BEY-04`):
  - `node scripts/replay-mock-ws.mjs --dry-run --burst-likes 25 --repeat 2`: PASS (`94` total frames, zero network dependency)
  - `npm run typecheck`: PASS (`tsc --noEmit`)
  - `npm run lint`: PASS (`tsc --noEmit --noUnusedLocals --noUnusedParameters --noFallthroughCasesInSwitch`)
  - `npm run build`: PASS (`tsc -p tsconfig.build.json`)
  - `npm test`: PASS (`vitest run` — 4 test files, 35/35 tests passed: `bey-01` 13/13 + `bey-02` 10/10 + `bey-03` 7/7 + `bey-04` 5/5)
  - Scope locked to `games/beyblade-arena/public/index.html`, `games/beyblade-arena/src/{main.ts,audio/bey-sfx.ts,render/arena-canvas.ts}`, `scripts/replay-mock-ws.mjs`, `tests/bey-04-soak-replay.test.ts`, `AI_NOTES.md`, and `docs/DECISIONS.md`.
- `feature/mrb-01` (Issue #11 — `MRB-01`):
  - `npm.cmd run typecheck`: PASS (`tsc --noEmit`)
  - `npm.cmd run lint`: PASS (`tsc --noEmit --noUnusedLocals --noUnusedParameters --noFallthroughCasesInSwitch`)
  - `npm.cmd run build`: PASS (`tsc -p tsconfig.build.json`)
  - `npm.cmd test`: PASS (`vitest run` — 5 test files, 45/45 tests passed: `bey-01` 13/13 + `bey-02` 11/11 + `bey-03` 7/7 + `bey-04` 5/5 + `mrb-01` 9/9)
  - Scope locked to `games/marble-race/game.manifest.json`, `games/marble-race/src/render/{course-themes,marble-sprite}.ts`, `games/marble-race/src/audio/marble-sfx.ts`, `tests/mrb-01-assets.test.ts`, `AI_NOTES.md`, and `docs/DECISIONS.md`; zero external URLs; Tier-1 procedural compliant.
- `feature/mrb-02` (Issue #13 — `MRB-02`):
  - `npm.cmd run typecheck`: PASS (`tsc --noEmit`)
  - `npm.cmd run lint`: PASS (`tsc --noEmit --noUnusedLocals --noUnusedParameters --noFallthroughCasesInSwitch`)
  - `npm.cmd run build`: PASS (`tsc -p tsconfig.build.json`)
  - `npm.cmd test`: PASS (`vitest run` — 6 test files, 57/57 tests passed: `bey-01` 13/13 + `bey-02` 11/11 + `bey-03` 7/7 + `bey-04` 5/5 + `mrb-01` 9/9 + `mrb-02` 12/12)
  - Scope locked to `games/marble-race/src/engine/{themes,course-layouts,physics}.ts`, `tests/mrb-02-course-physics.test.ts`, `AI_NOTES.md`, and `docs/DECISIONS.md`; zero timers; zero external dependencies.
- `feature/mrb-03` (Issue #15 — `MRB-03`):
  - `npm.cmd run typecheck`: PASS (`tsc --noEmit`)
  - `npm.cmd run lint`: PASS (`tsc --noEmit --noUnusedLocals --noUnusedParameters --noFallthroughCasesInSwitch`)
  - `npm.cmd run build`: PASS (`tsc -p tsconfig.build.json`)
  - `npm.cmd test`: PASS (`vitest run` — 7 test files, 67/67 tests passed: `bey-01` 13/13 + `bey-02` 11/11 + `bey-03` 7/7 + `bey-04` 5/5 + `mrb-01` 9/9 + `mrb-02` 12/12 + `mrb-03` 10/10)
  - Scope locked to `games/marble-race/src/engine/{queue,race-state}.ts`, `games/marble-race/src/index.ts`, `tests/mrb-03-race-state-queue.test.ts`, `AI_NOTES.md`, and `docs/DECISIONS.md`; zero timers; zero external dependencies.
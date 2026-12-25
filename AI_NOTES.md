# AI_NOTES.md — weareGames Operational Notes

## Active Game
- `beyblade-arena` (Game #1 in multi-game collection)

## Issue Status
- `BEY-01` (Assets & Manifest Contract): `Implemented (Merged to main via PR #2)` — Gate 1 (Assets First)
- `BEY-02` (SDK Client & Throttler): `Implemented (Merged to main via PR #4)` — Gate 2 (Shared SDK & Throttling)
- `BEY-03` (Physics, Queue & Arena Themes): `Implemented (Verified on feature/bey-03)` — Gate 3 (Core Simulation & State Machine)
- `BEY-04` (Browser Source HUD & Soak Test): `Planned`

## Verification Log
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
- `feature/bey-03` (Issue #5 — `BEY-03`):
  - `npm run typecheck`: PASS (`tsc --noEmit`)
  - `npm run lint`: PASS (`tsc --noEmit --noUnusedLocals --noUnusedParameters --noFallthroughCasesInSwitch`)
  - `npm run build`: PASS (`tsc -p tsconfig.build.json`)
  - `npm test`: PASS (`vitest run` — 3 test files, 30/30 tests passed: `bey-01-assets.test.ts` 13/13 + `bey-02-sdk-throttler.test.ts` 10/10 + `bey-03-physics-queue.test.ts` 7/7)
  - Scope locked to `games/beyblade-arena/src/engine/*`, `games/beyblade-arena/src/index.ts`, `tests/bey-03-physics-queue.test.ts`, `AI_NOTES.md`, and `docs/DECISIONS.md`.
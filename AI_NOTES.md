# AI_NOTES.md — weareGames Operational Notes

## Active Game
- `beyblade-arena` (Game #1 in multi-game collection)

## Issue Status
- `BEY-01` (Assets & Manifest Contract): `Implemented (Verified on feature/bey-01)` — Gate 1 (Assets First)
- `BEY-02` (SDK Client & Throttler): `Planned`
- `BEY-03` (Physics, Queue & Arena Themes): `Planned`
- `BEY-04` (Browser Source HUD & Soak Test): `Planned`

## Verification Log
- `feature/bey-01` (Issue #1 — `BEY-01`):
  - `npm run typecheck`: PASS (`tsc --noEmit`)
  - `npm run lint`: PASS (`tsc --noEmit --noUnusedLocals --noUnusedParameters --noFallthroughCasesInSwitch`)
  - `npm run build`: PASS (`tsc -p tsconfig.build.json`)
  - `npm test`: PASS (`vitest run` — 1 test file, 13/13 tests passed)
  - Scope locked to the 7 owned `BEY-01` files + `AI_NOTES.md`; zero external asset URLs; `ASSET_POLICY.md` Tier-1 procedural compliant.
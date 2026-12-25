# DECISIONS.md — weareGames Architecture Log

- **DEC-001 (Repo Separation):** Keep `weareGames` separate from `weareTik`, consuming `ws://127.0.0.1:8080/ws` so 60 FPS canvas loops never stall `ActionQueue`.
- **DEC-002 (Assets-First Gate):** Prioritize procedural Canvas 2D/SVG and Web Audio API synthesis over external packs; Gemini Nano is limited to early ideation/drafts.
- **DEC-003 (Multi-Game Isolation):** Every game lives under `games/<slug>/` with `game.manifest.json`, entity caps, and batched `like` windows.
- **DEC-004 (Git & PR Flow):** Sync `main` via fast-forward/pull before branching `feature/bey-01-assets-contract`; merge via PR with verification output.
- **DEC-005 (SDK Dedupe, Batching & Gift Streak Defaults — BEY-02):** Default `packages/sdk-wearetik` to `maxSeenIds: 2048` / `dedupeTtlMs: 60000` (bounded LRU+TTL), `likeBatchWindowMs: 300`, `chatSpawnCooldownMs: 3000` (per-user, evaluated after `eventId` dedupe), and `giftStreakMode: 'final_only'` (`repeatEnd: true`) to prevent duplicate mid-combo spawns across games.
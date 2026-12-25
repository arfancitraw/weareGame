# CLAUDE.md — weareGames Governance

## Mission
Build `weareGames` as a local-first, multi-game interactive repository that consumes live/replay events from `weareTik` (`ws://127.0.0.1:8080/ws`) without mutating the core `weareTik` daemon.

## Authority Order
1. `CLAUDE.md`
2. `docs/ASSET_POLICY.md`
3. `docs/DECISIONS.md`
4. `issues/issue-XX-*.md`
5. `AI_NOTES.md`

## Agent Workflow (Antigravity)
- **Orchestrator:** Sequences issues, enforces branch/file ownership, reviews PRs into `main`.
- **Neon:** Breaks down specs, edge cases, asset matrices, and test plans.
- **Hydrogen:** Implements scoped files on `feature/<issue-slug>`, runs verification, updates `AI_NOTES.md` & `docs/DECISIONS.md`.

## Hard Rules
- **Assets First:** No full gameplay/arena PR merges before procedural/verified-CC0 assets and `manifest` contracts are in place.
- **Scope Lock:** Never edit files outside the active issue's ownership list.
- **Local & Zero-Cost:** Default to `127.0.0.1`, zero paid SaaS dependencies, no unverified third-party sprites/audio.
- **Branch Discipline:** Always branch from an up-to-date `main` (`feature/<id>-<slug>`), open PR to `main`, never commit secrets or raw DBs.
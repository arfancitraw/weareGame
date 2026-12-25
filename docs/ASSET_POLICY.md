# ASSET_POLICY.md

1. **Tier 1 — Procedural (Default):** Canvas 2D/SVG geometry, deterministic `uniqueId` hue/monogram fallbacks, Web Audio API SFX.
2. **Tier 2 — Commercial-Safe External Fallback:** Only CC0 / Public Domain / permissive open-source files stored in `games/<id>/assets/external/`, logged with source, date, URL, and SHA-256.
3. **Edge LLM Drafts (Gemini Nano):** Allowed only in `docs/drafts/` for visual direction; never ship raw unverified raster outputs as final HUD/sprite assets.
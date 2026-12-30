# Changelog — The Dungeon

## [0.5.1] — 2026-12-30 — Pure Blood 0.0.26 Fused VFX WASM, Zero-Alloc Spatial Physics & Production Soak Audit

- **Pure Blood `0.0.26` Fused VFX Kernel (`blood/vfx-core` -> `public/dungeon-vfx-blood.wasm`):** Added `@budget(max_heap_allocs: 0, max_buffer_copies: 0)` `bv_particle_step_horiz` export fusing drag with bubble wobble / turbulence drift in a single WASM call (43 verified finite `i32`/`f64` exports, 47.9 KiB zero-import binary, 9/9 Blood VM tests, 0 lint findings, 0 WASM memory growth).
- **Zero-Alloc & Spatial-Indexed Physics (`public/physics.js`):** Eliminated per-tick scratch array allocations in `step()` and `capture()` via module-level scratch buffers + `World.hitXYZ()`, and added lazy 16 m XZ spatial grid buckets for water pools, ladders, voids, and soft landings (`2.18x` faster over 10k ticks on production `world-11.json`: median `255.27 ms -> 117.06 ms`).
- **Pre-Filtered & Spatial-Indexed VFX Emitters (`public/vfx.js`):** Cached pre-filtered beacon-eligible loot (`5,444 -> 26` items, `209x` scan reduction) and 32 m XZ spatial buckets for chest/idol/heart uses and bright ceiling light-shaft panels (`emitLootBeacons` median `16.53 ms -> 6.10 ms`, steady-state `0.20 ms`; `syncLightShafts` `13.66 ms -> 7.75 ms`; compact VFX frame median `0.0333 ms/frame`).
- **Test & CI Alignment:** Updated `tools/test-wave4-harmony-070.mjs` to match `harmony-audio@0.8.0` and verified `12/12` Node test suites, `15/15` Blood VM tests (`hud-core` + `vfx-core`), and `36/36` Rust server tests passing with zero regressions.
- **Production Soak Audit (read-only on `foreman-ops-1`):** Verified `126/126` saves (`save.json` + `125` `games/*.json`, `0` corrupted, `0` non-finite, `9` `boss_hp` saves / `27` boss entries with `0` anomalies), `18/18` live worlds (`493.6 MB`, `100%` reachability across all post-`f781ac1` GEN 17 worlds), and `99.45%` Harmony acoustic IR cache hit rate (`11` syntheses across `2,000` updates).

## [2026-12-29] — Phase-2 Native `ce://ci` Cutover (`ce.ci` Blood Runner)

- **Native CI Cutover:** Flipped `[shadow] mode = "native"` in `ce-ci.toml` after passing the 5/5 Phase-1 shadow parity gate and receiving CEO Sign-Off (`2026-12-29T04:27Z`).
- **Reversibly Archived Workflows:** Moved `.github/workflows/{check,designs,trip}.yml` to `.github/workflows-archive/` so GitHub Actions no longer runs paid minutes by default while preserving every workflow definition verbatim.
- **Exact Pre-Cutover Rollback SHA:** `209a3df7258fab34ed81cb647940100c246955db` (`tag: build-209a3df7258f`).
  - **1-Command Rollback:**
    ```bash
    git checkout 209a3df7258fab34ed81cb647940100c246955db -- .github/workflows ce-ci.toml && git rm -r .github/workflows-archive
    ```
- **Shadow Parity Audit Guardrail:** All 5 Phase-1 `ShadowCompare` reports (`7/7` steps, `0` drift in `~/.local/state/ce-ci/state.json`, covering `4b022d5` x2, `6abc90a` x1, `209a3df` x2) used synthetic `Check/shadow-baseline-*` baseline IDs. If the optional public GitHub mirror runs in the future, log `>= 1` real GitHub Actions numeric run comparison against `ce://ci`.
- **Canonical Forge:** `ce://git/leif/the-dungeon` (`Private` CE-SCOPE-20, replicated across admitted Linux mesh nodes).

## [2026-12-29] — Wave-2+3 Live Production Baseline (`209a3df7258f`)

- Deployed live on `play.ce-net.com` (`tag: build-209a3df7258f`; production rollback target: `bbcb84a25da2`).
- Upgraded `harmony-audio@0.6.0` (ConvolverNode sampleRate fix for 44.1 kHz browsers, PBR acoustics, 116-feature ambience), `3d-ui@0.6.0`, Cook-Torrance PBR & ACES color, open-by-default upgraded doors, procedural vertical connectors, and root `ce-ci.toml`.

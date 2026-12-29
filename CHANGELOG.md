# Changelog — The Dungeon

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

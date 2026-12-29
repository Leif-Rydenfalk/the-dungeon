# Archived GitHub Actions Workflows (Reversible Phase-2 `ce://ci` Cutover)

These workflow files (`check.yml`, `designs.yml`, `trip.yml`) were moved from `.github/workflows/` on `2026-12-29` as part of the CEO-approved Phase-2 cutover to our 100%-owned Blood-native `ce://ci` runner (`ce-ci.toml`).

- **Pre-cutover rollback SHA:** `209a3df7258fab34ed81cb647940100c246955db` (`tag: build-209a3df7258f`)
- **1-command restore:**
  ```bash
  git checkout 209a3df7258fab34ed81cb647940100c246955db -- .github/workflows ce-ci.toml && git rm -r .github/workflows-archive
  ```
- **Mirror parity guardrail:** If the optional public GitHub mirror is ever run, log `>= 1` real GitHub Actions numeric run ID comparison via `ce-ci-blood shadow-compare` in `~/.local/state/ce-ci/state.json`.

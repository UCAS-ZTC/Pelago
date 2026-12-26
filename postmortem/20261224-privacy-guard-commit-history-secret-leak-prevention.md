# Privacy Guard Commit-History Secret Leaks & Raw Secret-Literal Test Fixtures

| Field                | Value                                                                                                                                        |
| :------------------- | :------------------------------------------------------------------------------------------------------------------------------------------- |
| **Date**             | `2026-12-24`                                                                                                                                 |
| **Severity**         | `P0`                                                                                                                                         |
| **Subsystem**        | Privacy Guard (`config/scripts/ztc/ztc-privacy-guard.mjs`) & Release/PR CI                                                                   |
| **Fix Commit(s)**    | `f2bcfc8c2`, `1d40caf81`, `51c2f0b34`, `303051432` (R4-3 privacy moat)                                                                       |
| **Regression Fence** | `config/scripts/ztc/ztc-privacy-guard.test.ts`, `.github/workflows/pelago-privacy-check.yml`, `.github/workflows/pelago-release-windows.yml` |

## 1. Symptom

Two security/CI failure modes recurred around open-source privacy enforcement:

1. **History-only secret leaks invisible to `--all`**: Running `ztc-privacy-guard.mjs --all` only scanned tracked files at `HEAD`. Any API key, `.env.local`, or binary keystore (`.p12`) committed in an earlier branch commit or merge-conflict resolution and deleted before `HEAD` passed working-tree checks while remaining permanently exposed in git history.
2. **Repeated raw secret-literal CI breakages in tests**: Test files occasionally embedded raw token-shaped strings matching real OpenAI/Anthropic/GitHub/Google secret patterns (`f2bcfc8c2`, `1d40caf81`, `51c2f0b34`), tripping `SECRET_LINE_RULES` on CI and creating pressure to widen allowlists.

## 2. Root Cause

- Initial `ztc-privacy-guard.mjs` inspected only `git ls-files` working-tree contents, leaving intermediate commits, combined merge diffs (`--cc`), root commits, and deleted forbidden binary files unscanned.
- `SECRET_LINE_RULES` in `config/scripts/ztc/ztc-privacy-rules.mjs` intentionally scans test files so real credentials accidentally pasted into tests are never missed; tests written with literal token shapes therefore trigger the exact same rule as real leaks.

## 3. Real Code Fix

1. **Full commit-history & merge-diff scanning (`303051432`)**: Extended `config/scripts/ztc/ztc-privacy-guard.mjs` with `--commit-range <base>..<head>`, `--staged`, and `--pre-push` modes using `git log -p --root --cc --unified=0` and `git log --name-only --root --cc --diff-filter=AMCR`, plus resilient handling for zero-SHA new branches, pruned force-push base SHAs, and shallow clones.
2. **CI dual-gate enforcement**: Updated `.github/workflows/pelago-privacy-check.yml` (`fetch-depth: 0`) to run both `--commit-range "$RANGE"` and `--all` on every PR and push to `main`, alongside `--all` in `.github/workflows/pelago-release-windows.yml`.
3. **Dynamic synthetic test fixtures (`f2bcfc8c2`, `1d40caf81`, `303051432`)**: Standardized redaction and privacy tests to assemble synthetic token fixtures dynamically at runtime (e.g. `['ghp', '...'].join('_')`, `['sk', 'proj', '...'].join('-')`) instead of adding raw secret literals or exempting files in `config/ztc-privacy-allowlist.json`.

## 4. Permanent Regression Fence

- `config/scripts/ztc/ztc-privacy-guard.test.ts` — adversarial end-to-end git tests proving `--commit-range` catches secrets deleted before `HEAD`, deleted `.env.local`, secrets introduced inside merge-conflict resolutions, binary `.p12` files in merge/root/shallow commits, staged local Windows paths, and zero-SHA/force-push/shallow edge cases.
- `.github/workflows/pelago-privacy-check.yml` — mandatory PR and `main` push workflow executing both `--commit-range` and `--all`.

## 5. Verification

- `pnpm exec vitest run --config config/vitest.config.ts config/scripts/ztc/ztc-privacy-guard.test.ts` — all adversarial cases green.
- `node config/scripts/ztc/ztc-privacy-guard.mjs --all` — passes with 0 sensitive leaks.
- **Not covered**: Secrets committed to git notes, stashes, or unpushed detached commits outside the pushed ref range are not scanned until referenced by a pushed commit range or `--all`.

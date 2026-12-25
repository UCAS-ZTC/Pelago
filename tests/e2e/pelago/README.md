# Pelago Formal E2E Verification Suite (`tests/e2e/pelago/`)

Maintainable, zero-cost, sandboxed end-to-end verification suite for Pelago desktop, CLI, drafts persistence, Nebula Aura theme migration, and brand hygiene.

## Guarantees

- **100% Isolated Sandbox**: Every run allocates a fresh temporary directory with overridden `HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, and `ORCA_USER_DATA_PATH`. It never reads or mutates the developer's real `%APPDATA%\Orca` or `~/.orca`.
- **Deterministic Local Fake Upstream**: Uses `.agents/skills/pelago-reality-qa/scripts/fake-upstream-server.mjs` bound strictly to `127.0.0.1` so chat/streaming/error-recovery checks require zero paid API keys or external network calls.
- **Real Process Verification**: Supports both fast headless `static` checks (CLI execution, sandbox contracts, local fake upstream HTTP/SSE, CAS conflict logic) and full `cdp` Electron GUI checks via Chrome DevTools Protocol (`--remote-debugging-port`).

## Usage

```bash
# List available verification suites
node tests/e2e/pelago/run-pelago-smoke.mjs --list

# Fast headless verification (no display server required; safe for CI)
node tests/e2e/pelago/run-pelago-smoke.mjs --mode static

# Full auto mode (runs static checks + live Electron CDP checks when out/main/index.js is built)
node tests/e2e/pelago/run-pelago-smoke.mjs --mode auto

# Target a packaged Pelago executable (e.g. dist/win-unpacked/Orca.exe)
node tests/e2e/pelago/run-pelago-smoke.mjs --mode cdp --exe dist/win-unpacked/Orca.exe --locale zh

# Run a single suite with JSON output
node tests/e2e/pelago/run-pelago-smoke.mjs --suite drafts --mode static --json
```

## Suites

| Suite ID | File | Coverage |
| --- | --- | --- |
| `onboarding` | `suite-onboarding-nebula-theme.mjs` | Fresh/migrated profile seeding, Nebula Aura Light & Violet default theme contracts, live CDP theme tokens & title |
| `drafts` | `suite-drafts-recovery-cas.mjs` | Scoped draft persistence, crash-recovery reload survival, optimistic CAS revision conflict handling |
| `workspace` | `suite-ide-workspace.mjs` | Cursor-grade IDE/Workspace shell boot, zero fatal renderer errors, deterministic Fake Upstream OpenAI/SSE/429 round-trip |
| `cli-brand` | `suite-cli-brand-hygiene.mjs` | Built `pelago`/`orca` CLI `--help`/`--version`, Windows `pelago.cmd` guard, zero leaked user-visible legacy brand tokens |

## Unit Contract Tests

`pelago-e2e-harness.unit.test.ts` is discovered automatically by `config/vitest.config.ts` (`tests/e2e/**/*.unit.test.ts`) and verifies sandbox environment isolation, `ELECTRON_RUN_AS_NODE` stripping, CLI runner argument parsing, and static smoke suites on every CI run.

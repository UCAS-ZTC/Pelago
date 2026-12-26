# Unescaped Non-ASCII Regex Literals & Electron Import Leak Breaking Cross-Platform `orcad-template`

| Field                | Value                                                                                                                                                                                                                                            |
| :------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Date**             | `2026-12-24`                                                                                                                                                                                                                                     |
| **Severity**         | `P1`                                                                                                                                                                                                                                             |
| **Subsystem**        | Packaging, Windows Release CI & Headless `orcad` Runtime                                                                                                                                                                                         |
| **Fix Commit(s)**    | `96cdfd5e5` (`fix(orcad): escape non-ASCII server regexes and decouple Electron imports for cross-platform orcad-template`)                                                                                                                      |
| **Regression Fence** | `config/scripts/orcad-distribution/server-bundle/orcad-entry-build.mjs`, `config/scripts/static-analysis/process-boundaries/check-runtime-electron-ratchet.mjs`, `config/scripts/orcad-distribution/template/verify-packaged-orcad-template.cjs` |

## 1. Symptom

Building the cross-platform headless `orcad-template` server bundle (`pnpm run build:orcad-template` in `.github/workflows/pelago-release-windows.yml`) failed two hard packaging gates:

1. **Non-ASCII byte failure in bundled `orcad` server**: `orcad-entry-build.mjs` rejected the generated server bundle because non-ASCII characters survived minification inside regular-expression literals, forcing V8 to store the ~11 MB bundle as ~21 MB two-byte text.
2. **Electron module leak into headless Node server**: `build-orcad.mjs` reported `electron` reachable from the headless `orcad` entry graph, which crashes when `orcad` runs under plain Node.js on remote SSH / WSL2 hosts.

## 2. Root Cause

- **`esbuild` `charset: 'ascii'` gap**: While `esbuild` escapes non-ASCII characters inside JS string literals, it leaves raw Unicode characters inside RegExp literals (e.g., CJK phrases, `•`, `·`, full-width punctuation across 24 main/shared modules including `src/main/bots/bot-group-clarification.ts`, `src/main/pelago-grounding/pelago-grounding-tokenizer.ts`, and `src/main/bots/ztc-shared/ztc-shared-bot-store.ts`) unescaped in the output bundle.
- **Direct Electron host helper import**: `src/main/pelago-direct/pelago-direct-web-http-hop.ts` directly imported `fetchWithElectronManualRedirects` from `../host/electron-manual-redirect-fetch`, bypassing the runtime-injected `MainHttpClient` capability interface and dragging `electron` into the headless server bundle graph.

## 3. Real Code Fix

1. Escaped all non-ASCII characters inside server-reachable RegExp literals across 24 `src/main/` and `src/shared/` modules using `\uXXXX` escapes (e.g. `\u2022`, `\u00b7`, and CJK code points).
2. Added optional `fetchManualRedirects?` to `MainHttpClient` (`src/main/network/http-client.ts`), wired `fetchWithElectronManualRedirects` only inside the desktop adapter `electronHttpClient` (`src/main/host/electron-http-client.ts`), and updated `dispatchGuardedWebHop` in `src/main/pelago-direct/pelago-direct-web-http-hop.ts` to call `httpClient.fetchManualRedirects` dynamically when running inside Electron while staying 100% Electron-free under `orcad`.

## 4. Permanent Regression Fence

- **ASCII-only server bundle gate**: `config/scripts/orcad-distribution/server-bundle/orcad-entry-build.mjs` fails the build immediately if any non-ASCII byte is emitted in the `orcad` bundle.
- **Zero-Electron reachability gates**: `config/scripts/orcad-distribution/server-bundle/build-orcad.mjs` and `config/scripts/static-analysis/process-boundaries/check-runtime-electron-ratchet.mjs` (`pnpm run check:runtime-electron-ratchet`, baseline = `0`) fail if any module reachable from the runtime, CLI, or `orcad` imports `electron` or `electron/*`.
- **Packaged template verification**: `config/scripts/orcad-distribution/template/verify-packaged-orcad-template.cjs` validates the packaged `orcad-template.json` manifest and target inventories on every Windows release build.

## 5. Verification

- `pnpm run check:runtime-electron-ratchet` — zero reachable `electron` imports.
- `pnpm run build:orcad-template` & `node config/scripts/orcad-distribution/template/verify-packaged-orcad-template.cjs dist/win-unpacked/resources` — green across all release prebuild slots in `v0.1.31` / `v0.1.32`.
- **Not covered**: Non-ASCII literals inside renderer-only bundles (renderer runs in Chromium, not headless `orcad`, though `electron.vite.config.ts` still sets `charset: 'ascii'` for string literals).

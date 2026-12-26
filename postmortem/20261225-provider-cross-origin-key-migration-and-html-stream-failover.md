# Provider Cross-Origin API Key Migration & HTTP 200 HTML / Truncated Stream Failover

| Field                | Value                                                                                                                                                                                                                                                  |
| :------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Date**             | `2026-12-25`                                                                                                                                                                                                                                           |
| **Severity**         | `P0`                                                                                                                                                                                                                                                   |
| **Subsystem**        | Model Routing Center (`src/main/model-fabric/`) & Company Snapshot Import                                                                                                                                                                              |
| **Fix Commit(s)**    | `261656358` (`fix(pelago): resolve all 117 findings across 9-round recursive full-product reality audit`, shipped in `v0.1.32`)                                                                                                                        |
| **Regression Fence** | `src/main/runtime/rpc/methods/pelago-model-fabric-methods.test.ts`, `src/main/model-fabric/model-fabric-gateway.test.ts`, `src/main/model-fabric/model-fabric-inprocess-dispatch.test.ts`, `src/main/model-fabric/model-fabric-cross-protocol.test.ts` |

## 1. Symptom

Nine-round security and reality auditing prior to `v0.1.32` uncovered two critical Model Routing Center vulnerabilities and reliability gaps:

1. **Silent cross-origin API key migration**: Updating an existing provider's `baseUrl` origin, `protocol`, `authHeaderMode`, or `allowPrivateNetwork` silently retained previously stored API keys and sent them to the new destination — enabling credential exfiltration via endpoint edits or untrusted Company Snapshot imports.
2. **Silent HTTP 200 HTML pages & premature stream truncation**: Captive portals, reverse-proxy error pages, and Cloudflare login walls returning `HTTP 200 text/html` (or `application/xhtml+xml` / HTML fragments) did not trigger Route Group failover consistently and risked false usage recording; prematurely severed SSE streams risked being finalized as completed responses instead of incomplete.

## 2. Root Cause

- `buildUpsertedProviderList()` in `src/main/model-fabric/model-fabric-provider-mutations.ts` unconditionally copied `existing.keys` onto updated provider records without checking whether the target origin, protocol, auth-header mode, or private-network boundary had changed.
- Same-protocol, cross-protocol, and in-process upstream dispatchers lacked unified bounded HTML content sniffing (`upstream_html_response`) feeding back into Route Group health cooldown + backup failover, and SSE bridge codecs needed explicit `response.incomplete` signaling when upstream streams terminated before a terminal event.

## 3. Real Code Fix

1. **Strict origin-bound key protection**: Added `inspectProviderKeyOriginBinding()` in `src/main/model-fabric/model-fabric-provider-mutations.ts`. Any change to `baseUrl` origin, `protocol`, `authHeaderMode`, or enabling `allowPrivateNetwork` while saved keys exist now throws unless `resetKeysOnOriginChange: true` is explicitly passed — in which case saved Vault keys and `learnedAuthHeader` are purged atomically. Wired explicit user consent into Company Snapshot import (`src/renderer/src/components/pelago-org/pelago-company-snapshot-fabric-import.ts`).
2. **HTML & incomplete-stream failover hardening**: Added bounded response sniffing (`src/main/model-fabric/model-fabric-upstream-dispatch-helpers.ts`) rejecting HTTP 200 `text/html`, `application/xhtml+xml`, and HTML fragments as `502 upstream_html_response`, cooling down the unhealthy primary target, failing over to healthy Route Group backups, recording zero usage on failure, and emitting `response.incomplete` on premature SSE truncation across protocol bridges (`src/main/model-fabric/model-fabric-protocol-bridge.ts` and `model-fabric-sse-*.ts`).

## 4. Permanent Regression Fence

- `src/main/runtime/rpc/methods/pelago-model-fabric-methods.test.ts` — _"blocks silent API key migration across origin/protocol/authHeaderMode/allowPrivateNetwork changes and purges vault atomically on resetKeysOnOriginChange"_.
- `src/renderer/src/components/pelago-org/pelago-company-snapshot-import.test.ts` & `PelagoCompanySnapshotDialog.origin-reset.test.tsx` — verifies snapshot cross-origin key reset consent flow.
- `src/main/model-fabric/model-fabric-gateway.test.ts` (`[R2-12]` & `[R3-07]`), `src/main/model-fabric/model-fabric-inprocess-dispatch.test.ts` (`[R2-12]`), and `src/main/model-fabric/model-fabric-ir-codecs.test.ts` — locks HTTP 200 HTML rejection, Route Group failover, and zero usage attribution.
- `src/main/model-fabric/model-fabric-cross-protocol.test.ts` — locks `response.incomplete` emission on truncated streams.

## 5. Verification

- All linked Vitest suites pass cleanly under `config/vitest.config.ts` and shipped in `v0.1.32`.
- **Not covered**: Valid JSON error payloads from upstream gateways with HTTP 200 and non-standard custom error schemas outside OpenAI/Anthropic/Gemini conventions must still be validated per-adapter.

# 2026-12-28 — `PelagoOrgStore` Missing `schemaVersion` Bump Causing `no such column: revision_history_json` on Upgrade

## Impact & Detection
- **Severity**: P0 (release upgrade regression on existing user profiles)
- **Affected Release**: `v0.1.38`
- **Symptom**: On any profile upgraded from `v0.1.37` or earlier, `pelago bot dispatch`, `pelago bot report`, and `pelago bot delegation accept/reject/cancel` all threw `SqliteError: no such column: revision_history_json`. Because `createDelegation` succeeded before `updateDelegation` failed, failed dispatches also left behind uncancellable `assigned` delegation rows.

## Root Cause
`PelagoOrgStore.open()` in `src/main/bots/pelago-org/pelago-org-store.ts` added `['revision_history_json', 'ALTER TABLE pelago_delegations ADD COLUMN revision_history_json TEXT']` inside `openWalDatabase({ schemaVersion: 1, migrate })`, **without incrementing `schemaVersion` from `1` to `2`**.

`openWalDatabase` strictly gates execution of `migrate()` on `PRAGMA user_version < schemaVersion`. Fresh databases in unit tests started at `user_version = 0` and ran `migrate()`, masking the defect; existing production databases already had `user_version = 1` and skipped `migrate()` entirely.

## Fix
1. Bumped `PelagoOrgStore.open()` to `schemaVersion: 2` so every existing `user_version = 1` database transactionally executes the column migrations and advances to `user_version = 2`.
2. Guarded the post-session-start `updateDelegation` call in `PelagoDelegationSupervisor.dispatch()` so unexpected persistence errors cancel the newly launched session cleanly.

## Permanent Regression Fence
- `src/main/bots/pelago-org/pelago-v39-upgrade-and-shared-brain.test.ts`: creates a real legacy SQLite database with `PRAGMA user_version = 1` lacking `revision_history_json` (and prior additive columns), opens it through `PelagoOrgStore.open()`, and asserts `PRAGMA user_version = 2` plus full `createDelegation`, `updateDelegation`, `reject` (`revisionHistory`), and `cancel` operations.
- **Invariant**: Every additive column or table change in any `openWalDatabase` store MUST increment `schemaVersion` AND add an explicit upgrade test starting from the previous `PRAGMA user_version`.

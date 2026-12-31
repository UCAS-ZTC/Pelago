# Pelago Tool Cards

Each migrated built-in tool (51 so far: all `office`, `presentation`, `web`, `browser`, `vault`, `server`, `a2a`, `approval`, `company`, `runs`, `delegation`, `teammate`, `subordinate`, `shared_memory`, and `dashboard_card` tools, plus `read_file`, `undo_file_change`, `resolve_reference`, `draft_email`, `im_send_file`, `run_result`, `workspace_list`, and `artifact_inspect`) has one plain-data card split by process boundary:

- `src/shared/pelago-tools/cards/<tool>.ts` (`PelagoToolSharedCard`): renderer/CLI/mobile-safe metadata (icon category, activity name, i18n tool-words key, line-label spec, CLI command, `PELAGO_EMPLOYEE_TOOLS` flag, approval kind/copy). Shared approval copy lives in `src/shared/pelago-tools/shared-approval-specs.ts`. Never imports `src/main`.
- `src/main/pelago-tools/cards/<tool>.ts` (`PelagoToolCard`): spreads its shared card and adds model description/schema, compact description/keywords, `DirectToolDescriptor`, aliases/no-fuzzy, CLI command tier, `--from` spec, delegation progress phrase key, background promotion, and trilingual tool-word verification strings. Shared description/keyword fragments live in `src/main/pelago-tools/cards/shared-snippets.ts`.

Cards hold **what a tool is**, never **how it runs** (execution, approval logic, role visibility, SSRF/URL guards, and secret injection stay in their own modules). Required fields are enforced at compile time via `satisfies`; plain-object lookups by tool name must use `Object.hasOwn`.

## Adding a new tool today

Target end state: **1 card + 1 executor function**. Today, adding one new employee tool requires:

1. **Card data (4 files — 2 card files + 2 barrel registrations):**
   - Create `src/shared/pelago-tools/cards/<tool>.ts` and register it in `src/shared/pelago-tools/card-registry.ts`.
   - Create `src/main/pelago-tools/cards/<tool>.ts` and register it in `src/main/pelago-tools/card-registry.ts`.
   - Why 2+2 instead of 1: renderer/CLI bundles cannot import `src/main`, and static barrels keep Vite/esbuild bundling deterministic without filesystem scanning.
2. **Executor (1–2 files):**
   - Implement the executor and register it in `DIRECT_SANDBOXED_TOOL_EXECUTORS` (`src/main/pelago-direct/pelago-direct-tool-runner.ts`) or `executeDirectCollabTool` (`pelago-direct-collab-executor.ts`).

The declarative metadata tables (model definitions for all migrated groups `office`/`presentation`/`web`/`browser`/`vault`/`server`/`collab`, descriptors, compact catalog/keywords, aliases/no-fuzzy, `PELAGO_NATIVE_TOOL_COMMANDS`, `pelago-cli-command-tiers`, icons, activity words, line labels, `pelagoToolWords`, delegation activity, background promotion, approval copy for card-owned kinds, `argsFromFile`, and `PELAGO_EMPLOYEE_TOOLS` — now 100% card-generated) pick up the new card automatically. Legacy `office`, `presentation`, `web`, `browser`, `read_file`, `vault`, `server`, `a2a`, `approval`, `questions`, `teammate`, `subordinate`, and `cards` def files have been deleted and replaced by exports from `src/main/pelago-tools/index.ts`.

## Remaining places still touched today (and why)

- **Three locale catalogs** (`src/shared/i18n/pelago-{en,zh,zh-Hant}.json`, 3 files): required when adding a new `pelago.toolWords.*` or approval i18n key; desktop i18next reads translations from these JSON catalogs.
- **CLI command spec & handler** (`src/cli/specs/pelago-employee-tools.ts`, `src/cli/bots/pelago-employee-tools.ts`, 2 files) + **parity test sample** (`src/main/employee-actions/employee-native-command-parity.test.ts`, 1 file): still needed while Antigravity/Codex invoke tools via `pelago bot ...` commands.
- **Core tool list in `pelago-direct-tool-definitions.ts`**: only if adding a new `core` group tool; `office`, `presentation`, `web`, `browser`, `vault`, `server`, and `collab` already merge from cards.
- **Governance / policy / boundary / preamble files** (only if new behavior is needed): execution-gate and role-visibility rules (`pelago-direct-tool-policy.ts`, `pelago-direct-governance-policy.ts`, `pelago-direct-collab-tool-defs-automation.ts`, `pelago-direct-collab-tool-defs-company.ts`), new `PelagoApprovalRequestKind` entries, whole-file path mapping (`pelago-direct-file-write-tools.ts`), or engine/role prompt prose (`bot-preamble-engine-tools.ts`, `pelago-org-command-hints.ts`, `employee-tool-parity.ts`) stay separate because they contain behavioral logic or role-specific wording.

## Guards

- `src/main/pelago-tools/tool-tables-snapshot.test.ts`, `-round2`, `-round3`, and `-round4`: byte-for-byte baseline snapshots of all tool tables and edge cases (order included).
- `src/main/pelago-tools/tool-cards-integrity.test.ts`: fails on any card/hand-written overlap, missing generated entry, conflicting shared approval copy, or `Object.prototype` lookup leak.

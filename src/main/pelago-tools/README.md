# Pelago Tool Cards

All 64 Pelago-owned built-in tools (every `office`, `presentation`, `web`, `browser`, `vault`, `server`, and `collab` tool — including `delegation`, `approval`, `company`, `teammate`, `subordinate`, `shared_memory`, `dashboard_card`, `pipeline`, `model`, `code`, `automation`, `runs`, `a2a`, `im_send_file`, `draft_email`, `workspace_list`, `artifact_inspect` — plus `read_file`, `extract_grounded`, `undo_file_change`, and `resolve_reference`) have one plain-data card split by process boundary:

- `src/shared/pelago-tools/cards/<tool>.ts` (`PelagoToolSharedCard`): renderer/CLI/mobile-safe metadata (icon category, activity name, i18n tool-words key, line-label spec, CLI command, `PELAGO_EMPLOYEE_TOOLS` flag, approval kind/copy). Shared approval copy lives in `src/shared/pelago-tools/shared-approval-specs.ts`. Never imports `src/main`.
- `src/main/pelago-tools/cards/<tool>.ts` (`PelagoToolCard`): spreads its shared card and adds model description/schema, compact description/keywords, `DirectToolDescriptor`, aliases/no-fuzzy, CLI command tier, `--from` spec, delegation progress phrase key, background promotion, and trilingual tool-word verification strings. Shared fragments live in `src/main/pelago-tools/cards/shared-snippets.ts`; sub-group exports live in `src/main/pelago-tools/card-group-exports.ts`.

Engine-owned / Pelago-Direct-only core tools (`list_files`, `grep`, `write_file`, `edit_file`, `delete_file`, `run_shell`, `ask_user_question`, `run_batch_script`, `model_run`) stay uncarded by design. Cards hold **what a tool is**, never **how it runs** (execution, argument parsing, approval logic, role visibility, SSRF/URL guards, and secret injection stay in their own modules). Required fields are enforced at compile time via `satisfies`; plain-object lookups by tool name must use `Object.hasOwn`.

## The entrance for Antigravity and Codex (`entrance/`)

- **Short list**: a chat lists about a dozen tools by role (`coreEntranceTools` in `src/shared/ztc-bots/pelago-tool-entrance.ts`, with the counts behind the choice) plus `find_tools` and `use_tool`; under 15,000 characters, fenced by `tool-entrance-find.test.ts`. A new card is found and callable at once; it enters the list only by being added there.
- **Why `use_tool`**: Codex 0.180 reads the list once and ignores `tools/list_changed` (its feature `mcp_tool_list_changed` is off, and changed nothing when on); Antigravity has no stream here to hear it on. So found tools are called by name, on both engines alike. `unwrapToolUse` turns the call into the real one before tickets, rules, record and chat row see it.
- **Who is told what**: `tool-entrance-chats.ts` notes at each engine start whether that chat got the entrance. Pass the chat to `callsPelagoTools(agent, sessionId)` wherever it is known. `tool-entrance-turn-context.ts` adds, ahead of a message that names a tool, how this very chat reaches it, and tells an old chat once about the change.
- **Default**: one line, `TOOL_ENTRANCE_ON_BY_DEFAULT` in `src/shared/ztc-bots/pelago-tool-entrance-choice.ts`. What an owner set by hand stays.

## Adding a new tool today

Target end state: **1 card + 1 executor function**. Today, adding one new tool requires:

1. **Card data (4 files — 2 card files + 2 barrel registrations):**
   - Create `src/shared/pelago-tools/cards/<tool>.ts` and register it in `src/shared/pelago-tools/card-registry.ts`.
   - Create `src/main/pelago-tools/cards/<tool>.ts` and register it in `src/main/pelago-tools/card-registry.ts`.
   - Why 2+2 instead of 1: renderer/CLI bundles cannot import `src/main`, and static barrels keep Vite/esbuild bundling deterministic without filesystem scanning.
2. **Executor (1–2 files):**
   - Implement the executor and register it in `DIRECT_SANDBOXED_TOOL_EXECUTORS` (`src/main/pelago-direct/pelago-direct-tool-runner.ts`) or `executeDirectCollabTool` (`pelago-direct-collab-executor.ts`).

The declarative metadata tables (all `office`/`presentation`/`web`/`browser`/`vault`/`server`/`collab` model definitions, descriptors, compact catalog/keywords, aliases/no-fuzzy, `PELAGO_NATIVE_TOOL_COMMANDS`, `pelago-cli-command-tiers`, icons, `FRIENDLY_BUILTIN_TOOL_NAMES`, line labels, `pelagoToolWords`, `HANDWRITTEN_DIRECT_DELEGATION_ACTIVITY`, background promotion, card-owned approval copy, `argsFromFile`, and `PELAGO_EMPLOYEE_TOOLS`) are 100% card-generated for all migrated tools. All legacy standalone def files (`office`, `presentation`, `web`, `browser`, `read_file`, `vault`, `server`, `a2a`, `approval`, `questions`, `teammate`, `subordinate`, `cards`, `ops`, `dev`, `model`) have been deleted and replaced by exports from `src/main/pelago-tools/index.ts`.

## Remaining places still touched today (and why)

- **Three locale catalogs** (`src/shared/i18n/pelago-{en,zh,zh-Hant}.json`, 3 files): required when adding a new `pelago.toolWords.*` or approval i18n key; desktop i18next reads translations from these JSON catalogs.
- **CLI command spec & handler** (`src/cli/specs/pelago-employee-tools.ts`, `src/cli/bots/pelago-employee-tools.ts`, 2 files) + **parity test sample** (`src/main/employee-actions/employee-native-command-parity.test.ts`, 1 file): still needed while Antigravity/Codex invoke tools via `pelago bot ...` commands.
- **Core tool list in `pelago-direct-tool-definitions.ts`**: only if adding a new `core` group tool; all other groups merge directly from cards.
- **Governance / policy / boundary / preamble files** (only if new behavior is needed): execution-gate, argument parsing, and role-visibility rules (`pelago-direct-tool-policy.ts`, `pelago-direct-governance-policy.ts`, `pelago-direct-collab-tool-defs-automation*.ts`, `pelago-direct-collab-tool-defs-company.ts`), new `PelagoApprovalRequestKind` entries, whole-file path mapping (`pelago-direct-file-write-tools.ts`), or engine/role prompt prose (`bot-preamble-engine-tools.ts`, `pelago-org-command-hints.ts`, `employee-tool-parity.ts`) stay separate because they contain behavioral logic or role-specific wording.

## Guards

- `src/main/pelago-tools/tool-tables-snapshot.test.ts`, `-round2`, `-round3`, `-round4`, and `-round5`: byte-for-byte baseline snapshots of all tool tables and edge cases (order included).
- `src/main/pelago-tools/tool-cards-integrity.test.ts` & `tool-cards-boundaries.test.ts`: fail on any card/hand-written overlap, missing generated entry, conflicting shared approval copy, `Object.prototype` lookup leak, non-ASCII character, or main/electron/zod boundary breach.

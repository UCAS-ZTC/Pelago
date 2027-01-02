# AGENTS.md — Pelago Engineering Constitution

Non-negotiable invariants for every engineer and coding agent working in this repository.

## 0. Postmortem-First Discipline

Before modifying hardened subsystems — packaging & `orcad-template`, Model Routing Center & Credential Vault, Privacy Guard, SQLite stores, release workflows, or structured chat state — read the relevant entries in [`postmortem/`](postmortem/README.md) first and keep every linked Regression Fence green.

## 1. Brand & Terminology Redlines

- **Product name**: `Pelago`.
- **Model gateway / routing subsystem name**: `模型路由中心` (ZH) / `Model Routing Center` (EN).
- **NEVER** emit legacy or forbidden terms (`Magpie`, `Model Fabric`, `模型织网`, `模型织物`, `模型織網`, `模型織物`, or user-facing `Orca` brand prose) in UI copy, CLI help/output, dialogs, error envelopes, or locale catalogs.
- **Preserve upgrade & technical identifiers**: Do NOT rename protected technical identifiers (macOS/Linux appIds and executable names, `orcad`, `orca.yaml`, `pelago.modelFabric.*` RPC prefixes, or unset `extraMetadata.productName` on Windows).
- **Windows program identity** (since 0.2.25): `Pelago.exe`, appId `com.ucasztc.pelago`. `Orca.exe` and `com.stablyai.orca` belong to the original Orca; on Windows only `config/nsis/pelago-former-install.nsh` may act on them, and only after it has recognised a Pelago up to 0.2.24.
- **User data folders**: on Windows user data lives in `~/.pelago` and `%APPDATA%\Pelago` as soon as the mark `pelago-home.json` is there, and in `~/.orca` and `%APPDATA%\Orca` before that. Linux, macOS, WSL and remote hosts keep the old names.
  - Only `src/shared/app-lifecycle/pelago-data-places.ts`, `src/main/data-places/` and `src/main/data-move/` know the names. Everything else asks `pelagoHomeFolder()` / `pelagoUserDataFolder()`; **NEVER** join a folder name by hand.
  - Security rules that **close** the data folder take both names at all times; rules that **open** something (own home, shared folders) take only the name in force.
  - A missing or unreadable mark **MUST** stop the start. **NEVER** fall back to the old folders, never write to them after a move, and never show an empty company while old data is there.
  - Keep `old-data-name-count`, `guards-with-both-names` and `every-store-in-one-pair` in `src/main/data-places/` passing; the count may only fall.
- Keep `src/shared/i18n/pelago-brand-boundary-guard.test.ts` passing with zero violations.

## 2. Zero-Trust Security Fences

- **Plugin isolation**: Third-party plugins run exclusively inside dedicated child Workers + Guest Iframes with content SHA verification and Kill-List (`src/main/plugins/`). **NEVER** dynamically `import()` untrusted plugin code inside the Electron main process.
- **Credential Vault zero-plaintext**: Secrets live inside OS-backed Vault (`DPAPI` / Keychain, `0o600` file hardening via `src/main/bots/pelago-vault/`) and are injected only at the proxy/transport boundary. **NEVER** backfill raw secrets into `Bash` / `Write` arguments, tool outputs, logs, or cross-origin provider edits — changing a provider's `baseUrl` origin, `protocol`, `authHeaderMode`, or `allowPrivateNetwork` with existing keys MUST fail unless `resetKeysOnOriginChange: true` atomically purges saved keys (`src/main/model-fabric/model-fabric-provider-mutations.ts`).
- **Outbound DLP**: Every outbound IM bridge message and attachment (including recursive OOXML ZIP, PDF, and PNG/EXIF inspection) must pass `src/main/im-bridge/im-bridge-outbound-secret-scan.ts` (fail-closed on unreadable or corrupt archives).
- **Path & Shell sandboxing**: Maintain `O_NOFOLLOW` symlink/TOCTOU guards (`src/main/pelago-direct/pelago-direct-path-sandbox.ts`) and strict positive-allowlist read-only shell checks + `READONLY_GIT_NEGATIVE_PATHSPECS` (`src/main/pelago-direct/pelago-direct-readonly-shell.ts`). Command policy classification ALWAYS executes on the original command before any wrapper or output filter.
- **Loopback `Origin + Host` guard**: Binding `127.0.0.1` is NOT a security boundary. Every local HTTP / WebSocket listener (`createServer` / `WebSocketServer`) MUST validate `Host` (anti-DNS-rebinding) and reject unauthorized cross-origin browser `Origin` / `Sec-Fetch-Site` requests.
- **No ToS-violating evasion**: **NEVER** implement subscription OAuth spoofing/cloaking, anti-bot or CAPTCHA bypasses, or automated circumvention of login/payment/OTP gates — always pause and hand off to explicit user action.

## 3. State & SQLite Invariants

- **Append-Only `AgentJournal` + `clientMessageId`**: Structured chat uses append-only `AgentJournal` with monotonic sequence/epoch and immutable `clientMessageId` (`agentJournalSubmissionKey`) across optimistic echo and persisted rows. Never overwrite live stream state with stale unvalidated snapshots, never overload completion broadcasts with reset semantics (`reason: 'reset'`), and never key per-message UI state on mutable row IDs.
- **SQLite migrations & hygiene**:
  - Schema changes MUST use transactional forward migrations keyed on `PRAGMA user_version` (`src/main/sqlite/open-wal-database.ts` / `sqlite-schema-write-floor.ts`) with `0o600` file hardening (`hardenSqliteDatabaseFiles`).
  - Enable `PRAGMA auto_vacuum = INCREMENTAL` on new WAL databases and pair with idle shrinkage.
  - Any table-rebuild migration (`CREATE *_next` -> copy -> `DROP` -> `RENAME`) MUST pass `PRAGMA foreign_key_check` with zero rows before committing.

## 4. UI, Dual-Theme & i18n Discipline

- **Nebula Aura semantic tokens**: Built-in defaults are **Nebula Aura Light** and **Nebula Aura Violet** across main/space/popout windows, Monaco, xterm, and mobile. Use semantic design-system tokens only — **zero hardcoded raw hex/rgb colors** in UI components (`pnpm run lint:design-system`).
- **3-locale catalog parity**: Keep `en`, `zh`, and `zh-Hant` overlays (`src/shared/i18n/pelago-{en,zh,zh-Hant}.json`) and base catalogs (`src/renderer/src/i18n/locales/`) 100% synchronized in keys, placeholders, and Pelago terminology (`pnpm run verify:localization-catalog`).

## 5. Release, Ratchets & Verification Gates

- **Post-publish public URL verification**: Draft upload or green CI is NOT release proof. Immediately after `gh release edit --draft=false`, verify public unauthenticated HTTPS downloads (`latest.yml`, `SHA256SUMS.txt`, installer `.exe`, `.blockmap`, exact byte lengths) via:
  ```bash
  node config/scripts/release/verify-release-feed.mjs --version <X.Y.Z>
  ```
- **Privacy Guard (`--all` + `--commit-range`)**: Every PR, push, and release MUST pass both working-tree and commit-history secret scanning with zero leaks:
  ```bash
  node config/scripts/ztc/ztc-privacy-guard.mjs --all
  node config/scripts/ztc/ztc-privacy-guard.mjs --commit-range <base>..<head>
  ```
  In tests, construct synthetic secret strings dynamically (e.g. `['sk', 'proj', 'example'].join('-')`) — NEVER commit raw secret-shaped literals or weaken `config/ztc-privacy-allowlist.json`.
- **Static ratchets & runtime boundaries**:
  - Respect file-size budgets enforced by `.oxlintrc.json` and `pnpm run check:max-lines-ratchet` (`.ts` ≤ 300, `.tsx` ≤ 400, `.mjs` ≤ 600, tests ≤ 800 non-blank/non-comment lines).
  - Keep headless runtime, CLI, and `orcad` bundles 100% free of `electron` imports (`pnpm run check:runtime-electron-ratchet`) and 100% ASCII-clean (use `\uXXXX` escapes inside server-reachable regex literals for non-ASCII characters).
  - Keep every checked-in test collected by a runner (`pnpm run check:test-file-runners`) and run `pnpm run check:ratchets` when touching guarded boundaries.
- **Incident closure**: Every P0/P1 incident or cross-version regression requires a concise [`postmortem/YYYYMMDD-<slug>.md`](postmortem/README.md) report linked to a permanent Regression Fence test.

## 6. Several Agents, One Repository

Different agents (Claude, GPT, Gemini, and others) work here at the same time and cannot see each other's sessions. Git and pull requests are the only shared state.

- **One task, one branch, one worktree**: Start each task from the latest `origin/main` on a branch named `<agent>/<task>`. **NEVER** commit, reset, rebase, stash, or clean in another agent's branch or worktree.
- **Claim before editing**: Run `gh pr list` first. Then push the branch and open a **draft** PR that names the area and the main files you will change. If an open PR already covers those files, stop and ask the owner.
- **`main` changes only through a PR**: No direct pushes to `main`. A PR is ready when `Pelago Full Tests`, `Pelago Core CI`, and the privacy check are green. The owner decides when it merges.
- **One release agent**: Only the agent the owner names for a version bumps version numbers, edits release notes, tags, or publishes. A release is cut from `main`, never from an unmerged branch.
- **Sync after every merge**: When `main` moves, merge `origin/main` into your branch before continuing. Resolve conflicts by keeping both intents; if you cannot tell the intent, ask the owner.
- **Hand over in the PR**: State what changed, what you checked, and what is still unchecked. Unpushed work does not exist for the other agents.

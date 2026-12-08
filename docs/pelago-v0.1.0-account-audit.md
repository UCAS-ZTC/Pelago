# Pelago `v0.1.0` Account & Cloud Dependency Isolation Audit

> **Audit scope**: Read-only codebase inventory conducted on the `v0.0.9` working tree based on `dff27b58` (`v0.0.8` tag) — **zero runtime auth or pairing behavior modified**.
> **Purpose**: Provide verified file-level evidence, protocol boundaries, active endpoints, and hidden couplings before locking `v0.1.0`'s account strategy (Pure Accountless Local vs. Self-Hosted Lightweight Account/Relay).

---

## 1. Executive Summary & Exact Match Counts

Running the baseline query:

```bash
git grep -lE "orcaAccount|orcaAuth|relayEnabled" -- src/renderer/src src/main
```

returns **53 files** (`30` in `src/main/`, `23` in `src/renderer/src/`). Expanding to the four core app layers (`src/main`, `src/preload`, `src/shared`, `src/renderer/src`) returns **59 files** (`+6` in `src/shared/`, `0` in `src/preload/`), and expanding across **all of `src/`** returns **60 files** (`+1` in `src/cli/accounts/auth.ts`). Outside `src/`, the same regex matches **15** additional files (`mobile/src/` 3 source + 11 locale JSONs, plus `config/scripts/locale-catalog/locale-ko-key-overrides.json`). Note that `relayEnabled` (case-sensitive) matches **0** files repo-wide.

Breaking down all **60** matches across `src/`:

| Category                                                                                    | `src/main/` | `src/renderer/src/` | Subtotal (`main`+`renderer`) |           `src/shared/` | `src/cli/` | All `src/` |
| ------------------------------------------------------------------------------------------- | ----------: | ------------------: | ---------------------------: | ----------------------: | ---------: | ---------: |
| **True production account / RPC / relay source**                                            |          23 |                  10 |                       **33** | 3 _(incl. 1 generated)_ |          1 |     **37** |
| **Test / fixture files** (`orcaAccount`)                                                    |           1 |                   2 |                        **3** |                       0 |          0 |      **3** |
| **False-positive `orcaAuthored` message provenance** _(4 prod + 2 test, local SQLite only)_ |           6 |                   0 |                        **6** |                       0 |          0 |      **6** |
| **Translation catalogs** (`locales/*.json` / `pelago-*.json`)                               |           0 |                  11 |                       **11** |                       3 |          0 |     **14** |
| **Total regex matches**                                                                     |      **30** |              **23** |                       **53** |                   **6** |      **1** |     **60** |

> **Key takeaway**: Core Pelago AI Company workflows (Briefing, Operating Digest, Org Chart & 5-level Departments, Mode A/B/C Governance & Approvals, Shared Brain `SOUL.md`/`MEMORY.md`, 3-tier Model Routing & FinOps SQLite ledger, Event Engine, Local/SSH/WSL Workspaces, Automations, MCP Servers, Skills, and `.pelago.json` Company Snapshots) **already operate 100% locally without any cloud account**. Only optional cloud-assisted features (cross-NAT Mobile Relay, public artifact/bot/skill share publishing, cloud Slack/external connector bridge, and cloud profile/org policies) depend on cloud sign-in — **plus two active packaged `orca.dev` plugin metadata endpoints (`kill-list.json`, `stats.json`)** documented in Section 3.

### Companion Cloud & Profile Subsystem Directories (`git ls-files`)

Beyond files matching `orcaAccount|orcaAuth|relayEnabled`, a broader `v0.1.0` removal or replacement touches these 13 companion directories:

| Directory                                    | Total files | Production files | Role                                                                                                                                 |
| -------------------------------------------- | ----------: | ---------------: | ------------------------------------------------------------------------------------------------------------------------------------ |
| `src/main/orca-profiles/`                    |          88 |               75 | Local + cloud-linked profile store, OAuth PKCE flow, session refresh, managed policy, team capability cache, account deletion client |
| `src/main/connector-cloud/`                  |          72 |               54 | Cloud connector bridge (Slack / external conversations, cloud webhooks)                                                              |
| `src/main/runtime/mobile-cloud-relay/`       |          53 |               49 | Cloud relay region catalog, WebSocket relay control client & tunnel transport                                                        |
| `src/main/runtime/push/`                     |          34 |               26 | Mobile push gateway session & E2EE host-key challenge dispatch (`push.onorca.dev`)                                                   |
| `src/main/runtime/mobile-desktop-relay/`     |          32 |               26 | Desktop-side mobile relay host bridge & pairing lifecycle                                                                            |
| `src/main/bots/sharing/`                     |          25 |               21 | Bot package publish & receive share links (`share.onorca.dev` / `app.orca.dev`)                                                      |
| `src/main/artifacts/`                        |          13 |               12 | Artifact public link publishing, update & revocation (`share.onorca.dev`)                                                            |
| `src/shared/orca-profiles/`                  |          12 |               11 | Profile/auth types, 10 `ORCA_CLOUD_TEAM_POLICY_FLAGS`, managed auth gate, deletion guards                                            |
| `src/main/ipc/profiles/`                     |           9 |                8 | Electron IPC handlers for `orcaProfiles:*`                                                                                           |
| `src/main/skills/cloud/`                     |           9 |                9 | Skill share cloud package publishing & resolution (`share.onorca.dev`)                                                               |
| `src/renderer/src/components/orca-profiles/` |           6 |                5 | Auth status refresh hook, `ManagedSignInGate`, sign-out confirmation, cloud dialogs                                                  |
| `src/preload/api/mobile/`                    |           3 |                3 | Preload bridge for mobile pairing & legacy relay bridge                                                                              |
| `src/preload/api/profiles/`                  |           2 |                2 | Preload bridge exposing `initialManagedDevice`, 21 `orcaProfiles:*` invoke channels, and 2 event listeners                           |

---

## 2. Three-Tier Capability Isolation Matrix

| Tier                                                                         | Capabilities                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Auth Required                              | Network Dependency                    | Status under `v0.1.0` Pure Local                                                               |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **Tier 1 · 100% Offline / Local & Direct Host**                              | Company Desk shell, Briefing live cards & pinning/reorder, Zero-token Morning/Weekly Operating Digests, Org Chart pyramid/list & 5-level departments (`PELAGO_MAX_DEPARTMENT_DEPTH = 5`), Mode A/B/C governance & audit rollback, Zero-token stall watchdog, Shared Brain (`SOUL.md`/`MEMORY.md`/topics/defaults), 3-tier model catalog/routing & FinOps ROI SQLite ledger, Event Engine (`emit_event`, `upsert_card`, `patch_card`, `wake_bot`, `run_automation`, `run_command`), Local/Folder/Git worktree workspaces, SSH & WSL remote runtimes, Local mobile pairing (LAN / Tailscale / WireGuard), `.pelago.json` redacted snapshots, Local-only GitHub Issues feedback & crash handoff | **None**                                   | None (or user's own SSH/LAN)          | **Unchanged — 100% functional** _(must bypass OS managed-policy lockout in Pure Local builds)_ |
| **Tier 2 · External Provider CLI / OAuth** _(user-owned keys/subscriptions)_ | Claude Code, Codex, OpenCode, Gemini CLI, Cursor, Antigravity, Grok, etc.; 12-provider Model Quota Bar; 7 forge/issue providers (GitHub, GitLab, Bitbucket, Azure DevOps, Gitea, Linear, Jira); local MCP servers & user Google OAuth                                                                                                                                                                                                                                                                                                                                                                                                                                                        | **Provider's own CLI login / PAT / OAuth** | Direct to respective provider API     | **Unchanged — independent of cloud account**                                                   |
| **Tier 3A · Cloud Services Without Account Sign-In**                         | Mobile Push (`push.onorca.dev`, E2EE host-key challenge/session), **receiving/resolving** Bot & Skill share links (`withoutAuth`), packaged plugin kill-list & install-stats polls (`orca.dev/plugins/*.json`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | **None** _(host key or anonymous read)_    | Upstream / self-hosted cloud endpoint | **Disable or re-point explicitly** _(do not assume signed-out skips them!)_                    |
| **Tier 3B · Optional Cloud Compatibility (Signed-In)**                       | Cross-NAT Mobile Relay (`relay.onorca.dev` + dynamic cell WebSocket), **publishing/managing** Public Artifacts, Bot share links & Skill share links (`share.onorca.dev`), Cloud Connector / Slack bridge (`connector.orca.dev`), Cloud-linked profiles, org roles & Cloud Console (`login.onorca.dev`, `console.orca.dev`), Account deletion                                                                                                                                                                                                                                                                                                                                                 | **Optional cloud account sign-in**         | Upstream / self-hosted cloud API      | **Gated off gracefully** (or re-pointed to self-hosted service in Option 2)                    |

---

## 3. Verified Cloud, Plugin Metadata & Telemetry Endpoints

### 3.1 Auth, Relay, Push & Sharing Endpoints

| Service                                  | Production URL / Constant                                                                                                                            | Authoritative File                                                                                                                                                             | Guard / Override Behavior                                                                                                                                       |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity, OAuth PKCE, Org & Deletion API | `https://login.onorca.dev` (`clientId: 'orca-desktop'`; `/v1/desktop/account/deletion`, `/v1/desktop/orgs/:orgId/...`, `/v1/desktop/console/ticket`) | `src/main/orca-profiles/cloud-auth/profile-cloud-auth-config.ts:26-27`, `account-deletion-client.ts:11`, `profile-cloud-org-members-client.ts:102`, `cloud-console-link.ts:21` | `packaged && managed` builds ignore `ORCA_CLOUD_*` env overrides (`profile-cloud-auth-config.ts:46`)                                                            |
| Cloud Console                            | `https://console.orca.dev` _(also `console.onorca.dev`, via `session.capabilities.consoleOrigin` / `ORCA_CLOUD_CONSOLE_URL`)_                        | `src/main/orca-profiles/cloud-console/cloud-console-link.ts:25-34,113-125`                                                                                                     | Redirected with short-lived ticket                                                                                                                              |
| Mobile Relay Director & Dynamic Cells    | `https://relay.onorca.dev` (`/v1/regions` -> dynamic WebSocket `cellUrl`, e.g. `relay-c1.onorca.dev`)                                                | `profile-cloud-auth-config.ts:28`, `src/main/runtime/mobile-cloud-relay/region-selection/relay-region-catalog-fetch.ts:15`                                                     | Requires relay token from `relayTokenEndpoint`                                                                                                                  |
| Mobile Push Gateway                      | `https://push.onorca.dev`                                                                                                                            | `src/main/runtime/push/push-gateway-origin.ts:4`                                                                                                                               | Uses E2EE host-key auth (no cloud account). `https://` `ORCA_PUSH_GATEWAY_URL` overrides even in packaged builds (`!packaged` only toggles `allowLoopbackHttp`) |
| Artifacts, Skills & Bots Cloud API       | `https://share.onorca.dev`                                                                                                                           | `src/main/artifacts/artifact-cloud-config.ts:3,21-28`, `src/main/skills/cloud/skill-cloud-auth.ts:18`, `src/main/bots/sharing/bot-share-client.ts:302`                         | Hard allowlist pinned to `onorca.dev`, `orca.dev`, or loopback. Serves **all three**: Artifacts, Skill shares, and Bot shares                                   |
| Cloud Connector (Slack / Ext.)           | `https://connector.orca.dev` _(legacy `connector.onorca.dev`)_                                                                                       | `src/main/connector-cloud/connector-origin.ts:3-5`                                                                                                                             | Token from `connectorTokenEndpoint`                                                                                                                             |
| Share Web Link Hosts                     | `app.orca.dev`, `share.orca.dev`, `share.onorca.dev`                                                                                                 | `src/shared/skills/sharing/skill-share-link.ts:2` _(UI: `SkillsPage.tsx:170`, `BotShareReceiveFlow.tsx:66`)_                                                                   | Active URL parser allowlist                                                                                                                                     |

### 3.2 Background Polled / Build-Gated Non-Account Endpoints

| Endpoint                  | URL / Env                                 | Authoritative File                                                   | Current Status in Pelago Builds                                                                                                                                            |
| ------------------------- | ----------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plugin kill-list          | `https://orca.dev/plugins/kill-list.json` | `src/main/plugins/catalog/plugin-kill-list-service.ts:11`            | **Actively polled** at startup & every 6h in packaged builds when `pluginSystemEnabled === true` (`main-process-plugins.ts:201-210,237-244`) — remove/re-point in `v0.1.0` |
| Plugin install stats      | `https://orca.dev/plugins/stats.json`     | `src/main/plugins/catalog/plugin-install-stats-service.ts:10`        | **Actively fetched** in packaged builds when `pluginSystemEnabled === true` (`main-process-plugins.ts:64-70`) — remove/re-point in `v0.1.0`                                |
| PostHog telemetry         | `https://us.i.posthog.com`                | `src/main/telemetry/posthog-transport.ts:92`, `client.ts:41-55,83`   | **Fail-closed disabled** unless `ORCA_BUILD_IDENTITY` (`stable`/`rc`) AND `ORCA_POSTHOG_WRITE_KEY` are injected at build time                                              |
| Diagnostic bundle upload  | `ORCA_DIAGNOSTICS_TOKEN_URL`              | `src/main/observability/diagnostic-upload-endpoint.ts:1-30`          | **Fail-closed disabled** (`null`) unless injected at build time; Pelago UI opens GitHub Issues instead                                                                     |
| Upstream feedback API     | `https://orca.dev/v1/feedback`            | `src/main/ipc/feedback/feedback-request.ts:9`, `feedback.ts:177-191` | **Disabled by default** unless `PELAGO_UPSTREAM_FEEDBACK_ENABLED === '1'`                                                                                                  |
| Upstream What's New nudge | `https://orca.dev/whats-new/nudge.json`   | `src/main/updater/nudges/nudge-campaign.ts:13-17`                    | **Disabled by default** unless `PELAGO_UPSTREAM_WHATS_NEW === '1'`                                                                                                         |

### 3.3 Team Policy & OS Managed-Policy Gate (`ORCA_CLOUD_TEAM_POLICY_FLAGS`)

`ORCA_CLOUD_TEAM_POLICY_FLAGS` (`src/shared/orca-profiles/orca-cloud-team-policy.ts:13-24`) defines **10 flags**: `mobileRelay` (`relay.use`), `bots` (`desktop.bots`), `computerUse` (`desktop.computerUse`), `browserUse` (`desktop.browserUse`), `keepAwake` (`desktop.keepAwake`), `artifactSharing` (`artifacts.share`), `plugins` (`desktop.plugins`), `officialPlugins` (`plugins.official`), `communityPlugins` (`plugins.community`), and `allowMemberSources` (`plugins.memberSources`).

> **Critical security-boundary detail (main vs. renderer)**: While the renderer helper `isOrcaCloudTeamFeatureBlocked` (`orca-cloud-team-policy.ts:48-53`) returns `false` when signed out, the **main-process** `isTeamFeatureBlocked(flag)` (`src/main/orca-profiles/cloud-auth/active-team-capabilities.ts:160-165`) checks `isActiveManagedAuthBlocked()` **first**. If an OS managed-policy file is present (`status === 'invalid'` fail-closed, or `status === 'active' && policy.requireSignIn` in `src/shared/orca-profiles/orca-managed-auth-gate.ts:82-106`), `isTeamFeatureBlocked(...)` returns **`true` even while signed out (`state: 'local'`)**, and `managedAuthRpcFence` blocks all runtime RPCs except `orcaAccount.*` and `status.get`. _(Note: `computer-team-policy.ts:6` reads `getActiveTeamCapabilities()?.flags[...]` directly rather than `isTeamFeatureBlocked`.)_

---

## 4. Decoupling Boundary Map

```mermaid
flowchart LR
  subgraph UI["Sandboxed Renderer UI (src/renderer/src)"]
    Desk["Pelago Company Desk<br/>(Briefing, Org, Shared, Events)"]
    Settings["Settings & Rail Account UI<br/>(OrcaAccountSettingsPane, AppRailAccountMenu,<br/>ManagedSignInGate)"]
    MobileUI["Mobile Companion & Skill Share UI<br/>(MobilePage, SkillShareDialog)"]
    ShareRpcUI["Artifacts & Bot Share UI<br/>(ArtifactsPage, BotShareReceiveFlow)"]
  end

  subgraph Bridge["Process Transport Seam"]
    PreloadProfile["Preload IPC: window.api.orcaProfiles<br/>(21 invoke + 2 events)"]
    PreloadMobile["Preload IPC: window.api.mobile / skills"]
    RpcSeam["Runtime RPC (callRuntimeRpc)<br/>(bots.*, pelago.*, orcaAccount.*, artifacts.*)"]
  end

  subgraph Main["Main / Runtime Process (src/main)"]
    LocalCore["Local Runtime & SQLite Stores<br/>(profile-index, bots, org, finops, events)"]
    AccountSvc["OrcaAccountService (core.orcaAccount)<br/>(boot-checked non-null today)"]
    Slot["orca-server-sign-in-slot.ts<br/>(RPC-only provider seam)"]
    CloudAuth["orca-profiles/cloud-auth<br/>(login.onorca.dev, managed-policy)"]
    RelayPush["mobile-cloud-relay & push<br/>(relay/push.onorca.dev)"]
    ShareSvc["artifacts, bots/sharing, skills/cloud<br/>& connector-cloud"]
  end

  Desk --> RpcSeam
  Desk --> PreloadMobile
  Settings --> PreloadProfile
  Settings --> RpcSeam
  MobileUI --> PreloadMobile
  ShareRpcUI --> RpcSeam

  PreloadProfile -->|"5 local profile IPCs"| LocalCore
  PreloadProfile -->|"16 cloud/org IPCs"| AccountSvc
  PreloadMobile --> RelayPush
  PreloadMobile --> ShareSvc
  RpcSeam -->|"Tier 1 domain RPCs"| LocalCore
  RpcSeam -->|"9 orcaAccount.* RPCs"| Slot
  RpcSeam -->|"artifacts.*, bots.share.*, connector.*"| ShareSvc
  RpcSeam -->|"mobileRelay.* (phone callers)"| RelayPush

  AccountSvc --> CloudAuth
  Slot -->|"Throws error if empty"| CloudAuth
  CloudAuth --> RelayPush
  CloudAuth --> ShareSvc
```

> **Important architectural boundary**: `src/main/orca-profiles/orca-server-sign-in-slot.ts` **only** backs the 9 Runtime RPC `orcaAccount.*` methods (`orca-account.ts:4,18`). If left empty (`resolveOrcaServerSignIn() === null`), calling any `orcaAccount.*` method **throws** `Error('Signing in to Orca is not available on this host. Update Orca on it.')` (while `runtime-status.ts:129,213` advertises `[]` capabilities). Desktop UI (`OrcaAccountSettingsPane`, `AppRailAccountMenu`, `ManagedSignInGate`) bypasses that slot and invokes `Preload IPC` -> `core.orcaAccount`, which `main-window-core-services.ts:67` and `register-core-handlers.ts:150-152` currently assert to be non-null at boot.

---

## 5. IPC & Runtime RPC Interface Inventory

### 5.1 Preload IPC (`src/preload/api/profiles/orca-profiles-bridge.ts`)

Also exposes non-IPC boolean `initialManagedDevice: process.argv.includes('--orca-managed-device')` (line 15).

- **Local profile lifecycle — reusable without cloud (5 invoke channels)**: `orcaProfiles:list`, `orcaProfiles:createLocal`, `orcaProfiles:switch`, `orcaProfiles:transferProject`, `orcaProfiles:findProjectProfiles`.
- **Cloud OAuth & session management (7 invoke + 2 event channels)**: `orcaProfiles:authStatus`, `orcaProfiles:createCloudLinked`, `orcaProfiles:connectCurrent`, `orcaProfiles:signInProgress`, `orcaProfiles:cancelSignIn`, `orcaProfiles:refreshAuth`, `orcaProfiles:signOutCurrent`; events `orcaProfiles:authStatusChanged` (`ORCA_PROFILE_AUTH_STATUS_CHANGED_CHANNEL`) and `orcaProfiles:signInProgressChanged` (`ORCA_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL`).
- **Cloud organization & account admin (9 invoke channels)**: `orcaProfiles:selectOrg`, `orcaProfiles:orgMembersList`, `orcaProfiles:orgMemberInvite`, `orcaProfiles:orgInviteRevoke`, `orcaProfiles:orgMemberChangeRole`, `orcaProfiles:orgMemberRemove`, `orcaProfiles:openCloudConsole`, `orcaProfiles:accountDeletionPreview`, `orcaProfiles:accountDeletionStart`.

### 5.2 Runtime RPC (`src/main/runtime/rpc/methods/`)

- **`orcaAccount.*` (9 methods, `methods/orca-account.ts:33-112`)**: `status`, `signIn.start`, `signIn.wait`, `signIn.complete`, `signIn.cancel`, `selectOrg`, `signOut`, `subscribe` (streaming), `unsubscribe`.
- **Mobile allowlist (`server/runtime-rpc-mobile-orca-account-methods.ts:3-13`)**: exposes **all 9** `orcaAccount.*` methods (`selectOrg`, `signIn.{cancel,complete,start,wait}`, `signOut`, `status`, `subscribe`, `unsubscribe`) to paired mobile devices.
- **Managed-auth fence (`dispatch/managed-auth-rpc-fence.ts:33-45`)**: when OS managed-auth gate blocks, rejects all runtime RPCs except `orcaAccount.*` and `status.get`.
- **`artifacts.*` (7 methods, `methods/artifacts/artifacts.ts`, registered in `methods/lazy-integration-rpc-method-groups.ts:75-78`)**: `list`, `publish`, `update`, `share`, `unshare`, `delete`, `getPublishedLink`.
- **Mobile relay & web group (`methods/lazy-rpc-method-groups.ts:85-100`)**: `['mobileRelay.', 'mobileWeb.']` (`mobileRelay.hosts.{list,worktrees,unwatchRows}`, `mobileRelay.projectSections`, alongside local `mobileWeb.bundle.*`).
- **Additional cloud-coupled RPC methods (`lazy-integration-rpc-method-groups.ts`, `methods/pairing/pairing.ts:109-138`)**:
  - `connector.*` (**8** methods: `reply`, `wakeReplyPlace`, `act`, `react`, `leaveThread`, `slackMirror.{set,post,status}`)
  - `bots.share.*` (**6** methods: `prepare`, `publish`, `view`, `stop`, `status`, `review`)
  - `skills.share` (**1** method)
  - `pairing.provisionRelay` & `host.declareAccount` (**2** methods)

---

## 6. Complete 60-File `src/` Inventory (`orcaAccount|orcaAuth|relayEnabled`)

### 6.1 `src/main/` — 23 Production Account/Relay Files + 1 Test File

| File                                                                     | Matched Symbol(s)                | Subsystem            | Decoupling Action (`v0.1.0`)                                         |
| ------------------------------------------------------------------------ | -------------------------------- | -------------------- | -------------------------------------------------------------------- |
| `src/main/connector-cloud/connector-cloud.ts`                            | `orcaAccountName`                | Cloud Connector      | Gate behind optional connector adapter                               |
| `src/main/core-desktop/desktop-core.ts`                                  | `orcaAccount`                    | Startup Wiring       | Inject disabled/stub account service instead of raw `null`           |
| `src/main/external-conversations/external-conversations-install.ts`      | `orcaAccountName`                | External Chat Bridge | Gate behind optional connector adapter                               |
| `src/main/ipc/profiles/orca-profile-account-deletion-handlers.ts`        | `orcaAccount`                    | Profile IPC          | Skip registration in accountless mode                                |
| `src/main/ipc/profiles/orca-profile-action-handlers.ts`                  | `orcaAccount`                    | Profile IPC          | Keep local profile handlers; stub/gate cloud actions & managed check |
| `src/main/ipc/profiles/orca-profiles.ts`                                 | `orcaAccount`                    | Profile IPC          | Return `{ state: 'local' }` when local-only                          |
| `src/main/ipc/register-core-handlers/core-handler-lifecycle.ts`          | `orcaAccount`                    | Core IPC Wiring      | Make `orcaAccount` dependency optional or no-op interface            |
| `src/main/ipc/register-core-handlers/register-core-handlers.ts`          | `orcaAccount`                    | Core IPC Wiring      | Remove boot-time non-null throw at lines 150-152                     |
| `src/main/orca-profiles/orca-server-sign-in-slot.ts`                     | `orcaAccountRuntimeCapabilities` | RPC Auth Seam        | Primary Runtime RPC adapter seam (keep)                              |
| `src/main/orca-profiles/orca-server-sign-in.ts`                          | `orcaAccountRuntimeCapabilities` | Server Sign-In       | Swap implementation or skip install                                  |
| `src/main/runtime/hosts/runtime-status.ts`                               | `orcaAccountRuntimeCapabilities` | Host Capabilities    | Returns `[]` when slot is unregistered                               |
| `src/main/runtime/rpc/callers/rpc-caller-typed-by.ts`                    | `orcaAccount`                    | RPC Caller Tagging   | Keep nullable / local-owner fallback                                 |
| `src/main/runtime/rpc/core.ts`                                           | `orcaAccount`                    | RPC Context          | Optional metadata field; keep `null` in local mode                   |
| `src/main/runtime/rpc/dispatch/managed-auth-rpc-fence.ts`                | `orcaAccount`                    | RPC Fence            | Bypass in pure accountless local mode                                |
| `src/main/runtime/rpc/dispatch/managed-auth-rpc-fence.test.ts` _(test)_  | `orcaAccount`                    | RPC Fence Test       | Keep alongside fence                                                 |
| `src/main/runtime/rpc/methods/lazy-rpc-method-groups.ts`                 | `orcaAccount`                    | RPC Group Loader     | Gate `orcaAccount.*` & `mobileRelay.*` groups                        |
| `src/main/runtime/rpc/methods/orca-account.ts`                           | `orcaAccount`                    | RPC Methods          | Throws `Error` when slot is empty (`lines 17-23`)                    |
| `src/main/runtime/rpc/server/pairing/device-entry.ts`                    | `orcaAccount`                    | Device Pairing       | Keep optional for LAN paired devices                                 |
| `src/main/runtime/rpc/server/pairing/device-registry-row-validation.ts`  | `orcaAccount`                    | Device Pairing       | Keep optional for backward-compatible DB rows                        |
| `src/main/runtime/rpc/server/pairing/device-registry.ts`                 | `orcaAccount`                    | Device Pairing       | Preserve local revocable per-device tokens                           |
| `src/main/runtime/rpc/server/runtime-rpc-mobile-devices.ts`              | `orcaAccount`                    | Mobile Devices       | Local pairing works with `orcaAccount: null`                         |
| `src/main/runtime/rpc/server/runtime-rpc-mobile-orca-account-methods.ts` | `orcaAccount`                    | Mobile Allowlist     | Empty allowlist when cloud auth disabled                             |
| `src/main/startup/agent-accounts/main-process-account-services.ts`       | `orcaAccount`                    | Startup Services     | Separate local CLI agent accounts from cloud account                 |
| `src/main/startup/main-window/main-window-core-services.ts`              | `orcaAccount`                    | Startup Services     | Remove boot-time non-null throw at line 67                           |

### 6.2 `src/main/` — 6 False-Positive `orcaAuthored` Files _(Local SQLite Only — Do NOT Remove)_

| File                                                                                                  | Matched Symbol | Actual Purpose                                                            |
| ----------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------- |
| `src/main/runtime/orchestration/db/messages/message-insert.ts`                                        | `orcaAuthored` | Tags locally generated system/app messages in orchestration SQLite        |
| `src/main/runtime/orchestration/db/messages/message-orca-provenance.ts`                               | `orcaAuthored` | Local provenance helper (`callerMailProvenance`) preventing mail spoofing |
| `src/main/runtime/orchestration/mailbox/structured-mail/structured-mail-source.test.ts` _(test)_      | `orcaAuthored` | Mailbox unit test                                                         |
| `src/main/runtime/orchestration/mailbox/structured-pointer/structured-mail-one-turn.test.ts` _(test)_ | `orcaAuthored` | Mailbox one-turn unit test                                                |
| `src/main/runtime/rpc/methods/bots-items-mail.ts`                                                     | `orcaAuthored` | Local bot item mail attribution                                           |
| `src/main/runtime/rpc/methods/orchestration/messaging/bot-request-send.ts`                            | `orcaAuthored` | Local agent-to-agent send attribution                                     |

### 6.3 `src/renderer/src/` — 10 Production Files + 2 Fixtures + 11 Locale Files

| File                                                                                         | Matched Symbol | Subsystem         | Decoupling Action (`v0.1.0`)                               |
| -------------------------------------------------------------------------------------------- | -------------- | ----------------- | ---------------------------------------------------------- |
| `src/renderer/src/components/app-rail/AppRailAccountMenu.tsx`                                | `orcaAccount`  | Classic Rail Menu | Hide cloud sign-in CTA in local-only mode                  |
| `src/renderer/src/components/app-rail/AppRailAccountMenuContent.tsx`                         | `orcaAccount`  | Classic Rail Menu | Keep local profile switch only                             |
| `src/renderer/src/components/bots/AccessGrant.fixture.tsx` _(fixture)_                       | `orcaAccount`  | UI Fixture        | Keep / adapt fixture                                       |
| `src/renderer/src/components/bots/bot-create-hosts.ts`                                       | `orcaAccount`  | Host Picker       | Skip `orcaAccount.status` query if capability absent       |
| `src/renderer/src/components/bots/settings-view/BotComputerPage.tsx`                         | `orcaAccount`  | Bot Settings      | Omit account row when host is local-only                   |
| `src/renderer/src/components/bots/slack/paired-slack-setup.fixture.tsx` _(fixture)_          | `orcaAccount`  | UI Fixture        | Keep / adapt fixture                                       |
| `src/renderer/src/components/settings/accounts/orca/OrcaAccountSettingsPane.tsx`             | `orcaAccount`  | Settings Pane     | Show local-only mode status or custom endpoint config      |
| `src/renderer/src/components/settings/accounts/orca/ServerOrcaAccountPane.tsx`               | `orcaAccount`  | Settings Pane     | Hide/replace when server omits sign-in capability          |
| `src/renderer/src/components/settings/accounts/orca/orca-account-settings-search.ts`         | `orcaAccount`  | Settings Search   | Gate entry on cloud mode flag                              |
| `src/renderer/src/components/settings/navigation/settings-navigation-capability-sections.ts` | `orcaAccount`  | Settings Nav      | Hide pane in pure local mode                               |
| `src/renderer/src/components/settings/page/settings-setup-workflow-section-renderers.tsx`    | `orcaAccount`  | Settings Renderer | Conditional pane mount                                     |
| `src/renderer/src/lib/bot-host-orca-account.ts`                                              | `orcaAccount`  | Renderer Client   | Short-circuit cleanly when capability absent               |
| `src/renderer/src/i18n/locales/{de,en,es,fr,ja,ko,pt,ru,tr,zh-Hant,zh}.json` _(11 files)_    | `orcaAccount`  | Base i18n         | Keep 0 diff (override via `src/shared/i18n/pelago-*.json`) |

### 6.4 `src/shared/` (6 Files) & `src/cli/` (1 File)

| File                                                      | Matched Symbol | Subsystem                                                            |
| --------------------------------------------------------- | -------------- | -------------------------------------------------------------------- |
| `src/shared/execution-host/host-operation-ownership.ts`   | `orcaAccount`  | Classifies `orcaAccount.*` as host-owned RPC                         |
| `src/shared/orca-account-runtime-capabilities.ts`         | `orcaAccount`  | Declares `orca-account.server-sign-in.v1` capability constants       |
| `src/shared/rpc-contract/rpc-params-catalog.generated.ts` | `orcaAccount`  | Generated RPC parameter schema catalog                               |
| `src/shared/i18n/pelago-{en,zh,zh-Hant}.json` _(3 files)_ | `orcaAccount`  | Pelago trilingual UI overrides                                       |
| `src/cli/accounts/auth.ts`                                | `orcaAccount`  | CLI `orca auth login / status / logout` (`orcaAccount.*` RPC client) |

---

## 7. `v0.1.0` Architecture Route Comparison & Hidden Couplings

| Dimension                    | Option 1 · Pure Accountless Local（纯无账号本地版）                                                                                                                                                                                                                    | Option 2 · Self-Hosted Lightweight Account & Relay（自建轻量云）                                                                                                                                                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Engineering effort**       | **Low (~1–2 weeks)**: Introduce `pelagoAccountMode = 'local-only'`, provide a stub `OrcaAccountService` (avoiding boot throws), disable plugin `kill-list`/`stats` polling, bypass OS managed-policy gate, default mobile pairing to `'local-only'`, gate cloud IPC/UI | **Medium-High (~4–6 weeks + backend + mobile build)**: Implement OAuth/magic-link login, WebSocket Relay Worker (Cloudflare Durable Objects), R2/S3 artifact & share bucket, APNs/FCM push proxy, Slack connector app, plus custom endpoint builds |
| **Ongoing ops & infra cost** | **USD 0 / month**, zero servers, zero SLA / on-call burden, zero DB backups                                                                                                                                                                                            | **~USD 5–30 / month baseline** (domain, Cloudflare Workers/DO/R2 or VPS, Supabase/Postgres, Apple push cert), plus abuse mitigation                                                                                                                |
| **Privacy & trust posture**  | **Maximum**: 0 telemetry, 0 `orca.dev` background polls, 0 user PII on third-party/author servers, 0 GDPR deletion liability                                                                                                                                           | Requires privacy policy, GDPR deletion endpoint, token rotation, abuse/moderation controls for public artifact/skill links & relay bandwidth                                                                                                       |
| **Remote host & mobile UX**  | SSH / WSL2 / LAN / Tailscale / WireGuard all work natively with zero account; **loses** 1-click cross-NAT mobile access without VPN                                                                                                                                    | 1-click cross-NAT mobile access + push alerts without Tailscale, plus hosted shareable artifact/skill/bot URLs                                                                                                                                     |
| **Client & Mobile parity**   | Works immediately with existing desktop runtime & LAN mobile pairing (`device-registry.ts` revocable tokens)                                                                                                                                                           | Requires **both** desktop and `mobile/` changes because `mobile/` compiles in hardcoded domain allowlists                                                                                                                                          |

### Four Critical Hidden Couplings to Handle in `v0.1.0`

1. **Managed Device Boot Lockout (`--orca-managed-device`)**: `createMainWindow.ts:171` appends `--orca-managed-device` when `isSignInRequiredByManagedPolicy()` returns `true` (including fail-closed on invalid policy files). `App.tsx:62-66` mounts `<ManagedSignInGate>` (`z-[120]` full-window lockout), `managedAuthRpcFence` blocks non-auth RPCs, and `orca-profile-action-handlers.ts:142,159` blocks local profile creation/switching. **Option 1** MUST bypass `managed-policy` / `ManagedSignInGate` so a pre-existing enterprise policy file never locks out a user with a disabled sign-in button.
2. **Auto-Updater Coupling to Cloud Team Policy**: `src/main/updater/lifecycle/main-window-updater.ts:11-15,96-129` hooks `getActiveTeamCapabilities()?.teamPolicy`, `getActiveTeamProfileScope()`, `onTeamCapabilitiesInvalidated`, and `applyEmergencyUpdateFloor` into `electron-updater` (alongside `ZTC_RELEASE_BASE_URL` in `updater-setup.ts:230`). Decouple these hooks into a no-op policy provider before removing `orca-profiles/cloud-auth`.
3. **Mobile Pairing QR Format & Default `'automatic'` Relay Mode**: QR codes encode `orca://pair?code=<base64url(JSON)>` (`PairingOfferSchema` v2 in `src/shared/remote-runtime/pairing/pairing.ts:8-20`), and `runtime-rpc-mobile-pairing.ts:133` defaults `connectionMode` to `'automatic'` (Relay). When signed out in `'automatic'` mode, `MobileHeroPairingStep.tsx:43-47` blocks pairing with _"Sign in to create a Relay pairing code"_. **Option 1** MUST switch the default `connectionMode` to `'local-only'` and hide Relay options.
4. **Hardcoded First-Party Domain Allowlists (Desktop + `mobile/`)**: Under **Option 2**, desktop env vars alone do not suffice — you must update `artifact-cloud-config.ts:21-28` (`onorca.dev`/`orca.dev`), `src/shared/skills/sharing/skill-share-link.ts:2` (`PRODUCTION_HOSTS`), and `src/shared/orca-account-server-sign-in.ts:65` (`ORCA_CLOUD_SIGN_IN_PAGE_PREFIXES = ['https://login.onorca.dev/']`, enforced by `mobile/src/bots/sharing/use-host-orca-sign-in.ts:107`), as well as `packaged && managed` checks in `profile-cloud-auth-config.ts:46`.

### Recommended Staged Path for `v0.1.0`

1. **Default `v0.1.0` to Option 1 (Pure Accountless Local)**: inject a clean no-op `OrcaAccountService` (preserving local multi-profile switching), stop startup `orca.dev/plugins/{kill-list,stats}.json` polls by default, bypass `ManagedSignInGate`, decouple updater team-policy hooks, and default mobile pairing to `'local-only'` (LAN / Tailscale QR).
2. **Zero-server replacements already available**:
   - Company / governance / rule / memory sharing -> **`.pelago.json` redacted snapshot** (shipped in `v0.0.9`) + Git / local file import.
   - Remote mobile control -> **Direct LAN / Tailscale IP QR pairing** (reuses existing `device-registry.ts` revocable per-device tokens).
   - Artifacts -> Local HTML/Markdown preview & clipboard / GitHub Gist export.
3. **Keep the `OrcaAccountService` + `orca-server-sign-in-slot` + `cloud-service-url` interfaces intact** so **Option 2** (an optional self-hosted Cloudflare Workers / Docker relay + auth package) can plug in cleanly in `v0.2.0+` without ever forcing an account on local users.

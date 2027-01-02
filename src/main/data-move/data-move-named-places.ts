// Every place the product names directly below its two folders, with what the move does to it. A place
// that is missing here fails `data-move-store-census.test.ts`: whoever adds a store decides about it.

const words = (text: string): readonly string[] => text.trim().split(/\s+/)

/** Files whose paths are turned into the new ones. */
export const MUST_FILES = words(`
  agent-browser-config.json agent-session-recovery.json antigravity-workspace-trust-created.json
  bot-access-requests-seen.json bot-look-around.json bot-memory-salvage.json bot-share-picks.json
  browser-identity-mode.json browser-route-partition-bindings.json browser-session-meta.json
  browser-sidecar-profile.json claude-theme-sync.json client-route-cookie-import-sources.json
  codex-hook-trust.json codex-pane-accounts.json codex-project-trust-created.json
  codex-rollout-history-bases.json connector-host-key.json connector-turn-outbox.json
  crash-reports.json desktop-chat-creation-history.json gpu-fallback.json
  host-account-launch-env.json http1-compatibility.json macos-press-and-hold-default.json
  macos-tcc-prompt-tally.json main-thread-hang.json mobile-notification-dismissals.json
  mobile-push-unregister-outbox.json mobile-relay-revoke-outbox.json mobile-ws-fallback-port.json
  orca-claude-usage.json orca-codex-usage.json orca-data.json orca-environment-sidecar.json
  orca-environments.json orca-ephemeral-vm-runtime-features.json
  orca-ephemeral-vm-runtimes-write-ahead.json orca-ephemeral-vm-runtimes.json orca-muse-usage.json
  orca-opencode-usage.json orca-profile-index.json orca-relay-region-preference.json
  orca-runtime-restarting.json orca-runtime.json orca-stats.json orca-usage-worktree-history.json
  orca-wsl-host-deployments.json orca-wsl-host-wake.json orca-wsl-hosts-kept-for-peers.json
  orcad-held-fence-tokens.json orcad-idle-stop.json
  pelago-browser-mv3-bridge.json pelago-company-tools.json
  pelago-direct-session-write-taint.json pelago-model-tools-unsupported.json
  pelago-pipeline-cron-state.json pelago-restart-check-dismissed.json
  pelago-update-recovery-snapshot.json pelago-web-search-health.json relayed-phone-servers.json
  remote-runtime-e2ee-v2-hosts.json rollout-flags.json runtime-network-source-policy.json
  serve-supervisor-appimage-attempt.json serve-supervisor-brake.json serve-supervisor-journal.json
  serve-update-handoff.json webhook-host-newer-agents.json webhook-host.json
  windows-install-dir-acl-poison.json windows-install-dir-acl-repair.json wsl-cli-registrations.json
  wsl-host-automation-wakes.json wsl-mapped-drive-answers.json wsl-move-orchestrator.json
  wsl-usage-telemetry.json ztc-local-webhook.json keybindings.json
  pelago-a2a-config.json pelago-a2a-ratelimit-state.json pelago-im-bridge.json
  pelago-im-bridge-extended.json pelago-im-bridge-approvals-state.json
  pelago-im-bridge-telegram-state.json pelago-email-draft-inbox.json pelago-model-providers.json
  pelago-web-search-config.json
`)

/** Sealed for this computer and user, not for a folder: copied as they are. */
export const SEALED_FILES = words(`
  azure-devops-credential.enc gitea-credential.enc mcp-server-set-key.sealed
  pelago-im-bridge-ext-keys.enc zcode-plan-api-key.enc ztc-local-webhook-token.enc
  pelago-a2a-keys.enc pelago-im-bridge-keys.enc pelago-credential-vault.enc
  pelago-model-fabric-keys.enc pelago-web-search-keys.enc
`)

/** Identities and small marks without a path. */
export const COPIED_FILES = words(`
  event-loop-delay.ndjson host-installation.json orca-devices.json orca-e2ee-keypair.json
  orca-host-instance.json paired-desktop-instance-id layout-owner-mode cookie-import-diag.log
  wsl-holder-release
`)

/** Folders with history, programs or content of the owner: copied as they are. */
export const COPIED_FOLDERS = words(`
  NativeMessagingHosts Partitions agent-hooks agent-runtimes agent-session-attachments
  agent-session-runtimes agent-skill-share-operations app-icon backend-service bot-cli-sessions
  bot-linked-skills bot-memory-history bot-share-candidates bot-share-downloads bot-slack-icons
  bot-tool-sign-in browser-extensions browser-session-cookies browser-sidecar-profile chat-scratch
  claude-agent-teams-bin cli clipboard-publishers codex-model-catalogs
  codex-state-db-backfill-locks compaction-archives daemon-host folder-snapshots google
  google-setup-keys linux-orca-cli-shim native-chat-visuals orca-identity-backups
  orca-terminal-attribution orcad-artifacts pelago-direct pelago-direct-overflow
  pelago-libreoffice pelago-pipeline-snapshots pelago-word-page-count plugins plugins-data
  serve-supervisor shell-wrappers sidekicks skill-share-preparations staged-saves
  terminal-history terminal-render-desync-evidence wsl-distro-holders wsl-managed-cli
  wsl-move-slept-scrollback
`)

/** Folders in which some files are rewritten; the file table says which. */
export const MIXED_FOLDERS = words(`
  antigravity-agy-chat antigravity-chat bot-tool-credentials bots claude-agent-view
  claude-hook-plugin claude-profiles codex-account-history codex-accounts codex-real-home-hooks
  codex-runtime-home codex-session-backfill host-settings mcp-servers profile-move-intents profiles
  skill-installs
`)

export const LEFT_OUT_PLACES = words(`
  ai-vault daemon hang-captures logs orcad.lock pelago-home.json windows-acl-grant.json
`)

/** Below one of the folders above, in a helper that gets the folder as an argument. */
export const INNER_PLACES = words(`
  delete-journals extraction-journals journals locks placement-journals receipts removal-journals
`)

/** Named with the same words, but on a server, in a test profile or in a folder of another program. */
export const PLACES_ELSEWHERE = words('.orca-remote home sessions')

/** Names the census can only see as a call; each was looked up by hand. */
export const COMPUTED_PLACES: Readonly<Record<string, string>> = {
  agentStateRulesCacheFileName: 'agent-state-rules*.json, a downloaded rule list: must',
  releaseAssetPolicyCacheFileName: 'a downloaded rule list: must',
  DEV_LAUNCHER_DIR: 'cli/bin of a developer build: copied',
  RESET_PENDING_PREFIX: 'connector-...-<account>, an empty mark: copied',
  '.journal-domain-import-': 'made and removed while a chat database is converted: copied',
  'renderer-hang.json': 'record of a window that hung: must',
  legacyHooksDir: 'folder of hooks of old versions: copied',
  KEYPAIR_FILENAME: 'orca-e2ee-keypair.json: copied',
  PROFILE_STATE_DATABASE_FILE_NAME: 'profile-state.db',
  PELAGO_HOME_MARK_FILE: 'pelago-home.json, written by the move itself'
}

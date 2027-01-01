import type { Bot } from '../../../../shared/bot-types'
import type { ModelFabricSelectionRef } from '../../../../shared/model-fabric/model-fabric-identifiers'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoRoutableTier } from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoVerifiedArtifact } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { PelagoWebAccessPolicy } from '../../../../shared/ztc-bots/pelago-web-access-policy'
import type { EmployeeActionDesk } from '../../../employee-actions/employee-action'
import type { PelagoDirectCollabServices } from '../../../pelago-direct/pelago-direct-collab-types'
import type { ReadOnlySessionMode } from '../../../bots/bot-look-around-policy'
import type { ExternalWriteScope } from '../../../bots/owner-named-places/owner-named-write-policy'
import type { RegisteredReadableWorkspace } from '../../../bots/pelago-registered-workspaces'
import type { SessionMcpTools } from '../../../mcp-servers/session-mcp-tools'
import type { SessionModelFabricLaunchEnv } from '../../../model-fabric/model-fabric-harness-env'
import type { StructuredAgentSessionHostDeps } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host-types'
import type { AgentSessionAccountKind } from '../../../../shared/agent-session/failures/agent-session-availability'
import type { StructuredAgentSessionTransportOverrides } from './structured-agent-session-transport-overrides'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { StructuredAttentionMobileDelivery } from '../lifecycle/structured-agent-session-mobile-attention'
import type {
  StructuredAgentCommand,
  StructuredAgentCommandSettings
} from '../../../native-chat/agent-launch/structured-agent-command-resolution'
import type { NativeChatShellEnvironmentPolicy } from '../../../../shared/native-chat/settings/native-chat-shell-environment'
import type { ClaudeStructuredAuthPolicy } from '../../../claude-accounts/runtime-auth/claude-structured-auth-policy'
import type { RuntimeAgentAccountHomeResolver } from '../model-catalog/structured-agent-model-catalog-wiring'
import type { ClaudeCliFlagSupport } from '../../../claude/cli-capabilities/claude-cli-flag-support'
import type { StructuredAgentSessionLogger } from '../../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import type { AgentSessionStatusSummary } from '../../../../shared/agent-session/agent-session-wire'
import type { AgentSessionTurnCompletionEvent } from '../../../../shared/agent-session/view/agent-session-turn-completion-wire'
import type { LinkedSkills } from '../../../native-chat/native-chat-skill-roots'
import type { ClaudeStructuredSessionAdapterDeps } from '../../../claude/structured/claude-structured-session-state'

export type StructuredAgentSessionRuntimeDeps = StructuredAgentSessionTransportOverrides & {
  /** Host state root. The record store and the journal database both hang off it. */
  stateDirectory: string
  owedItemAttachmentUploads?: (
    stateDirectory: string,
    root: string
  ) => Promise<ReadonlySet<string> | null>
  legacySessionTabIds?: readonly string[]
  /** Execution host this runtime *is*. A record pinned elsewhere is not ours to
   *  probe and not ours to spawn for. */
  hostId: string
  /** Key id this host's claims are minted under. */
  claimKeyId: string
  resolveWorkspacePath: (workspaceId: string) => Promise<string>
  resolveCodexCommand?: (options?: {
    pathEnv?: string | null
    homePath?: string
    signal?: AbortSignal
  }) => Promise<StructuredAgentCommand> | StructuredAgentCommand
  resolveClaudeCommand?: (options?: {
    pathEnv?: string | null
    homePath?: string
    signal?: AbortSignal
  }) => Promise<StructuredAgentCommand> | StructuredAgentCommand
  /** Which version-gated flags a Claude CLI takes; absent never passes one. */
  claudeCliFlags?: ClaudeCliFlagSupport
  /** Gives each chat a scratch folder and the visuals skill that teaches it, and sweeps folders
   *  whose chat is gone. Wired by the real hosts only, so a test runtime never loads the bundled
   *  skill. */
  nativeChatVisuals?: {
    /** Read this host's preference when a chat starts a provider process. */
    isEnabled: () => boolean
  }
  /** Whether Pi chats refresh Orca's managed extensions in their agent dir. */
  piManagedExtensionsEnabled?: () => boolean
  /** This host's preference for agents' suggested next prompts, read when a chat starts one. */
  nativeChatPromptSuggestions?: () => boolean
  /** This host's opt-in to Codex chats sharing capped app-servers, read when a chat starts one. */
  sharedCodexServers?: () => boolean
  bindClaudeRateLimits?: ClaudeStructuredSessionAdapterDeps['bindAccountRateLimits']
  /** Required, and asserted at install time — saved Arguments must never be silently omitted. */
  resolveLaunchArgs: (provider: AgentSessionRecord['provider']) => Promise<string[]> | string[]
  /** Required, and asserted at install time — an absent policy must not degrade to a guess. */
  resolveClaudeAuthPolicy: () => Promise<ClaudeStructuredAuthPolicy> | ClaudeStructuredAuthPolicy
  assertQueuedMessageAllowed?: StructuredAgentSessionHostDeps['assertQueuedMessageAllowed']
  cutWorkState?: StructuredAgentSessionHostDeps['cutWorkState']
  usageLimitAutoContinue?: StructuredAgentSessionHostDeps['usageLimitAutoContinue']
  idleSweep?: StructuredAgentSessionHostDeps['idleSweep']
  /** What a chat saved before its agent had modes ran with; fills that chat's mode once. */
  resolveAgentFullAccess?: (agent: string) => boolean
  /** The user's per-agent environment overlay from settings, laid over every agent's base env. */
  resolveAgentLaunchEnv?: (agent: string) => Record<string, string>
  /** The settings a per-agent Command override is read from, for the same agents. */
  resolveAgentCommandSettings?: () => StructuredAgentCommandSettings
  /** See `StructuredAgentLaunchSources.resolveInstructions`. */
  resolveSessionInstructions?: (
    record: AgentSessionRecord,
    launchDirectory: string,
    linkedSkills: string | null,
    eachStart: boolean
  ) => Promise<string | null>
  /** See `StructuredAgentLaunchSources.readOnlySession`. */
  readOnlySession?: (sessionId: string) => ReadOnlySessionMode | null
  /** See `StructuredAgentLaunchSources.isBotSession`. */
  isBotSession?: (record: AgentSessionRecord) => boolean
  /** See `StructuredAgentLaunchSources.prepareLaunch`. */
  prepareSessionLaunch?: (record: AgentSessionRecord, launchDirectory: string) => Promise<void>
  /** Optional per-session Model Fabric loopback env overlay (desktop & remote `orcad`). */
  resolveSessionModelFabricEnv?: (
    record: AgentSessionRecord,
    spawnToken?: string
  ) => Promise<SessionModelFabricLaunchEnv | null>
  /** Pure eligibility check used before child sealing (Codex/Antigravity CLI auth flags). */
  isSessionModelFabricEnabled?: (record: AgentSessionRecord) => boolean
  /** Resolves the owning Bot for a session (used by in-process Pelago Direct for budget & modelFabric). */
  resolveSessionBot?: (record: AgentSessionRecord) => Bot | null
  /** Resolves the effective web-access policy for a bot-home session (enforced across engines at launch). */
  resolveSessionWebAccessPolicy?: (record: AgentSessionRecord) => Promise<PelagoWebAccessPolicy | null>
  /** Resolves the merged Company -> Department -> Bot spend budget for a bot. */
  resolveEffectiveBotBudget?: (bot: Bot) => Promise<NonNullable<Bot['modelPolicy']>['budget']>
  /** Resolves the merged Company -> Department -> Bot allowed model tiers (enforced by `extract_grounded`). */
  resolveEffectiveBotAllowedTiers?: (bot: Bot, actsForOwner?: boolean) => Promise<readonly PelagoRoutableTier[]>
  /** Lists live bots on this host (used by Pelago Direct for department-level spend aggregation). */
  listBots?: () => readonly Bot[]
  /** Lists persisted departments on this host (used by Pelago Direct for department budget evaluation). */
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  /** Lists owner-registered non-bot local workspaces readable by bot sessions (read-only). */
  listRegisteredWorkspaces?: () => Promise<readonly RegisteredReadableWorkspace[]>
  /** Resolves owner-named and chat-approved read-only folders/files for `sessionId` (never mutates prompt prefix). */
  resolveSessionExtraReadPlaces?: (
    sessionId: string
  ) => Promise<{ dirs: string[]; files: string[]; writeScope?: ExternalWriteScope }>
  /** Reads the user's global default Model Fabric provider model or route group from settings. */
  readGlobalDefaultModelFabric?: () => ModelFabricSelectionRef | null
  /** Reads the host UI language locale (used by Pelago Direct per-turn org prompt refresh). */
  readUiLanguage?: () => string | undefined
  /** Reads whether Cloud Compatibility prompt rules/tools are opted in on this host. */
  readCloudCompat?: () => boolean
  /** Returns false when a bot session acts for an external teammate or untrusted connector origin. */
  readSessionActsForOwner?: (sessionId: string) => boolean
  /** Persists a source-grounded VerifiedArtifact produced by Pelago Direct tools. */
  saveVerifiedArtifact?: (artifact: PelagoVerifiedArtifact) => Promise<PelagoVerifiedArtifact>
  /** Loads an authorized VerifiedArtifact (including snapshotText) for follow-up claim grounding. */
  loadVerifiedArtifact?: (
    artifactId: string,
    caller: {
      botId?: string | null
      sessionId: string
      actsForOwner?: boolean
      isStructuredWorkerSession?: boolean
    }
  ) => Promise<PelagoVerifiedArtifact | null>
  /** In-process server-governed collaboration tools for Pelago Direct bot-home sessions. */
  pelagoDirectCollab?: PelagoDirectCollabServices
  /** Answers what an employee on another engine asks before it acts, by Pelago Direct's own rules. */
  employeeActions?: EmployeeActionDesk
  /** See `StructuredAgentLaunchSources.resolveToolServers`. */
  resolveSessionToolServers?: (
    record: AgentSessionRecord,
    launchDirectory: string,
    relays: boolean,
    spawnToken?: string
  ) => Promise<SessionMcpTools>
  /** See `StructuredAgentLaunchSources.resolveLinkedSkills`. */
  resolveSessionLinkedSkills?: (record: AgentSessionRecord) => Promise<LinkedSkills>
  /** The chat's bot folder brought up to date, as a launch would load it, with no launch
   *  bookkeeping; rejects when it can't be. A resting chat's `/` probe loads the same root. */
  prepareSessionLinkedSkills?: (record: AgentSessionRecord) => Promise<LinkedSkills>
  /** See `StructuredAgentLaunchSources.reportLinkedSkills`. */
  reportSessionLinkedSkills?: (sessionId: string, linkedSkills: string | null) => void
  /** See `StructuredAgentSessionHostDeps.quietTurnEnd`. */
  quietTurnEnd?: StructuredAgentSessionHostDeps['quietTurnEnd']
  /** See `StructuredAgentSessionHostDeps.isBotHome`. */
  isBotHome?: StructuredAgentSessionHostDeps['isBotHome']
  resolveEnvironment?: () => Promise<NodeJS.ProcessEnv>
  /** Which login-shell variables Codex and Claude children inherit; absent inherits all. */
  resolveShellEnvironmentPolicy?: () => NativeChatShellEnvironmentPolicy
  /** Where every failure the runtime and its host carry on past is reported. Required, so no path
   *  can drop one: the desktop and headless hosts both pass the trace-file logger. */
  logger: StructuredAgentSessionLogger
  /** Every structured-session status projection, for host-side reactions such as the first-work
   *  workspace rename that CLI agents get from their hooks. */
  onSessionStatusChanged?: StructuredAgentSessionHostDeps['onSessionStatusChanged']
  readWorkerDockPresence?: StructuredAgentSessionHostDeps['readWorkerDockPresence']
  sessionMembershipCurrent?: StructuredAgentSessionHostDeps['sessionMembershipCurrent']
  conversationNaming?: StructuredAgentSessionHostDeps['conversationNaming']
  /** See `StructuredAgentSessionHostDeps.turnContext`. */
  turnContext?: StructuredAgentSessionHostDeps['turnContext']
  /** See `StructuredAgentSessionHostDeps.hasOpenDispatch`. */
  hasOpenDispatch?: StructuredAgentSessionHostDeps['hasOpenDispatch']
  /** See `StructuredAgentSessionHostDeps.queuedAgentMessageOwed`. */
  queuedAgentMessageOwed?: StructuredAgentSessionHostDeps['queuedAgentMessageOwed']
  resolveCodexAccountKind?: (home: string) => AgentSessionAccountKind | undefined
  /** Launch prep's sync for a probed home; see `CodexModelCatalogProbeDeps.prepareHome`. */
  prepareCodexCatalogProbeHome?: (homePath: string) => void | Promise<void>
  /** See `StructuredAgentSessionHostDeps.onMessageAdmitted`. */
  onMessageAdmitted?: StructuredAgentSessionHostDeps['onMessageAdmitted']
  /** See `StructuredAgentSessionHostDeps.onSessionTabHidden`. */
  onSessionTabHidden?: StructuredAgentSessionHostDeps['onSessionTabHidden']
  assertNoTerminalWriter?: StructuredAgentSessionHostDeps['assertNoTerminalWriter']
  /** Host-owned phone delivery and reconciliation from the current journal projection. */
  attentionDelivery?: StructuredAttentionMobileDelivery
  /** Every live turn completion and pending prompt, with the host's status at that edge. */
  createTurnAttention?: () => {
    onTurnAttention: (
      event: AgentSessionTurnCompletionEvent,
      readStatus: (sessionId: string) => AgentSessionStatusSummary | undefined
    ) => void
    start: () => void
    stop: () => void
  }
  /** The account home a structured launch would pin right now, for catalog
   *  reads with no session record. Absent disables the catalog surface. */
  resolveAgentAccountHome?: RuntimeAgentAccountHomeResolver
  canSwitchAntigravityAccount?: StructuredAgentSessionHostDeps['canSwitchAntigravityAccount']
  /** See `StructuredAgentSessionHostDeps.launchAccountHome`. */
  launchAccountHome?: StructuredAgentSessionHostDeps['launchAccountHome']
  /** See `StructuredAgentSessionHostDeps.launchTools`. */
  launchTools?: StructuredAgentSessionHostDeps['launchTools']
  /** That account home, prepared for a start of `record` in `launchDirectory`. */
  prepareLaunchAccountHome?: (
    record: AgentSessionRecord,
    launchDirectory: string
  ) => Promise<AgentSessionAccountHome | null>
} & Pick<
    StructuredAgentSessionHostDeps,
    'onRequestFailure' | 'onIdleProviderDeath' | 'onUserClosedProvider' | 'statusSink'
  >

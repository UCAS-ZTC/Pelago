// Shared dependency types for Pelago Direct session & runtime adapter.
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type { NativeChatBlock } from '../../shared/native-chat/native-chat-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import type {
  PelagoModelBudget,
  PelagoRoutableTier
} from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { ExternalWriteScope } from '../bots/owner-named-places/owner-named-write-policy'
import type { RegisteredReadableWorkspace } from '../bots/pelago-registered-workspaces'
import type { AgentSessionJournalReads } from '../native-chat/agent-session-journal/journal-reads'
import type { StructuredAgentSessionEventSink } from '../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import type { StructuredAgentSessionLifecycleEvent } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { StructuredAgentLaunchSources } from '../runtime/agent-session/launch/structured-agent-launch-composition'
import type {
  AttachmentUploadClaimChecker,
  SessionUploadClaimChecker
} from './pelago-direct-attachment-files'
import type { buildDirectJournalIdentity } from './pelago-direct-journal-input'
import type { PelagoDirectAttachedFilesCache } from './pelago-direct-local-commands'
import type { EconomyCompactionRunner } from './pelago-direct-anchored-compaction'
import type { PelagoDirectBackgroundJobRegistry } from './pelago-direct-background-promotion'
import type { PelagoDirectMcpBridge } from './pelago-direct-mcp-bridge'
import type { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import type { PelagoDirectSteeringQueue } from './pelago-direct-steering'
import type { DirectStandingInstructionsSnapshot } from './pelago-direct-standing-instructions'
import type { PelagoDirectInteractionMode } from './pelago-direct-tool-definitions'
import type { PelagoDirectCollabServices } from './pelago-direct-collab-types'
import type { RtkFinopsRecorderTarget } from './pelago-direct-rtk-output-filter'

export type PelagoDirectSessionDeps = {
  sessionId: string
  fence: number
  spawnToken: string
  generation: string
  launchDirectory: string
  sink: StructuredAgentSessionEventSink
  reads: () => Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems' | 'cursor'>
  readRecord: () => AgentSessionRecord | null
  readBot: () => Bot | null
  readGlobalDefaultModelFabric?: () => ModelFabricSelectionRef | null
  initialBotId?: string | null
  isBotHomeSession?: boolean
  isActiveStructuredWorkerSession?: (sessionId: string) => boolean
  isWorkspaceCliAuthEligible?: () => boolean
  botToolsToken?: string
  readActsForOwner?: () => boolean
  resolveBotBudget?: (bot: Bot) => Promise<PelagoModelBudget | undefined>
  resolveBotAllowedTiers?: (bot: Bot, actsForOwner?: boolean) => Promise<readonly PelagoRoutableTier[]>
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  listBots?: () => readonly Bot[]
  listRegisteredWorkspaces?: () => Promise<readonly RegisteredReadableWorkspace[]>
  saveVerifiedArtifact?: (artifact: PelagoVerifiedArtifact) => Promise<PelagoVerifiedArtifact>
  loadVerifiedArtifact?: (
    artifactId: string,
    caller: {
      botId?: string | null
      sessionId: string
      actsForOwner?: boolean
      isStructuredWorkerSession?: boolean
    }
  ) => Promise<PelagoVerifiedArtifact | null>
  pelagoDirectCollab?: PelagoDirectCollabServices
  readOnlyMode: ReadOnlySessionMode | null
  standingInstructions: string | null
  refreshStandingInstructions?: (
    actsForOwner?: boolean
  ) => Promise<DirectStandingInstructionsSnapshot | string | null>
  readonlyAllowedDirs?: readonly string[]
  writableAllowedDirs?: readonly string[]
  readonlyAllowedWorkspaces?: readonly RegisteredReadableWorkspace[]
  attachmentStoreRoot?: string | null
  isAttachmentUploadClaimed?: SessionUploadClaimChecker
  initialOptions: Readonly<Record<string, string>>
  initialPermissionMode?: AgentChatPermissionChoice
  onLifecycle: (event: StructuredAgentSessionLifecycleEvent) => void
}

export type PelagoDirectAdapterDeps = {
  sources: StructuredAgentLaunchSources
  reads: (
    sessionId: string
  ) => Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems' | 'cursor'>
  readRecord: (sessionId: string) => AgentSessionRecord | null
  readBotForSession?: (sessionId: string, record: AgentSessionRecord | null) => Bot | null
  isBotHome?: (workspaceId: string) => boolean
  isActiveStructuredWorkerSession?: (sessionId: string) => boolean
  isWorkspaceCliAuthEligible?: (sessionId: string) => boolean
  readGlobalDefaultModelFabric?: () => ModelFabricSelectionRef | null
  resolveBotBudget?: (bot: Bot) => Promise<PelagoModelBudget | undefined>
  resolveBotAllowedTiers?: (bot: Bot, actsForOwner?: boolean) => Promise<readonly PelagoRoutableTier[]>
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  listBots?: () => readonly Bot[]
  listRegisteredWorkspaces?: () => Promise<readonly RegisteredReadableWorkspace[]>
  resolveSessionExtraReadPlaces?: (
    sessionId: string
  ) => Promise<{ dirs: string[]; files: string[]; writeScope?: ExternalWriteScope }>
  readUiLanguage?: () => string | undefined
  readCloudCompat?: () => boolean
  attachmentStoreRoot?: string | null
  isAttachmentUploadClaimed?: AttachmentUploadClaimChecker
  readSessionActsForOwner?: (sessionId: string) => boolean
  saveVerifiedArtifact?: (artifact: PelagoVerifiedArtifact) => Promise<PelagoVerifiedArtifact>
  loadVerifiedArtifact?: (
    artifactId: string,
    caller: {
      botId?: string | null
      sessionId: string
      actsForOwner?: boolean
      isStructuredWorkerSession?: boolean
    }
  ) => Promise<PelagoVerifiedArtifact | null>
  pelagoDirectCollab?: PelagoDirectCollabServices
  onLifecycle: (event: StructuredAgentSessionLifecycleEvent) => void
}

export type RunPelagoDirectSessionTurnParams = {
  sessionId: string
  fence: number
  spawnToken: string
  launchDirectory: string
  sink: StructuredAgentSessionEventSink
  reads: () => Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems' | 'cursor'>
  prompts: PelagoDirectPromptRegistry
  alwaysAllowed: Set<string>
  readOnlyMode: ReadOnlySessionMode | null
  standingInstructions: string | null
  refreshStandingInstructions?: (
    actsForOwner?: boolean
  ) => Promise<DirectStandingInstructionsSnapshot | string | null>
  readonlyAllowedDirs?: readonly string[]
  writableAllowedDirs?: readonly string[]
  readonlyAllowedWorkspaces?: readonly RegisteredReadableWorkspace[]
  attachmentStoreRoot?: string | null
  isAttachmentUploadClaimed?: SessionUploadClaimChecker
  sessionAttachedCache?: PelagoDirectAttachedFilesCache
  permissionChoice: AgentChatPermissionChoice
  getPermissionChoice?: () => AgentChatPermissionChoice
  turnId: string
  turnIdentity: ReturnType<typeof buildDirectJournalIdentity>
  turnScope: { kind: 'turn'; turnItemId: string }
  userItemId: string
  startedAt: number
  requestedAt: number
  text: string
  userBlocks?: readonly NativeChatBlock[]
  selection: { providerId: string; modelId: string }
  explicit: boolean
  passedOverSelection?: ModelFabricSelectionRef
  reasoningEffort?: string
  interactionMode: PelagoDirectInteractionMode
  skipIds: ReadonlySet<string>
  bot: Bot | null
  initialBotId?: string | null
  isBotHomeSession?: boolean
  isActiveStructuredWorkerSession?: (sessionId: string) => boolean
  isWorkspaceCliAuthEligible?: () => boolean
  readRecord?: () => AgentSessionRecord | null
  botToolsToken?: string
  readBot?: () => Bot | null
  readActsForOwner?: () => boolean
  worktreeId?: string | null
  resolveBotBudget?: (bot: Bot) => Promise<PelagoModelBudget | undefined>
  resolveBotAllowedTiers?: (bot: Bot, actsForOwner?: boolean) => Promise<readonly PelagoRoutableTier[]>
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  listBots?: () => readonly Bot[]
  listRegisteredWorkspaces?: () => Promise<readonly RegisteredReadableWorkspace[]>
  saveVerifiedArtifact?: (artifact: PelagoVerifiedArtifact) => Promise<PelagoVerifiedArtifact>
  loadVerifiedArtifact?: (
    artifactId: string,
    caller: {
      botId?: string | null
      sessionId: string
      actsForOwner?: boolean
      isStructuredWorkerSession?: boolean
    }
  ) => Promise<PelagoVerifiedArtifact | null>
  pelagoDirectCollab?: PelagoDirectCollabServices
  mcpBridge?: PelagoDirectMcpBridge
  steering?: PelagoDirectSteeringQueue
  backgroundJobs?: PelagoDirectBackgroundJobRegistry
  unlockedCompactTools?: Set<string>
  effectiveWindowCapTokens?: number
  onEffectiveWindowNarrowed?: (capTokens: number) => void
  shouldEmitCompactionNotice?: (
    floorKey: string,
    count: number,
    priorJournalCompactedCount?: number
  ) => boolean
  isEnded: () => boolean
  rtkOutputCompression?: boolean
  rtkFinopsLedger?: RtkFinopsRecorderTarget | null
  compactionStorageRoot?: string
  economyCompactionRunner?: EconomyCompactionRunner | null
  controller: AbortController
  onDone: () => void
}

// Turn-loop parameter and result contracts for Pelago Direct.
import type { AgentSessionContextUsage } from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import type { AgentSessionFailureFact } from '../../shared/agent-session/failures/agent-session-failure'
import type { AgentJournalTurnScope } from '../../shared/agent-session/journal/agent-session-journal-turn-scope'
import type { PelagoApprovalNotice } from '../../shared/agent-session/journal/pelago-approval-notice'
import type { BotAgent } from '../../shared/bot-types'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { RegisteredReadableWorkspace } from '../bots/pelago-registered-workspaces'
import type { VaultProxyCallerScope } from '../bots/pelago-vault/pelago-credential-vault-store'
import type {
  ModelFabricIrMessage,
  ModelFabricIrPart,
  ModelFabricIrTool,
  ModelFabricIrUsage
} from '../model-fabric/model-fabric-ir-types'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import type { EconomyCompactionRunner } from './pelago-direct-anchored-compaction'
import type { PelagoDirectBackgroundJobRegistry } from './pelago-direct-background-promotion'
import type { PelagoDirectCollabServices } from './pelago-direct-collab-types'
import type { PelagoDirectCompactToolController } from './pelago-direct-compact-tools'
import type { DirectContextBudget } from './pelago-direct-context-budget'
import type { DirectModelContextProfile } from './pelago-direct-context-usage'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import type { DirectMissingTools } from './pelago-direct-missing-tools'
import type {
  DirectReadSandboxOptions,
  DirectWriteSandboxOptions
} from './pelago-direct-path-sandbox'
import type { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import type {
  DirectSteerResolver,
  PelagoDirectSteeringQueue
} from './pelago-direct-steering'
import type { PelagoDirectEventSink } from './pelago-direct-stream-iteration'
import type {
  DirectStreamWatchdog,
  DirectStreamWatchdogOptions
} from './pelago-direct-stream-watchdog'
import type {
  PelagoDirectInteractionMode,
  PelagoDirectPermissionMode
} from './pelago-direct-tool-definitions'
import type { RtkFinopsRecorderTarget } from './pelago-direct-rtk-output-filter'

export type PelagoDirectTurnParams = DirectReadSandboxOptions &
  DirectWriteSandboxOptions & {
    sessionId: string
    agent: BotAgent
    botId?: string
    initialBotId?: string | null
    isBotHomeSession?: boolean
    hasBoundPersona?: boolean
    isWorkspaceCliAuthEligible?: boolean
    isStructuredWorkerSession?: boolean
    getIsStructuredWorkerSession?: () => boolean
    actsForOwner?: boolean
    getActsForOwner?: () => boolean
    allowAutonomousA2a?: boolean
    getAllowAutonomousA2a?: () => boolean
    pelagoDirectCollab?: PelagoDirectCollabServices
    collabTools?: readonly ModelFabricIrTool[]
    worktreeId?: string | null
    fence?: number
    spawnToken?: string
    botToolsToken?: string
    getBotToolsToken?: () => string | undefined
    launchDirectory: string
    turnId?: string
    turnScope: AgentJournalTurnScope
    selection: ModelFabricSelectionRef
    explicitSelection?: boolean
    reasoningEffort?: string
    systemPrompts: readonly string[]
    history: readonly ModelFabricIrMessage[]
    userParts: readonly ModelFabricIrPart[]
    permissionMode: PelagoDirectPermissionMode
    getPermissionMode?: () => PelagoDirectPermissionMode
    interactionMode: PelagoDirectInteractionMode
    readOnlyMode: ReadOnlySessionMode | null
    alwaysAllowed: Set<string>
    prompts: PelagoDirectPromptRegistry
    sink: PelagoDirectEventSink
    modelFabricService: Pick<ModelFabricRuntimeService, 'streamIr'> &
      Partial<Pick<ModelFabricRuntimeService, 'completeIrText' | 'store'>>
    signal: AbortSignal
    maxIterations?: number
    maxContextBytes?: number
    maxToolResultBytes?: number
    supportsVision?: boolean
    overflowBaseDir?: string
    compactionStorageRoot?: string
    /** Pre-turn journal anchor (`throughSequence <= replay.maxSequence`, strictly before current turn) for safe auto-L2 checkpoint persistence. */
    replayCheckpointAnchor?: {
      floorKey: string
      epoch: string | null
      throughSequence: number
      priorCompactedMessages?: number
    }
    enableL2EconomyCompaction?: boolean
    economyCompactionRunner?: EconomyCompactionRunner | null
    streamWatchdog?: DirectStreamWatchdog | DirectStreamWatchdogOptions
    contextProfile?: DirectModelContextProfile
    contextBudget?: DirectContextBudget
    compactToolController?: PelagoDirectCompactToolController
    toolsDisabled?: boolean
    replayCompactedNoticeEmitted?: boolean
    onEffectiveWindowNarrowed?: (capTokens: number) => void
    emitNotice?: (
      text: string,
      presentation?: 'turn-notice' | 'compaction',
      approvalNotice?: PelagoApprovalNotice
    ) => void
    vaultSecrets?: readonly string[]
    resolveCallerVaultScope?: () => Promise<VaultProxyCallerScope>
    vaultProxyEnabled?: boolean
    hasControlledBrowser?: boolean
    allowedTiers?: readonly PelagoRoutableTier[]
    webAccessPolicy?: PelagoWebAccessPolicy
    getWebAccessPolicy?: () => Promise<PelagoWebAccessPolicy>
    readonlyAllowedWorkspaces?: readonly RegisteredReadableWorkspace[]
    registeredProjectDirs?: readonly string[]
    listRegisteredWorkspaces?: () => Promise<readonly RegisteredReadableWorkspace[]>
    policyVerified?: boolean
    baseEnv?: Readonly<Record<string, string | undefined>>
    checkBudgetHardLocked?: () => Promise<string | null> | string | null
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
    /** Grows at its end while the turn runs, when a tool server becomes ready later. */
    mcpTools?: readonly PelagoDirectMcpToolMeta[]
    /** Values of those servers that must not show anywhere; grows with them. */
    mcpSecrets?: readonly string[]
    missingTools?: DirectMissingTools
    steering?: PelagoDirectSteeringQueue
    backgroundJobs?: PelagoDirectBackgroundJobRegistry
    resolveSteerMessageParts?: DirectSteerResolver
    isEnded?: () => boolean
    rtkOutputCompression?: boolean
    rtkFinopsLedger?: RtkFinopsRecorderTarget | null
    callMcpTool?: (
      qualifiedName: string,
      args: Record<string, unknown>,
      signal: AbortSignal
    ) => Promise<{ text: string; isError: boolean }>
  }

export type PelagoDirectTurnResult = {
  outcome: 'completed' | 'interrupted' | 'failed'
  iterations: number
  executedModel?: string
  usage: ModelFabricIrUsage
  contextUsage?: AgentSessionContextUsage
  errorMessage?: string
  failure?: AgentSessionFailureFact
}

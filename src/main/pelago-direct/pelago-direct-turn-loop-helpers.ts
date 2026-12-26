// Helper types, context-usage tracker, and tool-batch executor for Pelago Direct's turn loop.
import type { AgentSessionContextUsage } from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import type { AgentSessionFailureFact } from '../../shared/agent-session/failures/agent-session-failure'
import type { AgentJournalTurnScope } from '../../shared/agent-session/journal/agent-session-journal-turn-scope'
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
import type { PelagoDirectBackgroundJobRegistry } from './pelago-direct-background-promotion'
import type { PelagoDirectCollabServices } from './pelago-direct-collab-types'
import type { PelagoDirectCompactToolController } from './pelago-direct-compact-tools'
import type { DirectContextBudget } from './pelago-direct-context-budget'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import {
  buildDirectContextUsage,
  getSessionCalibrationState,
  recordMeasuredUsageCalibration,
  resolveDirectContextWindowTokens,
  setSessionCalibrationState,
  type DirectModelContextProfile
} from './pelago-direct-context-usage'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import type {
  DirectReadSandboxOptions,
  DirectWriteSandboxOptions
} from './pelago-direct-path-sandbox'
import type { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import {
  emitSteerSkippedToolCall,
  type DirectSteerResolver,
  type PelagoDirectSteeringQueue
} from './pelago-direct-steering'
import type {
  DirectStreamIterationResult,
  PelagoDirectEventSink
} from './pelago-direct-stream-iteration'
import type {
  PelagoDirectInteractionMode,
  PelagoDirectPermissionMode
} from './pelago-direct-tool-definitions'
import { dispatchDirectToolCall } from './pelago-direct-tool-dispatch'
import { toolsForDirectMode } from './pelago-direct-tool-policy'
import { healDirectToolCall } from './pelago-direct-tool-schema-repair'
import { resolveDirectModelSupportsVision } from './pelago-direct-vision-gate'

export type PelagoDirectTurnParams = DirectReadSandboxOptions &
  DirectWriteSandboxOptions & {
    sessionId: string
    agent: BotAgent
    botId?: string
    initialBotId?: string | null
    isBotHomeSession?: boolean
    hasBoundPersona?: boolean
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
    contextProfile?: DirectModelContextProfile
    contextBudget?: DirectContextBudget
    compactToolController?: PelagoDirectCompactToolController
    toolsDisabled?: boolean
    replayCompactedNoticeEmitted?: boolean
    onEffectiveWindowNarrowed?: (capTokens: number) => void
    emitNotice?: (text: string, presentation?: 'turn-notice' | 'compaction') => void
    vaultSecrets?: readonly string[]
    resolveCallerVaultScope?: () => Promise<VaultProxyCallerScope>
    vaultProxyEnabled?: boolean
    hasControlledBrowser?: boolean
    allowedTiers?: readonly PelagoRoutableTier[]
    webAccessPolicy?: PelagoWebAccessPolicy
    getWebAccessPolicy?: () => Promise<PelagoWebAccessPolicy>
    readonlyAllowedWorkspaces?: readonly RegisteredReadableWorkspace[]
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
    mcpTools?: readonly PelagoDirectMcpToolMeta[]
    steering?: PelagoDirectSteeringQueue
    backgroundJobs?: PelagoDirectBackgroundJobRegistry
    resolveSteerMessageParts?: DirectSteerResolver
    isEnded?: () => boolean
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

export function collectHistoryCallIds(history: readonly ModelFabricIrMessage[]): Set<string> {
  const seen = new Set<string>()
  for (const msg of history) {
    for (const part of msg.parts) {
      if (part.kind === 'tool_call' && part.id) {
        seen.add(part.id)
      }
    }
  }
  return seen
}

export function createDirectContextUsageRecorder(params: PelagoDirectTurnParams): {
  record: (providerId: string, modelId: string, iterUsage: ModelFabricIrUsage) => Promise<void>
  getLatest: () => AgentSessionContextUsage | undefined
} {
  let latestContextUsage: AgentSessionContextUsage | undefined
  const windowCache = new Map<string, number>()
  return {
    record: async (
      providerId: string,
      modelId: string,
      iterUsage: ModelFabricIrUsage
    ): Promise<void> => {
      const cacheKey = `${providerId}/${modelId}`
      let windowTokens = windowCache.get(cacheKey)
      if (windowTokens === undefined) {
        windowTokens = await resolveDirectContextWindowTokens(
          providerId,
          modelId,
          params.modelFabricService.store
        )
        windowCache.set(cacheKey, windowTokens)
      }
      const next = buildDirectContextUsage(iterUsage, windowTokens)
      if (next) {
        latestContextUsage = next
        params.sink.setContextUsage?.(next)
        const prevCal = getSessionCalibrationState(params.sessionId)
        setSessionCalibrationState(
          params.sessionId,
          recordMeasuredUsageCalibration(prevCal, {
            modelId,
            usage: iterUsage,
            messageCount: params.history.length + 1
          })
        )
      }
    },
    getLatest: () => latestContextUsage
  }
}

export async function executeDirectIterationTools(input: {
  params: PelagoDirectTurnParams
  activeSelection?: ModelFabricSelectionRef
  iterOut: DirectStreamIterationResult
  messages: ModelFabricIrMessage[]
  secrets: readonly string[]
  mcpToolMeta?: ReadonlyMap<string, PelagoDirectMcpToolMeta>
  compactToolController?: PelagoDirectCompactToolController
  maxToolResultBytes?: number
}): Promise<'continue' | 'interrupted'> {
  const {
    params,
    activeSelection,
    iterOut,
    messages,
    secrets,
    mcpToolMeta,
    compactToolController,
    maxToolResultBytes
  } = input
  const activeCtrl = compactToolController ?? params.compactToolController
  const authorizedTools =
    activeCtrl?.getAuthorizedTools() ??
    toolsForDirectMode(
      params.readOnlyMode,
      params.interactionMode,
      params.mcpTools ?? [],
      params.collabTools ?? [],
      (params.webAccessPolicy?.enabled ?? true) && params.actsForOwner !== false,
      params.vaultProxyEnabled ?? false,
      params.hasControlledBrowser ?? false
    )
  const healedCalls = iterOut.toolCalls.map((call) => {
    const healed = healDirectToolCall(call, authorizedTools)
    return healed.changed ? { ...call, name: healed.name, argsJson: healed.argsJson } : call
  })
  const supportsVision = await resolveDirectModelSupportsVision(
    activeSelection ?? params.selection,
    params.modelFabricService.store,
    params.supportsVision
  )
  const assistantParts: ModelFabricIrPart[] = [
    ...iterOut.thinkingParts,
    ...iterOut.textParts,
    ...healedCalls.map((call): ModelFabricIrPart => ({
      kind: 'tool_call',
      id: call.callId,
      name: call.name,
      argsJson: call.argsJson,
      callKind: 'function',
      ...(call.thoughtSignature ? { thoughtSignature: call.thoughtSignature } : {})
    }))
  ]
  messages.push({ role: 'assistant', parts: assistantParts })

  const resultParts: ModelFabricIrPart[] = []
  for (const call of healedCalls) {
    if (params.signal.aborted) {
      return 'interrupted'
    }
    if (params.steering?.hasPending()) {
      const skipped = emitSteerSkippedToolCall({
        agent: params.agent,
        sessionId: params.sessionId,
        turnScope: params.turnScope,
        sink: params.sink,
        call,
        secrets,
        maxToolResultBytes: maxToolResultBytes ?? params.maxToolResultBytes
      })
      if (skipped.kind === 'result') {
        resultParts.push(skipped.part)
      }
      continue
    }
    const liveActsForOwner = params.getActsForOwner ? params.getActsForOwner() : params.actsForOwner
    const liveStructuredWorker = params.getIsStructuredWorkerSession
      ? params.getIsStructuredWorkerSession()
      : params.isStructuredWorkerSession === true
    const dispatched = await dispatchDirectToolCall(call, {
      ...params,
      activeSelection: activeSelection ?? params.selection,
      supportsVision,
      isStructuredWorkerSession: liveStructuredWorker,
      actsForOwner: liveActsForOwner,
      allowAutonomousA2a: params.getAllowAutonomousA2a
        ? params.getAllowAutonomousA2a()
        : params.allowAutonomousA2a,
      emitApprovalWaitNotice: params.emitNotice
        ? (msg) => params.emitNotice?.(msg, 'turn-notice')
        : undefined,
      ...(liveActsForOwner !== true
        ? { writableAllowedDirs: [], readonlyAllowedWorkspaces: [] }
        : {}),
      permissionMode: params.getPermissionMode ? params.getPermissionMode() : params.permissionMode,
      secrets,
      modelFabricService:
        params.modelFabricService.completeIrText && params.modelFabricService.store
          ? {
              streamIr: params.modelFabricService.streamIr,
              completeIrText: params.modelFabricService.completeIrText,
              store: params.modelFabricService.store
            }
          : undefined,
      mcpToolMeta,
      compactToolController: compactToolController ?? params.compactToolController,
      maxToolResultBytes: maxToolResultBytes ?? params.maxToolResultBytes,
      steering: params.steering,
      backgroundJobs: params.backgroundJobs,
      isEnded: params.isEnded,
      emitNotice: params.emitNotice
    })
    if (dispatched.kind === 'interrupted') {
      return 'interrupted'
    }
    resultParts.push(dispatched.part)
  }
  messages.push({ role: 'user', parts: resultParts })
  return 'continue'
}

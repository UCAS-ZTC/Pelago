// Helper types, context-usage tracker, and tool-batch executor for Pelago Direct's turn loop.
import { isNonTextResultToolCall } from '../../shared/agent-session/lifecycle/empty-answer-guard'
import type { AgentSessionContextUsage } from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type {
  ModelFabricIrMessage,
  ModelFabricIrPart,
  ModelFabricIrUsage
} from '../model-fabric/model-fabric-ir-types'
import { mergeExternalWriteScopes } from '../bots/owner-named-places/owner-named-write-policy'
import {
  ENABLE_TOOLS_TOOL_NAME,
  type PelagoDirectCompactToolController
} from './pelago-direct-compact-tools'
import {
  buildDirectContextUsage,
  getSessionCalibrationState,
  recordMeasuredUsageCalibration,
  resolveDirectContextWindowTokens,
  setSessionCalibrationState
} from './pelago-direct-context-usage'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { emitSteerSkippedToolCall } from './pelago-direct-steering'
import type { DirectStreamIterationResult } from './pelago-direct-stream-iteration'
import { dispatchDirectToolCall } from './pelago-direct-tool-dispatch'
import { toolsForDirectMode } from './pelago-direct-tool-policy'
import { healDirectToolCall } from './pelago-direct-tool-schema-repair'
import { capRecentToolResultImages } from './pelago-direct-turn-images'
import { reportEndsTurn } from './pelago-direct-turn-loop-completion'
import type { PelagoDirectTurnParams, PelagoDirectTurnResult } from './pelago-direct-turn-loop-types'
import { resolveDirectModelSupportsVision } from './pelago-direct-vision-gate'

export type { PelagoDirectTurnParams, PelagoDirectTurnResult }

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
  record: (
    providerId: string,
    modelId: string,
    iterUsage: ModelFabricIrUsage,
    meta?: { messageCount: number; estimatedTotalTokens: number }
  ) => Promise<void>
  getLatest: () => AgentSessionContextUsage | undefined
} {
  let latestContextUsage: AgentSessionContextUsage | undefined
  const windowCache = new Map<string, number>()
  return {
    record: async (
      providerId: string,
      modelId: string,
      iterUsage: ModelFabricIrUsage,
      meta?: { messageCount: number; estimatedTotalTokens: number }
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
            messageCount: meta?.messageCount ?? params.history.length + 1,
            ...(meta && meta.estimatedTotalTokens > 0
              ? { estimatedTotalTokens: meta.estimatedTotalTokens }
              : {})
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
  onBatchNonTextResult?: (nonTextResult: boolean) => void
}): Promise<'continue' | 'interrupted' | 'done'> {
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
  const enableToolsDef = activeCtrl
    ?.getActiveTools()
    .find((t) => t.name === ENABLE_TOOLS_TOOL_NAME)
  const repairCatalog = enableToolsDef ? [...authorizedTools, enableToolsDef] : authorizedTools
  const healedCalls = iterOut.toolCalls.map((call) => {
    const healed = healDirectToolCall(call, repairCatalog)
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
  let nonTextResult = false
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
    const liveApprovedRead =
      liveActsForOwner === true &&
      params.readOnlyMode === null &&
      params.pelagoDirectCollab?.executionGovernance?.approvedExternalReadPlaces
        ? await params.pelagoDirectCollab.executionGovernance
            .approvedExternalReadPlaces(params.sessionId)
            .catch(() => ({ dirs: [], files: [] }))
        : null
    const liveApprovedWrite =
      liveActsForOwner === true &&
      params.readOnlyMode === null &&
      params.pelagoDirectCollab?.executionGovernance?.approvedExternalWritePlaces
        ? await params.pelagoDirectCollab.executionGovernance
            .approvedExternalWritePlaces(params.sessionId)
            .catch(() => ({ dirs: [], files: [] }))
        : null
    const liveRegisteredProjectDirs: readonly string[] =
      liveActsForOwner === true && params.readOnlyMode === null && !liveStructuredWorker
        ? params.listRegisteredWorkspaces
          ? await params.listRegisteredWorkspaces().then(
              (ws) => ws.map((w) => w.rootPath),
              () => []
            )
          : (params.registeredProjectDirs ??
              params.readonlyAllowedWorkspaces?.map((w) => w.rootPath) ??
              [])
        : []
    const mergedExternalWriteScope =
      liveApprovedWrite && (liveApprovedWrite.dirs.length > 0 || liveApprovedWrite.files.length > 0)
        ? mergeExternalWriteScopes(params.externalWriteScope, {
            approvedDirs: liveApprovedWrite.dirs,
            approvedFiles: liveApprovedWrite.files
          })
        : params.externalWriteScope
    const mergedReadonlyDirs =
      liveApprovedRead && liveApprovedRead.dirs.length > 0
        ? [...new Set([...(params.readonlyAllowedDirs ?? []), ...liveApprovedRead.dirs])]
        : params.readonlyAllowedDirs
    const mergedReadonlyFiles =
      liveApprovedRead && liveApprovedRead.files.length > 0
        ? [...new Set([...(params.readonlyAllowedFiles ?? []), ...liveApprovedRead.files])]
        : params.readonlyAllowedFiles
    const dispatched = await dispatchDirectToolCall(call, {
      ...params,
      ...(mergedReadonlyDirs ? { readonlyAllowedDirs: mergedReadonlyDirs } : {}),
      ...(mergedReadonlyFiles ? { readonlyAllowedFiles: mergedReadonlyFiles } : {}),
      ...(mergedExternalWriteScope ? { externalWriteScope: mergedExternalWriteScope } : {}),
      registeredProjectDirs: liveRegisteredProjectDirs,
      activeSelection: activeSelection ?? params.selection,
      supportsVision,
      isStructuredWorkerSession: liveStructuredWorker,
      actsForOwner: liveActsForOwner,
      allowAutonomousA2a: params.getAllowAutonomousA2a
        ? params.getAllowAutonomousA2a()
        : params.allowAutonomousA2a,
      emitApprovalWaitNotice: params.emitNotice
        ? (msg, approvalNotice) => params.emitNotice?.(msg, 'turn-notice', approvalNotice)
        : undefined,
      ...(liveActsForOwner !== true
        ? {
            writableAllowedDirs: [],
            externalWriteScope: undefined,
            readonlyAllowedWorkspaces: [],
            readonlyAllowedFiles: [],
            subordinateHomes: [],
            readonlyAllowedDirs: params.readonlyAllowedDirs?.filter(
              (folder) => !params.subordinateHomes?.includes(folder)
            )
          }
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
    if (dispatched.part.kind === 'tool_result' && !dispatched.part.isError) {
      let cmdText: string | undefined
      try {
        const parsedArgs = JSON.parse(call.argsJson) as Record<string, unknown>
        if (typeof parsedArgs?.command === 'string') {
          cmdText = parsedArgs.command
        }
      } catch {
        // Ignore unparseable args; tool already ran.
      }
      if (
        isNonTextResultToolCall(call.name, cmdText) ||
        Boolean(dispatched.part.images?.length && call.name !== 'read_file')
      ) {
        nonTextResult = true
      }
    }
    resultParts.push(dispatched.part)
    if (dispatched.part.kind === 'tool_result' && dispatched.part.images?.length) {
      capRecentToolResultImages([{ role: 'user', parts: resultParts }])
    }
  }
  messages.push({ role: 'user', parts: resultParts })
  capRecentToolResultImages(messages)
  input.onBatchNonTextResult?.(nonTextResult)
  return reportEndsTurn(params, healedCalls.at(-1), resultParts.at(-1)) ? 'done' : 'continue'
}

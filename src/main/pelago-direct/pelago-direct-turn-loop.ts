// Multi-iteration streaming IR agent loop for Pelago Direct (`streamIr` + live text + sandboxed tools).
import type { ModelFabricInProcessStreamResult } from '../model-fabric/model-fabric-inprocess-dispatch'
import type {
  ModelFabricIrMessage,
  ModelFabricIrRequest,
  ModelFabricIrUsage
} from '../model-fabric/model-fabric-ir-types'
import {
  readRememberedTurnRouting,
  rememberSessionExecutedModel
} from '../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import { withDirectBotTokenSecret } from './pelago-direct-bot-token'
import {
  compactLiveTurnMessages,
  DEFAULT_LIVE_TURN_MAX_BYTES
} from './pelago-direct-context-compaction'
import { parseDirectReasoningEffort } from './pelago-direct-context-usage'
import { addDirectIrUsage } from './pelago-direct-journal-input'
import { sanitizePelagoDirectEffortForModel } from './pelago-direct-session-options'
import { resolveDirectLoopPolicySelection } from './pelago-direct-model-policy'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import {
  streamDirectIteration,
  type DirectStreamIterationResult
} from './pelago-direct-stream-iteration'
import { toolsForDirectMode } from './pelago-direct-tool-policy'
import {
  capRecentToolResultImages,
  isLikelyUnsupportedToolImageError,
  stripAllToolResultImages
} from './pelago-direct-turn-images'
import {
  collectHistoryCallIds,
  createDirectContextUsageRecorder,
  executeDirectIterationTools,
  type PelagoDirectTurnParams,
  type PelagoDirectTurnResult
} from './pelago-direct-turn-loop-helpers'

export type { PelagoDirectTurnParams, PelagoDirectTurnResult } from './pelago-direct-turn-loop-helpers'

export const PELAGO_DIRECT_MAX_ITERATIONS = 32

/** Runs one complete Pelago Direct user turn (up to `maxIterations` streaming tool cycles). */
export async function runPelagoDirectTurnLoop(
  params: PelagoDirectTurnParams
): Promise<PelagoDirectTurnResult> {
  const rawMax = params.maxIterations
  const maxIterations =
    rawMax !== undefined && Number.isFinite(rawMax)
      ? Math.max(1, Math.floor(rawMax))
      : PELAGO_DIRECT_MAX_ITERATIONS
  const secrets = withDirectBotTokenSecret(
    params.vaultSecrets,
    params.botToolsToken,
    params.getBotToolsToken?.()
  )
  const mcpTools = params.mcpTools ?? []
  const mcpToolMeta =
    mcpTools.length > 0 ? new Map(mcpTools.map((meta) => [meta.qualifiedName, meta])) : undefined
  const webAccessEnabled =
    (params.webAccessPolicy?.enabled ?? true) && params.actsForOwner !== false
  const vaultProxyEnabled =
    params.vaultProxyEnabled ??
    (params.actsForOwner === true && Boolean(params.resolveCallerVaultScope))
  const tools = toolsForDirectMode(
    params.readOnlyMode,
    params.interactionMode,
    mcpTools,
    params.collabTools ?? [],
    webAccessEnabled,
    vaultProxyEnabled
  )
  const messages: ModelFabricIrMessage[] = [
    ...params.history.map((m) => ({ role: m.role, parts: [...m.parts] })),
    { role: 'user', parts: [...params.userParts] }
  ]
  const seenCallIds = collectHistoryCallIds(params.history)
  const totalUsage: ModelFabricIrUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0
  }
  let executedModel: string | undefined
  const contextUsage = createDirectContextUsageRecorder(params)
  const interrupted = (iterations: number): PelagoDirectTurnResult => {
    const latest = contextUsage.getLatest()
    return {
      outcome: 'interrupted',
      iterations,
      executedModel,
      usage: totalUsage,
      ...(latest ? { contextUsage: latest } : {})
    }
  }
  const failed = (iterations: number, errorMessage: string): PelagoDirectTurnResult => {
    const latest = contextUsage.getLatest()
    return {
      outcome: 'failed',
      iterations,
      executedModel,
      usage: totalUsage,
      ...(latest ? { contextUsage: latest } : {}),
      errorMessage
    }
  }

  const policyCheck = await resolveDirectLoopPolicySelection(params, secrets)
  if (!policyCheck.ok) {
    return failed(0, policyCheck.error)
  }
  const { selection: activeSelection, explicitSelection: activeExplicit } = policyCheck
  const effectiveEffortStr = sanitizePelagoDirectEffortForModel(
    activeSelection.modelId,
    params.reasoningEffort,
    activeSelection.providerId
  )
  const reasoningEffort = parseDirectReasoningEffort(effectiveEffortStr)

  const rememberedRouting = readRememberedTurnRouting(
    params.sessionId,
    params.fence ?? 0,
    params.agent
  )
  for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
    if (params.signal.aborted) {
      return interrupted(iteration - 1)
    }
    let lockReason: string | null = null
    try {
      lockReason = (await params.checkBudgetHardLocked?.()) ?? null
    } catch (error) {
      if (params.signal.aborted) {
        return interrupted(iteration - 1)
      }
      return failed(
        iteration - 1,
        scrubDirectToolText(
          error instanceof Error ? error.message : 'Budget check failed.',
          secrets
        )
      )
    }
    if (params.signal.aborted) {
      return interrupted(iteration - 1)
    }
    if (lockReason) {
      return failed(iteration - 1, lockReason)
    }
    if (iteration > 1) {
      capRecentToolResultImages(messages)
      const compacted = compactLiveTurnMessages(
        messages,
        params.maxContextBytes ?? DEFAULT_LIVE_TURN_MAX_BYTES
      )
      if (compacted.compactedMessages > 0) {
        messages.splice(0, messages.length, ...compacted.messages)
      }
    }
    const buildIr = (): ModelFabricIrRequest => ({
      model: activeSelection.modelId,
      system: [...params.systemPrompts],
      messages: messages.map((m) => ({ role: m.role, parts: [...m.parts] })),
      tools: [...tools],
      ...(reasoningEffort ? { reasoningEffort } : {}),
      stream: true
    })
    const streamMeta = {
      sessionId: params.sessionId,
      agent: params.agent,
      selection: activeSelection,
      ...(params.botId ? { botId: params.botId } : {}),
      ...(activeExplicit !== undefined ? { explicit: activeExplicit } : {}),
      ...(params.fence !== undefined ? { fence: params.fence } : {}),
      ...(rememberedRouting?.tier ? { tier: rememberedRouting.tier } : {}),
      routingSource: rememberedRouting?.source ?? 'pelago-direct',
      ...(rememberedRouting?.taskKind ? { taskKind: rememberedRouting.taskKind } : {}),
      ...(rememberedRouting?.reason ? { routingReason: rememberedRouting.reason } : {}),
      ...(rememberedRouting?.escalatedFromTier
        ? { escalatedFromTier: rememberedRouting.escalatedFromTier }
        : {}),
      signal: params.signal
    }
    let stream: ModelFabricInProcessStreamResult
    try {
      stream = await params.modelFabricService.streamIr(streamMeta, buildIr())
    } catch (error) {
      if (params.signal.aborted) {
        return interrupted(iteration)
      }
      if (isLikelyUnsupportedToolImageError(error) && stripAllToolResultImages(messages)) {
        try {
          stream = await params.modelFabricService.streamIr(streamMeta, buildIr())
        } catch (retryError) {
          if (params.signal.aborted) {
            return interrupted(iteration)
          }
          return failed(
            iteration,
            scrubDirectToolText(
              retryError instanceof Error ? retryError.message : 'Model Routing Center stream failed.',
              secrets
            )
          )
        }
      } else {
        return failed(
          iteration,
          scrubDirectToolText(
            error instanceof Error ? error.message : 'Model Routing Center stream failed.',
            secrets
          )
        )
      }
    }

    executedModel = `${stream.providerId}/${stream.modelId}`
    let iterOut: DirectStreamIterationResult
    try {
      iterOut = await streamDirectIteration({
        agent: params.agent,
        sessionId: params.sessionId,
        turnScope: params.turnScope,
        sink: params.sink,
        signal: params.signal,
        stream,
        iteration,
        seenCallIds
      })
    } catch (error) {
      const iterUsage = stream.getUsage()
      addDirectIrUsage(totalUsage, iterUsage)
      await contextUsage.record(stream.providerId, stream.modelId, iterUsage)
      if (params.signal.aborted) {
        return interrupted(iteration)
      }
      return failed(
        iteration,
        scrubDirectToolText(
          error instanceof Error ? error.message : 'Upstream stream interrupted.',
          secrets
        )
      )
    }
    const iterUsage = stream.getUsage()
    addDirectIrUsage(totalUsage, iterUsage)
    await contextUsage.record(stream.providerId, stream.modelId, iterUsage)
    if (params.signal.aborted) {
      return interrupted(iteration)
    }
    if (iterOut.streamError) {
      return failed(iteration, scrubDirectToolText(iterOut.streamError, secrets))
    }
    if (iterOut.stopReason === 'incomplete' || iterOut.stopReason === 'content_filter') {
      return failed(
        iteration,
        iterOut.stopReason === 'content_filter'
          ? 'Upstream response stopped by content filter.'
          : 'Upstream stream ended prematurely (incomplete response).'
      )
    }
    if (params.fence !== undefined) {
      rememberSessionExecutedModel(params.sessionId, params.fence, iterOut.modelLabel)
    }
    if (iterOut.toolCalls.length === 0) {
      const latest = contextUsage.getLatest()
      return {
        outcome: 'completed',
        iterations: iteration,
        executedModel,
        usage: totalUsage,
        ...(latest ? { contextUsage: latest } : {})
      }
    }

    const batchOutcome = await executeDirectIterationTools({
      params,
      activeSelection,
      iterOut,
      messages,
      secrets,
      mcpToolMeta
    })
    if (batchOutcome === 'interrupted') {
      return interrupted(iteration)
    }
  }

  return failed(maxIterations, `Reached maximum tool loop iterations (${maxIterations}).`)
}

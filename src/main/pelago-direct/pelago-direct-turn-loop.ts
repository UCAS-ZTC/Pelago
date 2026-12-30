// Multi-iteration streaming IR agent loop for Pelago Direct (`streamIr` + compact tools + long-context compaction).
import type { AgentSessionFailureFact } from '../../shared/agent-session/failures/agent-session-failure'
import type {
  ModelFabricIrMessage,
  ModelFabricIrRequest,
  ModelFabricIrUsage
} from '../model-fabric/model-fabric-ir-types'
import { readMalformedFrameCount } from '../model-fabric/model-fabric-sse-usage'
import { rememberSessionExecutedModel } from '../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import { addDirectIrUsage } from './pelago-direct-journal-input'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import {
  prependDirectReferencePointerCards,
  scheduleDirectTurnThreadBriefUpdate
} from './pelago-direct-reference-tool'
import { MAX_STEERING_EXTRA_ITERATIONS } from './pelago-direct-steering'
import {
  streamDirectIteration,
  type DirectStreamIterationResult
} from './pelago-direct-stream-iteration'
import { createDirectIterationWatchdogBinding } from './pelago-direct-stream-watchdog-runner'
import {
  collectHistoryCallIds,
  createDirectContextUsageRecorder,
  executeDirectIterationTools,
  type PelagoDirectTurnParams,
  type PelagoDirectTurnResult
} from './pelago-direct-turn-loop-helpers'
import {
  applyDirectIterationCompaction,
  computeDirectHeuristicTotalTokens,
  handleDirectSseStreamError,
  injectSafeBoundarySteersAndBackgroundResults,
  publishDirectTurnEstimatedContextTokens,
  resolveZeroToolStepWithSteering
} from './pelago-direct-turn-loop-iteration'
import {
  buildDirectIterationStreamMeta,
  checkDirectTurnBudgetHardLock
} from './pelago-direct-turn-loop-completion'
import { createTurnLimit, PELAGO_DIRECT_MAX_ITERATIONS } from './pelago-direct-turn-limit'
import { prepareDirectTurnLoopState } from './pelago-direct-turn-loop-setup'
import { createDirectStreamResetRetry } from './pelago-direct-stream-reset-retry'
import { streamDirectWithRecovery } from './pelago-direct-turn-recovery'

export type {
  PelagoDirectTurnParams,
  PelagoDirectTurnResult
} from './pelago-direct-turn-loop-helpers'

/** Runs one complete Pelago Direct user turn (up to `maxIterations` streaming tool cycles). */
export async function runPelagoDirectTurnLoop(
  params: PelagoDirectTurnParams
): Promise<PelagoDirectTurnResult> {
  const allowedWorkspaceRoots = [
    params.launchDirectory, ...(params.writableAllowedDirs ?? []),
    ...(params.readonlyAllowedDirs ?? []), ...(params.readonlyAllowedWorkspaces?.map((w) => w.rootPath) ?? [])
  ].filter(Boolean)
  const enrichedUserParts = await prependDirectReferencePointerCards({
    sessionId: params.sessionId,
    messageId: params.turnScope.kind === 'turn' ? params.turnScope.turnItemId : params.sessionId,
    userParts: params.userParts,
    ctx: { sessionId: params.sessionId, launchDirectory: params.launchDirectory, allowedWorkspaceRoots, workspaceId: params.worktreeId ?? null, callerBotId: params.botId ?? null, actsForOwner: params.actsForOwner === true, vaultSecrets: params.vaultSecrets ?? [] }
  }).catch(() => params.userParts)
  const messages: ModelFabricIrMessage[] = [
    ...params.history.map((m) => ({ role: m.role, parts: [...m.parts] })),
    { role: 'user', parts: [...enrichedUserParts] }
  ]
  let pinnedCurrentTurnIndex = params.history.length
  const seenCallIds = collectHistoryCallIds(params.history)
  const totalUsage: ModelFabricIrUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }
  let executedModel: string | undefined
  const contextUsage = createDirectContextUsageRecorder(params)
  const buildOutcome = (
    outcome: PelagoDirectTurnResult['outcome'],
    iterations: number,
    extra?: { errorMessage?: string; failure?: AgentSessionFailureFact }
  ): PelagoDirectTurnResult => {
    const latest = contextUsage.getLatest()
    return {
      outcome,
      iterations,
      executedModel,
      usage: totalUsage,
      ...(latest ? { contextUsage: latest } : {}),
      ...(extra?.errorMessage !== undefined ? { errorMessage: extra.errorMessage } : {}),
      ...(extra?.failure ? { failure: extra.failure } : {})
    }
  }
  const interrupted = (iterations: number): PelagoDirectTurnResult => buildOutcome('interrupted', iterations)
  const failed = (
    iterations: number,
    errorMessage: string,
    failure?: AgentSessionFailureFact
  ): PelagoDirectTurnResult => buildOutcome('failed', iterations, { errorMessage, failure })

  try {
    const prepared = await prepareDirectTurnLoopState(params, PELAGO_DIRECT_MAX_ITERATIONS)
    if (!prepared.ok) {
      return failed(0, prepared.errorMessage)
    }
  const {
    maxIterations,
    secrets,
    mcpToolMeta,
    activeSelection,
    activeExplicit,
    reasoningEffort,
    contextProfile,
    compactToolController,
    rememberedRouting,
    getActiveTools,
    buildSystemForState
  } = prepared.state

  let toolsDisabled = prepared.state.toolsDisabled
  let emittedLiveCompaction = false
  let activeWindowTokens = contextProfile.contextWindowTokens
  let sseOverflowRetries = 0
  let reasoningOnlyRetries = 0
  const resetRetry = createDirectStreamResetRetry(params)
  const turnLimit = createTurnLimit(messages)
  let effectiveMaxIterations = maxIterations
  const steeringMaxCap = maxIterations + MAX_STEERING_EXTRA_ITERATIONS
  for (let iteration = 1; iteration <= effectiveMaxIterations; iteration += 1) {
    if (params.signal.aborted) {
      return interrupted(iteration - 1)
    }
    const boundary = await injectSafeBoundarySteersAndBackgroundResults({ params, messages })
    if (params.signal.aborted) { return interrupted(iteration - 1) }
    if (boundary.injectedSteers > 0 && iteration >= effectiveMaxIterations) {
      effectiveMaxIterations = Math.min(steeringMaxCap, iteration + 1)
    }
    turnLimit.warnNearEnd(iteration, effectiveMaxIterations)
    const budgetCheck = await checkDirectTurnBudgetHardLock(params, secrets)
    if (budgetCheck.status === 'interrupted') { return interrupted(iteration - 1) }
    if (budgetCheck.status === 'failed') { return failed(iteration - 1, budgetCheck.errorMessage) }

    const runningBgHint = params.backgroundJobs?.getRunningSummaryForModelContext()
    const buildIterSystem = (disabled: boolean): string[] => {
      const base = buildSystemForState(disabled)
      return runningBgHint ? [...base, runningBgHint] : base
    }

    const compactStep = await applyDirectIterationCompaction({
      params, activeModelId: activeSelection.modelId, secrets, messages, iteration, activeWindowTokens,
      iterSystem: buildIterSystem(toolsDisabled), iterTools: getActiveTools(toolsDisabled),
      pinnedCurrentTurnIndex, emittedLiveCompaction
    })
    const { iterBudget } = compactStep
    pinnedCurrentTurnIndex = compactStep.pinnedCurrentTurnIndex
    emittedLiveCompaction = compactStep.emittedLiveCompaction

    const buildIr = (disabled: boolean): ModelFabricIrRequest => ({
      model: activeSelection.modelId,
      system: buildIterSystem(disabled),
      messages: messages.map((m) => ({ role: m.role, parts: [...m.parts] })),
      tools: [...getActiveTools(disabled)],
      ...(reasoningEffort ? { reasoningEffort } : {}),
      stream: true
    })
    const wdBinding = createDirectIterationWatchdogBinding({
      sessionId: params.sessionId, signal: params.signal, prompts: params.prompts, watchdogInput: params.streamWatchdog
    })
    let iterOut: DirectStreamIterationResult
    let malformedFrameCount = 0
    try {
      const streamMeta = buildDirectIterationStreamMeta({
        params, activeSelection, activeExplicit, rememberedRouting,
        signalOverride: wdBinding.signal, externalWatchdog: true
      })
      publishDirectTurnEstimatedContextTokens(params, iterBudget, messages, activeSelection.modelId)
      const opened = await streamDirectWithRecovery({
        params, streamMeta, activeSelection, messages, pinnedCurrentTurnIndex, toolsDisabled,
        contextWindowTokens: activeWindowTokens, liveTurnTokenBudget: iterBudget.liveTurnTokenBudget,
        digestMaxBytes: iterBudget.digestMaxBytes, secrets, getActiveTools, buildIr, emitNotice: params.emitNotice,
        retryGatewayError: resetRetry.retryGatewayError
      })
      if (opened.kind === 'interrupted') { return interrupted(iteration) }
      if (opened.kind === 'failed') { return failed(iteration, opened.errorMessage, opened.failure) }
      toolsDisabled = opened.toolsDisabled
      pinnedCurrentTurnIndex = opened.pinnedCurrentTurnIndex
      if (opened.narrowedWindowTokens && opened.narrowedWindowTokens < activeWindowTokens) {
        activeWindowTokens = opened.narrowedWindowTokens
      }
      const dispatchedHeuristicTokens = computeDirectHeuristicTotalTokens(iterBudget, messages)
      const dispatchedMessageCount = messages.length
      const stream = opened.stream
      executedModel = `${stream.providerId}/${stream.modelId}`
      const observedStream = {
        ...stream,
        events: (async function* () {
          for await (const ev of resetRetry.observe(stream.events)) { malformedFrameCount += readMalformedFrameCount(ev); yield ev }
        })()
      }
      try {
        iterOut = await streamDirectIteration({
          agent: params.agent, sessionId: params.sessionId, turnScope: params.turnScope,
          sink: params.sink, signal: params.signal, stream: observedStream,
          iteration, seenCallIds, watchdog: wdBinding.watchdog
        })
      } catch (error) {
        const iterUsage = stream.getUsage()
        addDirectIrUsage(totalUsage, iterUsage)
        await contextUsage.record(stream.providerId, stream.modelId, iterUsage, {
          messageCount: dispatchedMessageCount, estimatedTotalTokens: dispatchedHeuristicTokens
        })
        if (params.signal.aborted) { return interrupted(iteration) }
        if (await resetRetry.retryAfter(error, iteration < effectiveMaxIterations, messages)) { continue }
        return failed(iteration, scrubDirectToolText(error instanceof Error ? error.message : 'Upstream stream interrupted.', secrets))
      }
      const iterUsage = stream.getUsage()
      addDirectIrUsage(totalUsage, iterUsage)
      await contextUsage.record(stream.providerId, stream.modelId, iterUsage, {
        messageCount: dispatchedMessageCount, estimatedTotalTokens: dispatchedHeuristicTokens
      })
    } finally {
      wdBinding.dispose()
    }
    if (params.signal.aborted) {
      return interrupted(iteration)
    }
    if (iterOut.streamError) {
      if (await resetRetry.retryAfter(`${iterOut.streamErrorCode ?? ''} ${iterOut.streamError}`, iteration < effectiveMaxIterations, messages)) { continue }
      const errOutcome = await handleDirectSseStreamError({
        params,
        iterOut,
        activeSelection,
        messages,
        toolsDisabled,
        activeToolsCount: getActiveTools(false).length,
        iteration,
        maxIterations,
        pinnedCurrentTurnIndex,
        activeWindowTokens,
        sseOverflowRetries,
        iterBudget,
        secrets
      })
      if (errOutcome.action === 'retry') {
        toolsDisabled = errOutcome.toolsDisabled
        pinnedCurrentTurnIndex = errOutcome.pinnedCurrentTurnIndex
        activeWindowTokens = errOutcome.activeWindowTokens
        sseOverflowRetries = errOutcome.sseOverflowRetries
        continue
      }
      return failed(iteration, errOutcome.errorMessage, errOutcome.failure)
    }
    if (iterOut.stopReason === 'incomplete' || iterOut.stopReason === 'content_filter') {
      return failed(
        iteration,
        iterOut.stopReason === 'content_filter'
          ? 'Upstream response stopped by content filter.'
          : 'Upstream stream ended prematurely (incomplete response).'
      )
    }
    if (malformedFrameCount > 0) {
      params.emitNotice?.(
        `malformed_sse: Response may be incomplete — upstream stream contained ${malformedFrameCount} malformed data frame(s) that could not be parsed.`
      )
    }
    if (params.fence !== undefined) {
      rememberSessionExecutedModel(params.sessionId, params.fence, iterOut.modelLabel)
    }
    if (iterOut.toolCalls.length === 0) {
      const zeroDecision = await resolveZeroToolStepWithSteering({
        params, iterOut, messages, reasoningOnlyRetries, iteration, maxIterations: effectiveMaxIterations
      })
      if (params.signal.aborted) { return interrupted(iteration) }
      if (zeroDecision.action === 'steer_continue') {
        reasoningOnlyRetries = 0
        effectiveMaxIterations = Math.min(steeringMaxCap, Math.max(effectiveMaxIterations, iteration + 1))
        continue
      }
      if (zeroDecision.action === 'retry') {
        reasoningOnlyRetries = zeroDecision.reasoningOnlyRetries
        continue
      }
      if (zeroDecision.action === 'fail') { return failed(iteration, zeroDecision.errorMessage) }
      if (iterOut.stopReason === 'max_tokens') {
        params.emitNotice?.('Response reached the model output token limit and may be incomplete. Send "continue" if you want me to finish.')
      }
      scheduleDirectTurnThreadBriefUpdate({ threadId: params.sessionId, messages, finalAssistantText: iterOut.text })
      return buildOutcome('completed', iteration)
    }

    const batchOutcome = await executeDirectIterationTools({
      params,
      activeSelection,
      iterOut,
      messages,
      secrets,
      mcpToolMeta,
      compactToolController,
      maxToolResultBytes: params.maxToolResultBytes ?? iterBudget.perToolResultBytes
    })
    if (batchOutcome === 'interrupted') { return interrupted(iteration) }
    const circles = turnLimit.goesInCircles()
    if (circles) { return failed(iteration, circles) }
    if (params.steering?.hasPending() && iteration >= effectiveMaxIterations) {
      effectiveMaxIterations = Math.min(steeringMaxCap, iteration + 1)
    }
  }

    return failed(effectiveMaxIterations, turnLimit.tooManySteps(effectiveMaxIterations))
  } finally {
    params.steering?.seal()
    params.sink.setActivity?.(null)
  }
}

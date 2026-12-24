// Multi-iteration streaming IR agent loop for Pelago Direct (`streamIr` + compact tools + long-context compaction).
import type { AgentSessionFailureFact } from '../../shared/agent-session/failures/agent-session-failure'
import type {
  ModelFabricIrMessage,
  ModelFabricIrRequest,
  ModelFabricIrTool,
  ModelFabricIrUsage
} from '../model-fabric/model-fabric-ir-types'
import {
  readRememberedTurnRouting,
  rememberSessionExecutedModel
} from '../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import { withDirectBotTokenSecret } from './pelago-direct-bot-token'
import { createCompactToolController } from './pelago-direct-compact-tools'
import { computeDirectContextBudget } from './pelago-direct-context-budget'
import {
  compactLiveTurnMessages,
  DEFAULT_COMPACTION_DIGEST_MAX_BYTES
} from './pelago-direct-context-compaction'
import {
  parseDirectReasoningEffort,
  resolveDirectContextProfile
} from './pelago-direct-context-usage'
import {
  claimSessionModeNoticeOnce,
  isContextWindowOverflowError,
  isModelToolsKnownUnsupported,
  isUnsupportedToolsError,
  rememberModelToolsUnsupported
} from './pelago-direct-error-recovery'
import { addDirectIrUsage } from './pelago-direct-journal-input'
import { resolveDirectLoopPolicySelection } from './pelago-direct-model-policy'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { sanitizePelagoDirectEffortForModel } from './pelago-direct-session-options'
import {
  streamDirectIteration,
  type DirectStreamIterationResult
} from './pelago-direct-stream-iteration'
import { toolsForDirectMode } from './pelago-direct-tool-policy'
import { capRecentToolResultImages } from './pelago-direct-turn-images'
import {
  collectHistoryCallIds,
  createDirectContextUsageRecorder,
  executeDirectIterationTools,
  type PelagoDirectTurnParams,
  type PelagoDirectTurnResult
} from './pelago-direct-turn-loop-helpers'
import {
  applyEmergencyOverflowCompaction,
  buildContextFullFailureFact,
  CONTEXT_FULL_GUIDANCE_MESSAGE,
  streamDirectWithRecovery
} from './pelago-direct-turn-recovery'

function formatCompactWindowLabel(tokens: number): string {
  if (tokens >= 1_000_000) {
    if (tokens % 1_000_000 === 0) {
      return `${tokens / 1_000_000}M`
    }
    return tokens % 1_048_576 === 0
      ? `${tokens / 1_048_576}M`
      : `${Math.round((tokens / 1_000_000) * 10) / 10}M`
  }
  if (tokens >= 1_000) {
    if (tokens % 1_000 === 0) {
      return `${tokens / 1_000}K`
    }
    return tokens % 1024 === 0 ? `${tokens / 1024}K` : `${Math.round(tokens / 1_000)}K`
  }
  return String(Math.floor(tokens))
}

export type { PelagoDirectTurnParams, PelagoDirectTurnResult } from './pelago-direct-turn-loop-helpers'

export const PELAGO_DIRECT_MAX_ITERATIONS = 32

const CHAT_ONLY_FALLBACK_SYSTEM_HINT =
  'Native tool calling is disabled for the active model (chat-only mode). Answer directly without emitting tool calls.'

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
  const allAuthorizedTools = toolsForDirectMode(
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
  let pinnedCurrentTurnIndex = params.history.length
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
  const failed = (
    iterations: number,
    errorMessage: string,
    failure?: AgentSessionFailureFact
  ): PelagoDirectTurnResult => {
    const latest = contextUsage.getLatest()
    return {
      outcome: 'failed',
      iterations,
      executedModel,
      usage: totalUsage,
      ...(latest ? { contextUsage: latest } : {}),
      errorMessage,
      ...(failure ? { failure } : {})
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

  const contextProfile =
    params.contextProfile ??
    (await resolveDirectContextProfile(
      activeSelection.providerId,
      activeSelection.modelId,
      params.modelFabricService.store
    ))
  let toolsDisabled =
    params.toolsDisabled === true ||
    contextProfile.supportsTools === false ||
    (contextProfile.supportsTools !== true &&
      isModelToolsKnownUnsupported(activeSelection.providerId, activeSelection.modelId))
  if (
    toolsDisabled &&
    allAuthorizedTools.length > 0 &&
    claimSessionModeNoticeOnce(
      params.sessionId,
      activeSelection.providerId,
      activeSelection.modelId,
      'chat-only'
    )
  ) {
    params.emitNotice?.(
      `Model "${activeSelection.modelId}" is configured or detected as chat-only (no native tool calling). Running without workspace/web tools.`
    )
  }

  const compactToolController =
    params.compactToolController ??
    (!toolsDisabled && contextProfile.compactToolsMode && allAuthorizedTools.length > 0
      ? createCompactToolController(allAuthorizedTools)
      : undefined)
  if (
    compactToolController &&
    compactToolController.getDeferredCategories().length > 0 &&
    claimSessionModeNoticeOnce(
      params.sessionId,
      activeSelection.providerId,
      activeSelection.modelId,
      'compact-tools'
    )
  ) {
    params.emitNotice?.(
      `Compact tool mode enabled for ${activeSelection.modelId} (${formatCompactWindowLabel(contextProfile.contextWindowTokens)} context): loaded ${compactToolController.initialToolCount} core tools with on-demand expansion.`
    )
  }

  const getActiveTools = (disabled: boolean): readonly ModelFabricIrTool[] =>
    disabled
      ? []
      : compactToolController
        ? compactToolController.getActiveTools()
        : allAuthorizedTools

  const buildSystemForState = (disabled: boolean): string[] => {
    if (!disabled || params.systemPrompts.some((s) => s.includes('chat-only mode'))) {
      return [...params.systemPrompts]
    }
    return [...params.systemPrompts, CHAT_ONLY_FALLBACK_SYSTEM_HINT]
  }

  const rememberedRouting = readRememberedTurnRouting(
    params.sessionId,
    params.fence ?? 0,
    params.agent
  )
  let emittedLiveCompaction = false
  let activeWindowTokens = contextProfile.contextWindowTokens
  let sseOverflowRetries = 0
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
    }
    const iterTools = getActiveTools(toolsDisabled)
    const iterSystem = buildSystemForState(toolsDisabled)
    const iterBudget = computeDirectContextBudget({
      contextWindowTokens: activeWindowTokens,
      systemPrompts: iterSystem,
      tools: iterTools
    })
    const liveCompactionOpts =
      params.maxContextBytes !== undefined
        ? {
            maxBytes: params.maxContextBytes,
            digestMaxBytes: DEFAULT_COMPACTION_DIGEST_MAX_BYTES,
            pinnedCurrentTurnIndex
          }
        : {
            maxTokens: iterBudget.liveTurnTokenBudget,
            maxBytes: iterBudget.liveTurnMaxBytes,
            digestMaxBytes: iterBudget.digestMaxBytes,
            pinnedCurrentTurnIndex
          }
    const compacted = compactLiveTurnMessages(messages, liveCompactionOpts)
    if (compacted.compactedMessages > 0 || compacted.trimmedToolResults > 0) {
      messages.splice(0, messages.length, ...compacted.messages)
      pinnedCurrentTurnIndex = compacted.pinnedCurrentTurnIndex
      const skipDuplicateIter1Divider = iteration === 1 && params.replayCompactedNoticeEmitted === true
      if (compacted.compactedMessages > 0 && !emittedLiveCompaction && !skipDuplicateIter1Divider) {
        emittedLiveCompaction = true
        params.emitNotice?.(
          `Compacted ${compacted.compactedMessages} earlier message(s) in-turn to stay within context limits.`,
          'compaction'
        )
      }
    }

    const buildIr = (disabled: boolean): ModelFabricIrRequest => ({
      model: activeSelection.modelId,
      system: buildSystemForState(disabled),
      messages: messages.map((m) => ({ role: m.role, parts: [...m.parts] })),
      tools: [...getActiveTools(disabled)],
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
    const opened = await streamDirectWithRecovery({
      params,
      streamMeta,
      activeSelection,
      messages,
      pinnedCurrentTurnIndex,
      toolsDisabled,
      contextWindowTokens: activeWindowTokens,
      liveTurnTokenBudget: iterBudget.liveTurnTokenBudget,
      digestMaxBytes: iterBudget.digestMaxBytes,
      secrets,
      getActiveTools,
      buildIr,
      emitNotice: params.emitNotice
    })
    if (opened.kind === 'interrupted') {
      return interrupted(iteration)
    }
    if (opened.kind === 'failed') {
      return failed(iteration, opened.errorMessage, opened.failure)
    }
    toolsDisabled = opened.toolsDisabled
    pinnedCurrentTurnIndex = opened.pinnedCurrentTurnIndex
    if (opened.narrowedWindowTokens && opened.narrowedWindowTokens < activeWindowTokens) {
      activeWindowTokens = opened.narrowedWindowTokens
    }
    const stream = opened.stream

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
      const sseErr = {
        message: `${iterOut.streamErrorCode ?? ''} ${iterOut.streamError}`.trim()
      }
      const nothingStreamed =
        !iterOut.text && !iterOut.thinking && iterOut.toolCalls.length === 0
      if (
        !toolsDisabled &&
        getActiveTools(false).length > 0 &&
        nothingStreamed &&
        iteration < maxIterations &&
        isUnsupportedToolsError(sseErr)
      ) {
        toolsDisabled = true
        rememberModelToolsUnsupported(activeSelection.providerId, activeSelection.modelId)
        params.emitNotice?.(
          `Model "${activeSelection.modelId}" does not support native tool calling. Automatically switched to plain-chat mode; select a tool-capable model in Model Routing Center when you need file, web, or collaboration tools.`
        )
        continue
      }
      if (isContextWindowOverflowError(sseErr)) {
        if (nothingStreamed && sseOverflowRetries < 2 && iteration < maxIterations) {
          sseOverflowRetries += 1
          const step = applyEmergencyOverflowCompaction({
            messages,
            pinnedCurrentTurnIndex,
            liveTurnTokenBudget: iterBudget.liveTurnTokenBudget,
            digestMaxBytes: iterBudget.digestMaxBytes,
            retryIndex: sseOverflowRetries,
            emitNotice: params.emitNotice
          })
          pinnedCurrentTurnIndex = step.pinnedCurrentTurnIndex
          if (step.progressed) {
            activeWindowTokens = Math.max(
              2_048,
              Math.floor(activeWindowTokens * (sseOverflowRetries <= 1 ? 0.7 : 0.5))
            )
            params.onEffectiveWindowNarrowed?.(activeWindowTokens)
            continue
          }
        }
        return failed(iteration, CONTEXT_FULL_GUIDANCE_MESSAGE, buildContextFullFailureFact())
      }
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
      if (iterOut.stopReason === 'max_tokens') {
        params.emitNotice?.(
          'Response reached the model output token limit and may be incomplete. Send "continue" if you want me to finish.'
        )
      }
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
      mcpToolMeta,
      compactToolController,
      maxToolResultBytes: params.maxToolResultBytes ?? iterBudget.perToolResultBytes
    })
    if (batchOutcome === 'interrupted') {
      return interrupted(iteration)
    }
  }

  return failed(maxIterations, `Reached maximum tool loop iterations (${maxIterations}).`)
}

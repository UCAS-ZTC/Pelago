// Per-iteration live compaction and SSE stream error recovery helpers for the Pelago Direct turn loop.
import type { AgentSessionFailureFact } from '../../shared/agent-session/failures/agent-session-failure'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type { ModelFabricIrMessage, ModelFabricIrPart, ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import { formatCompletedJobsForModelContext } from './pelago-direct-background-promotion'
import {
  computeDirectContextBudget,
  estimateIrMessageTokens,
  type DirectContextBudget
} from './pelago-direct-context-budget'
import {
  compactLiveTurnMessages,
  DEFAULT_COMPACTION_DIGEST_MAX_BYTES
} from './pelago-direct-context-compaction'
import {
  isContextWindowOverflowError,
  isUnsupportedToolsError,
  rememberModelToolsUnsupported
} from './pelago-direct-error-recovery'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import {
  appendUserPartsToIrMessages,
  foldSteeringMessagesIntoIr
} from './pelago-direct-steering'
import type { DirectStreamIterationResult } from './pelago-direct-stream-iteration'
import { capRecentToolResultImages } from './pelago-direct-turn-images'
import { evaluateZeroBodyCompletion } from './pelago-direct-turn-loop-completion'
import type { PelagoDirectTurnParams } from './pelago-direct-turn-loop-helpers'
import {
  applyEmergencyOverflowCompaction,
  buildContextFullFailureFact,
  CONTEXT_FULL_GUIDANCE_MESSAGE
} from './pelago-direct-turn-recovery'

/** Computes and publishes pre-dispatch context token size so slow local models show TTFT context hints. */
export function publishDirectTurnEstimatedContextTokens(
  params: PelagoDirectTurnParams,
  iterBudget: DirectContextBudget,
  messages: readonly ModelFabricIrMessage[]
): number {
  let estimatedContextTokens = Math.max(0, Math.round(iterBudget.overheadTokens))
  for (const msg of messages) {
    estimatedContextTokens += estimateIrMessageTokens(msg)
  }
  const turnId =
    params.turnId ?? (params.turnScope.kind === 'turn' ? params.turnScope.turnItemId : undefined)
  if (turnId && estimatedContextTokens > 0) {
    params.sink.setActivity?.({
      turnId,
      text: '',
      estimatedContextTokens
    })
  }
  return estimatedContextTokens
}

export function applyDirectIterationCompaction(args: {
  params: PelagoDirectTurnParams
  messages: ModelFabricIrMessage[]
  iteration: number
  activeWindowTokens: number
  iterSystem: readonly string[]
  iterTools: readonly ModelFabricIrTool[]
  pinnedCurrentTurnIndex: number
  emittedLiveCompaction: boolean
}): {
  iterBudget: DirectContextBudget
  pinnedCurrentTurnIndex: number
  emittedLiveCompaction: boolean
} {
  if (args.iteration > 1) {
    capRecentToolResultImages(args.messages)
  }
  const iterBudget = computeDirectContextBudget({
    contextWindowTokens: args.activeWindowTokens,
    systemPrompts: args.iterSystem,
    tools: args.iterTools
  })
  const liveCompactionOpts =
    args.params.maxContextBytes !== undefined
      ? {
          maxBytes: args.params.maxContextBytes,
          digestMaxBytes: DEFAULT_COMPACTION_DIGEST_MAX_BYTES,
          pinnedCurrentTurnIndex: args.pinnedCurrentTurnIndex
        }
      : {
          maxTokens: iterBudget.liveTurnTokenBudget,
          maxBytes: iterBudget.liveTurnMaxBytes,
          digestMaxBytes: iterBudget.digestMaxBytes,
          pinnedCurrentTurnIndex: args.pinnedCurrentTurnIndex
        }
  const compacted = compactLiveTurnMessages(args.messages, liveCompactionOpts)
  let pinnedCurrentTurnIndex = args.pinnedCurrentTurnIndex
  let emittedLiveCompaction = args.emittedLiveCompaction
  if (compacted.compactedMessages > 0 || compacted.trimmedToolResults > 0) {
    args.messages.splice(0, args.messages.length, ...compacted.messages)
    pinnedCurrentTurnIndex = compacted.pinnedCurrentTurnIndex
    const skipDuplicateIter1Divider =
      args.iteration === 1 && args.params.replayCompactedNoticeEmitted === true
    if (compacted.compactedMessages > 0 && !emittedLiveCompaction && !skipDuplicateIter1Divider) {
      emittedLiveCompaction = true
      args.params.emitNotice?.(
        `Compacted ${compacted.compactedMessages} earlier message(s) in-turn to stay within context limits.`,
        'compaction'
      )
    }
  }
  return { iterBudget, pinnedCurrentTurnIndex, emittedLiveCompaction }
}

export function handleDirectSseStreamError(args: {
  params: PelagoDirectTurnParams
  iterOut: DirectStreamIterationResult
  activeSelection: ModelFabricSelectionRef
  messages: ModelFabricIrMessage[]
  toolsDisabled: boolean
  activeToolsCount: number
  iteration: number
  maxIterations: number
  pinnedCurrentTurnIndex: number
  activeWindowTokens: number
  sseOverflowRetries: number
  iterBudget: DirectContextBudget
  secrets: readonly string[]
}):
  | {
      action: 'retry'
      toolsDisabled: boolean
      pinnedCurrentTurnIndex: number
      activeWindowTokens: number
      sseOverflowRetries: number
    }
  | { action: 'fail'; errorMessage: string; failure?: AgentSessionFailureFact } {
  const sseErr = {
    message: `${args.iterOut.streamErrorCode ?? ''} ${args.iterOut.streamError ?? ''}`.trim()
  }
  const nothingStreamed =
    !args.iterOut.text && !args.iterOut.thinking && args.iterOut.toolCalls.length === 0
  if (
    !args.toolsDisabled &&
    args.activeToolsCount > 0 &&
    nothingStreamed &&
    args.iteration < args.maxIterations &&
    isUnsupportedToolsError(sseErr)
  ) {
    rememberModelToolsUnsupported(args.activeSelection.providerId, args.activeSelection.modelId)
    args.params.emitNotice?.(
      `Model "${args.activeSelection.modelId}" does not support native tool calling. Automatically switched to plain-chat mode; select a tool-capable model in Model Routing Center when you need file, web, or collaboration tools.`
    )
    return {
      action: 'retry',
      toolsDisabled: true,
      pinnedCurrentTurnIndex: args.pinnedCurrentTurnIndex,
      activeWindowTokens: args.activeWindowTokens,
      sseOverflowRetries: args.sseOverflowRetries
    }
  }
  if (isContextWindowOverflowError(sseErr)) {
    if (nothingStreamed && args.sseOverflowRetries < 2 && args.iteration < args.maxIterations) {
      const nextRetries = args.sseOverflowRetries + 1
      const step = applyEmergencyOverflowCompaction({
        messages: args.messages,
        pinnedCurrentTurnIndex: args.pinnedCurrentTurnIndex,
        liveTurnTokenBudget: args.iterBudget.liveTurnTokenBudget,
        digestMaxBytes: args.iterBudget.digestMaxBytes,
        retryIndex: nextRetries,
        emitNotice: args.params.emitNotice
      })
      if (step.progressed) {
        const nextWindow = Math.max(
          2_048,
          Math.floor(args.activeWindowTokens * (nextRetries <= 1 ? 0.7 : 0.5))
        )
        args.params.onEffectiveWindowNarrowed?.(nextWindow)
        return {
          action: 'retry',
          toolsDisabled: args.toolsDisabled,
          pinnedCurrentTurnIndex: step.pinnedCurrentTurnIndex,
          activeWindowTokens: nextWindow,
          sseOverflowRetries: nextRetries
        }
      }
    }
    return {
      action: 'fail',
      errorMessage: CONTEXT_FULL_GUIDANCE_MESSAGE,
      failure: buildContextFullFailureFact()
    }
  }
  return {
    action: 'fail',
    errorMessage: scrubDirectToolText(args.iterOut.streamError ?? '', args.secrets)
  }
}

/** Drains completed promoted background jobs and queued steering messages at a safe step boundary. */
export async function injectSafeBoundarySteersAndBackgroundResults(args: {
  params: PelagoDirectTurnParams
  messages: ModelFabricIrMessage[]
}): Promise<{ injectedSteers: number; injectedCompletions: number }> {
  const { params, messages } = args
  let injectedCompletions = 0
  const completed = params.backgroundJobs?.drainCompletedForModelContext() ?? []
  if (completed.length > 0) {
    const formatted = formatCompletedJobsForModelContext(completed)
    if (formatted) {
      appendUserPartsToIrMessages(messages, [{ kind: 'text', text: formatted }])
      injectedCompletions = completed.length
    }
  }
  let injectedSteers = 0
  if (params.steering?.hasPending()) {
    const folded = await foldSteeringMessagesIntoIr({
      steering: params.steering,
      messages,
      resolveSteerParts: params.resolveSteerMessageParts,
      emitNotice: params.emitNotice
    })
    injectedSteers = folded.count
  }
  return { injectedSteers, injectedCompletions }
}

function appendStreamedAssistantStep(
  iterOut: DirectStreamIterationResult,
  messages: ModelFabricIrMessage[]
): void {
  const textParts: ModelFabricIrPart[] =
    iterOut.textParts.length > 0
      ? iterOut.textParts
      : iterOut.text.trim()
        ? [{ kind: 'text', text: iterOut.text }]
        : []
  const assistantParts: ModelFabricIrPart[] = [...iterOut.thinkingParts, ...textParts]
  if (assistantParts.length > 0) {
    messages.push({ role: 'assistant', parts: assistantParts })
  }
}

export type ZeroToolStepDecision =
  | { action: 'complete' }
  | { action: 'steer_continue' }
  | { action: 'retry'; reasoningOnlyRetries: number }
  | { action: 'fail'; errorMessage: string }

/**
 * Evaluates zero-tool completion while guaranteeing steers arriving during pure-text streaming or
 * right before turn completion continue seamlessly instead of dropping or racing.
 */
export async function resolveZeroToolStepWithSteering(args: {
  params: PelagoDirectTurnParams
  iterOut: DirectStreamIterationResult
  messages: ModelFabricIrMessage[]
  reasoningOnlyRetries: number
  iteration: number
  maxIterations: number
}): Promise<ZeroToolStepDecision> {
  const { params, iterOut, messages } = args
  if (params.steering?.hasPending()) {
    appendStreamedAssistantStep(iterOut, messages)
    await injectSafeBoundarySteersAndBackgroundResults({ params, messages })
    return { action: 'steer_continue' }
  }
  const completion = evaluateZeroBodyCompletion({
    iterOut,
    messages,
    reasoningOnlyRetries: args.reasoningOnlyRetries,
    iteration: args.iteration,
    maxIterations: args.maxIterations
  })
  if (completion.action === 'retry' || completion.action === 'fail') {
    return completion
  }
  if (params.steering && !params.steering.trySealIfEmpty()) {
    appendStreamedAssistantStep(iterOut, messages)
    await injectSafeBoundarySteersAndBackgroundResults({ params, messages })
    return { action: 'steer_continue' }
  }
  return { action: 'complete' }
}

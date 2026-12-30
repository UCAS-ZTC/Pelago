// Per-iteration SSE stream error recovery, steering injection, and compaction re-exports for Pelago Direct.
import type { AgentSessionFailureFact } from '../../shared/agent-session/failures/agent-session-failure'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type { ModelFabricIrMessage, ModelFabricIrPart } from '../model-fabric/model-fabric-ir-types'
import { formatCompletedJobsForModelContext } from './pelago-direct-background-promotion'
import type { DirectContextBudget } from './pelago-direct-context-budget'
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
import {
  drainDirectInTurnSubruns,
  formatDirectInTurnSubrunsForModelContext,
  hasPendingDirectInTurnSubruns
} from './pelago-direct-subrun-inbox'
import {
  didSubrunReadExternalContent,
  markSubrunsDelivered
} from '../bots/pelago-model-routing/pelago-model-subrun-registry'
import { markTurnReadExternalContent } from './pelago-direct-turn-external-reads'
import type { DirectStreamIterationResult } from './pelago-direct-stream-iteration'
import { evaluateZeroBodyCompletion } from './pelago-direct-turn-loop-completion'
import type { PelagoDirectTurnParams } from './pelago-direct-turn-loop-helpers'
import {
  applyEmergencyOverflowCompaction,
  buildContextFullFailureFact,
  CONTEXT_FULL_GUIDANCE_MESSAGE
} from './pelago-direct-turn-recovery'

export {
  applyDirectIterationCompaction,
  computeDirectHeuristicTotalTokens,
  publishDirectTurnEstimatedContextTokens
} from './pelago-direct-turn-loop-compaction'

export async function handleDirectSseStreamError(args: {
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
}): Promise<
  | {
      action: 'retry'
      toolsDisabled: boolean
      pinnedCurrentTurnIndex: number
      activeWindowTokens: number
      sseOverflowRetries: number
    }
  | { action: 'fail'; errorMessage: string; failure?: AgentSessionFailureFact }
> {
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
      const economyRunner =
        args.params.economyCompactionRunner !== undefined
          ? args.params.economyCompactionRunner
          : args.params.modelFabricService.completeIrText
            ? undefined
            : null
      const step = await applyEmergencyOverflowCompaction({
        sessionId: args.params.sessionId,
        modelId: args.activeSelection.modelId,
        botId: args.params.botId,
        allowedTiers: args.params.allowedTiers,
        contextWindowTokens: args.activeWindowTokens,
        messages: args.messages,
        pinnedCurrentTurnIndex: args.pinnedCurrentTurnIndex,
        liveTurnTokenBudget: args.iterBudget.liveTurnTokenBudget,
        digestMaxBytes: args.iterBudget.digestMaxBytes,
        retryIndex: nextRetries,
        vaultSecrets: args.secrets,
        storageRoot: args.params.compactionStorageRoot,
        enableL2EconomyCompaction: args.params.enableL2EconomyCompaction,
        economyRunner,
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
  const completedSubruns = drainDirectInTurnSubruns(params.sessionId)
  if (completedSubruns.length > 0) {
    if (completedSubruns.some((entry) => didSubrunReadExternalContent(entry.runId, entry.childSessionId))) {
      markTurnReadExternalContent(params.sessionId, params.turnId)
    }
    const formatted = formatDirectInTurnSubrunsForModelContext(completedSubruns)
    if (formatted) {
      appendUserPartsToIrMessages(messages, [{ kind: 'text', text: formatted }])
      injectedCompletions += completedSubruns.length
      await markSubrunsDelivered(
        completedSubruns.map((entry) => entry.runId),
        'delivered_in_turn'
      )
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
  endedWithNonTextResult?: boolean
}): Promise<ZeroToolStepDecision> {
  const { params, iterOut, messages } = args
  if (params.steering?.hasPending() || hasPendingDirectInTurnSubruns(params.sessionId)) {
    appendStreamedAssistantStep(iterOut, messages)
    await injectSafeBoundarySteersAndBackgroundResults({ params, messages })
    return { action: 'steer_continue' }
  }
  const hasLiveBackgroundWork =
    params.backgroundJobs?.listJobs().some((job) => job.status === 'running') === true
  const completion = evaluateZeroBodyCompletion({
    iterOut,
    messages,
    reasoningOnlyRetries: args.reasoningOnlyRetries,
    iteration: args.iteration,
    maxIterations: args.maxIterations,
    endedWithNonTextResult: args.endedWithNonTextResult === true || params.prompts.hasPending(),
    hasLiveBackgroundWork,
    isSilentWake: params.readOnlyMode !== null,
    stoppedOrInterrupted: params.signal.aborted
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

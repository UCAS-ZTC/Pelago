// Turn-loop completion & metadata helpers for Pelago Direct (R2-26).
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type { DirectStreamIterationResult } from './pelago-direct-stream-iteration'
import type { PelagoDirectTurnParams } from './pelago-direct-turn-loop-helpers'

export type ZeroBodyCompletionDecision =
  | { action: 'complete' }
  | { action: 'retry'; reasoningOnlyRetries: number }
  | { action: 'fail'; errorMessage: string }

/** Builds Model Fabric stream metadata for one Pelago Direct turn iteration. */
export function buildDirectIterationStreamMeta(input: {
  params: PelagoDirectTurnParams
  activeSelection: ModelFabricSelectionRef
  activeExplicit?: boolean
  signalOverride?: AbortSignal
  externalWatchdog?: boolean
  rememberedRouting?: {
    tier?: PelagoRoutableTier
    source?: string
    taskKind?: string
    reason?: string
    escalatedFromTier?: PelagoRoutableTier
  } | null
}) {
  const { params, activeSelection, activeExplicit, rememberedRouting } = input
  return {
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
    ...(input.externalWatchdog ? { externalWatchdog: true } : {}),
    signal: input.signalOverride ?? params.signal
  }
}

/** Runs optional pre-iteration budget hard-lock check with abort/secret-scrubbed error handling. */
export async function checkDirectTurnBudgetHardLock(
  params: PelagoDirectTurnParams,
  secrets: readonly string[]
): Promise<{ status: 'ok' } | { status: 'interrupted' } | { status: 'failed'; errorMessage: string }> {
  let lockReason: string | null = null
  try {
    lockReason = (await params.checkBudgetHardLocked?.()) ?? null
  } catch (error) {
    if (params.signal.aborted) {
      return { status: 'interrupted' }
    }
    return {
      status: 'failed',
      errorMessage: scrubDirectToolText(
        error instanceof Error ? error.message : 'Budget check failed.',
        secrets
      )
    }
  }
  if (params.signal.aborted) {
    return { status: 'interrupted' }
  }
  return lockReason ? { status: 'failed', errorMessage: lockReason } : { status: 'ok' }
}

/** Detects reasoning-only / zero-body turn completion and retries once before returning a localized error prefix. */
export function evaluateZeroBodyCompletion(input: {
  iterOut: DirectStreamIterationResult
  messages: ModelFabricIrMessage[]
  reasoningOnlyRetries: number
  iteration: number
  maxIterations: number
}): ZeroBodyCompletionDecision {
  const { iterOut, messages, reasoningOnlyRetries, iteration, maxIterations } = input
  const hasVisibleText = iterOut.text.trim().length > 0
  if (hasVisibleText || iterOut.stopReason === 'max_tokens') {
    return { action: 'complete' }
  }
  if (reasoningOnlyRetries < 1 && iteration < maxIterations) {
    const nudgePart = {
      kind: 'text' as const,
      text: 'Your previous response produced no visible final answer. Please output the concise final reply text directly now.'
    }
    const lastMsg = messages.at(-1)
    if (lastMsg && lastMsg.role === 'user') {
      messages[messages.length - 1] = {
        role: 'user',
        parts: [...lastMsg.parts, nudgePart]
      }
    } else {
      messages.push({ role: 'user', parts: [nudgePart] })
    }
    return { action: 'retry', reasoningOnlyRetries: reasoningOnlyRetries + 1 }
  }
  const hasReasoningOutput =
    iterOut.thinking.trim().length > 0 || iterOut.thinkingParts.length > 0
  return {
    action: 'fail',
    errorMessage: hasReasoningOutput
      ? 'reasoning_only_empty_response: The model produced only reasoning tokens without a final reply. Please retry.'
      : 'reasoning_only_empty_response: The model completed without producing a visible reply. Please retry.'
  }
}

// Decides whether an ACP prompt result continues in-turn (refusal or empty-answer nudge) or
// settles the turn directly into the timeline translator.
import type { AcpDialect, AcpPromptCancel } from '../acp-dialects/acp-dialect'
import type { PromptResponse } from '../generated/acp-protocol.generated'
import type { AcpStructuredLane } from '../journal/acp-structured-lane'
import { acpPromptTurnId } from '../timeline/acp-prompt-turns'
import type { AcpEmptyAnswerController } from './acp-empty-answer-continuation'
import {
  takeAcpRefusalContinuation,
  type AcpRefusalContinuationController
} from './acp-refusal-continuation'
import type { AcpInFlightTurn } from './acp-structured-turn-settlement'

export function resolveAcpTurnResultContinuation(input: {
  ctx: {
    deps: {
      dialect?: AcpDialect
      refusalContinuation?: AcpRefusalContinuationController
      emptyAnswer?: AcpEmptyAnswerController
      lane: AcpStructuredLane
      hasPendingPrompts?: () => boolean
      now: () => number
    }
    holdsSteers: () => boolean
    isPreparingSteers: () => boolean
    isEnded: () => boolean
  }
  entry: AcpInFlightTurn
  result: PromptResponse
  lost: boolean
  stopped: boolean
  cancel: AcpPromptCancel | undefined
  forcedCancel: AcpPromptCancel | undefined
  hasSteering: boolean
}): { kind: 'continue'; turnId: string; text: string } | { kind: 'settled' } {
  const { deps } = input.ctx
  const { clientMessageId } = input.entry.send
  const turnId = acpPromptTurnId(clientMessageId)
  const adopted = input.entry.send.adopted === true
  const compact = input.entry.compact === true
  const ineligible =
    input.lost ||
    input.stopped ||
    input.cancel !== undefined ||
    input.forcedCancel !== undefined ||
    input.hasSteering ||
    input.ctx.holdsSteers() ||
    input.ctx.isPreparingSteers() ||
    input.ctx.isEnded()
  const hasFailure = deps.lane.translator.failures.has(turnId)
  const refusalText = takeAcpRefusalContinuation({
    dialect: deps.dialect,
    controller: deps.refusalContinuation,
    clientMessageId,
    result: input.result,
    hasFailure,
    ineligible: ineligible || adopted || compact
  })
  if (refusalText !== null) {
    deps.emptyAnswer?.noteRefusalContinuation()
    return { kind: 'continue', turnId, text: refusalText }
  }
  const decision = deps.emptyAnswer?.evaluate({
    clientMessageId,
    result: input.result,
    hasFailure,
    hasPendingPrompt: deps.hasPendingPrompts?.() === true,
    hasLiveBackgroundWork:
      deps.lane.translator.backgroundTasks.runningIds.length > 0 ||
      deps.lane.translator.subagents.openIds.length > 0 ||
      (deps.dialect?.reactiveWakeups === true &&
        deps.lane.translator.ownership.tools.running(turnId)),
    stoppedOrInterrupted: ineligible,
    isInternalCommand: compact,
    adopted
  })
  if (decision?.action === 'nudge') {
    return { kind: 'continue', turnId, text: decision.prompt }
  }
  const finalResult =
    decision?.action === 'fail' ? { ...input.result, stopReason: 'error' as const } : input.result
  const failureDetail = decision?.action === 'fail' ? decision.errorText : undefined
  deps.lane.apply(
    failureDetail !== undefined
      ? deps.lane.translator.promptResult(
          clientMessageId,
          finalResult,
          deps.now(),
          input.cancel,
          failureDetail
        )
      : deps.lane.translator.promptResult(clientMessageId, finalResult, deps.now(), input.cancel)
  )
  return { kind: 'settled' }
}

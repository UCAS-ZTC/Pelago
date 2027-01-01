// A bot run with all its turns: also those that the results of its open requests begin.
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import { automationRunFailure } from '../../shared/automations/history/automation-run-failure-copy'
import type { AutomationRunOutcome } from '../../shared/automations/history/automation-run-outcome'
import type { Bot } from '../../shared/bot-types'
import type { PelagoClaimsMark } from '../../shared/ztc-bots/pelago-claims-mark'
import type { BotRunCompletion } from '../bots/bot-run-results'
import type { BotRunSend, BotTurnEnd, BotTurnWatch } from '../bots/bot-run-turn-watch'
import { untilAborted } from '../pelago-tools/entrance/tool-result-turns'
import type { BotAutomationSessions } from './bot-automation-launch'
import type { BotAutomationOutcomeHooks } from './bot-automation-outcome-flow'
import { settleBotAutomationOutcome } from './bot-automation-outcome-flow'
import {
  consumeRecordedAutomationRunResult,
  registerActiveAutomationRun,
  unregisterActiveAutomationRun
} from './run-history/automation-run-result-registry'
import {
  beginAutomationRunWatch,
  finishAutomationRunWatch,
  recordAutomationRunContinuationMessage
} from './run-history/automation-run-watch-state'

type RunTurns = {
  run: AutomationRun
  send: BotRunSend
  now: number
  outcomeHooks?: BotAutomationOutcomeHooks
  watchFresh: () => Promise<BotTurnWatch>
  gateOpen: () => boolean
}

/** The end of the turn that `next`, a later message of the same run, opens; null once the run was stopped. */
async function endOfNextTurn(
  next: BotRunSend,
  input: RunTurns,
  signal: AbortSignal
): Promise<BotTurnEnd | null> {
  recordAutomationRunContinuationMessage(input.run.id, next.clientMessageId)
  const watch = await input.watchFresh()
  const onAbort = (): void => watch.dispose()
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    return await watch.next(next)
  } catch (error) {
    if (signal.aborted) {
      return null
    }
    throw error
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

/** An account without quota does not end the run while another model goes on with it. */
async function endAcrossModels(
  first: BotTurnEnd,
  send: BotRunSend,
  input: RunTurns,
  signal: AbortSignal
): Promise<BotTurnEnd> {
  let ended = first
  let current = send
  while (!('unavailable' in ended) && ended.outcome === 'failure' && !signal.aborted) {
    const after = await input.outcomeHooks?.afterFailedTurn?.(current)
    if (!after?.carriedAs) {
      return after?.failureText ? { ...ended, message: '', error: after.failureText } : ended
    }
    current = after.carriedAs
    const next = await endOfNextTurn(current, input, signal)
    if (!next) {
      return ended
    }
    ended = next
  }
  return ended
}

/** A turn that ended only to wait for a yes is not the end of the run: the turn its result opens is, and what the
 *  employee said about the run before that counts no more. However long the yes takes; only a stop ends the waiting. */
async function endOfRunTurns(
  first: BotTurnEnd,
  input: RunTurns,
  signal: AbortSignal
): Promise<BotTurnEnd> {
  let ended = await endAcrossModels(first, input.send, input, signal)
  const nextResultMessage = input.outcomeHooks?.nextResultMessage
  if (!nextResultMessage) {
    return ended
  }
  while (!('unavailable' in ended) && ended.outcome === 'success' && input.gateOpen() && !signal.aborted) {
    let next: BotRunSend | null
    try {
      next = await untilAborted(
        nextResultMessage(input.send.sessionId, input.now, signal),
        signal
      )
    } catch (error) {
      if (signal.aborted) {
        return ended
      }
      throw error
    }
    if (!next || !input.gateOpen() || signal.aborted) {
      break
    }
    consumeRecordedAutomationRunResult(input.run.id)
    const after = await endOfNextTurn(next, input, signal)
    if (!after) {
      return ended
    }
    ended = await endAcrossModels(after, next, input, signal)
  }
  return ended
}

/** Watches a bot automation run's turn, settles outcome/follow-up when enabled, and cleans up registration. */
export function runBotAutomationWatch(input: {
  turns: BotTurnWatch
  send: BotRunSend
  automation: Automation
  run: AutomationRun
  bot: Bot
  now: number
  outcomeHooks?: BotAutomationOutcomeHooks
  sessions: Pick<BotAutomationSessions, 'sendToSession' | 'release'>
  watchFresh: () => Promise<BotTurnWatch>
  gateOpen: () => boolean
  releaseOwnChat: boolean
  deliver: (
    ended: BotTurnEnd,
    outcomeMeta?: {
      outcome?: AutomationRunOutcome
      outcomeSummary?: string
      outcomeNeeds?: string
      deliverables?: { name: string; path: string }[]
      outcomeFollowupSent?: true
      outcomeFromExternalTrigger?: boolean
      claimsMark?: PelagoClaimsMark
    }
  ) => Promise<BotRunCompletion>
  withdrawnError: () => string
}): Promise<BotRunCompletion> {
  const watchSignal = beginAutomationRunWatch(input.run.id)
  registerActiveAutomationRun({
    runId: input.run.id,
    automationId: input.automation.id,
    automationName: input.automation.name,
    botId: input.bot.id,
    sessionId: input.send.sessionId,
    startedAt: input.now,
    clientMessageId: input.send.clientMessageId,
    fingerprint: input.send.fingerprint,
    ...(input.run.trial === true ? { trial: true } : {})
  })
  const abortInitialWatch = (): void => input.turns.dispose()
  watchSignal.addEventListener('abort', abortInitialWatch, { once: true })
  return input.turns
    .next(input.send)
    .then((ended) => {
      watchSignal.removeEventListener('abort', abortInitialWatch)
      return watchSignal.aborted ? ended : endOfRunTurns(ended, input, watchSignal)
    })
    .then((ended) => {
      if (watchSignal.aborted) {
        return { status: 'dispatch_failed' as const, ...automationRunFailure('runCancelled') }
      }
      if (!input.gateOpen()) {
        return { status: 'dispatch_failed' as const, error: input.withdrawnError() }
      }
      if (!input.outcomeHooks?.enabled) {
        return input.deliver(ended)
      }
      return settleBotAutomationOutcome({
        hooks: input.outcomeHooks,
        automation: input.automation,
        run: input.run,
        bot: input.bot,
        sessionId: input.send.sessionId,
        startedAt: input.now,
        ended,
        sessions: input.sessions,
        watchFresh: input.watchFresh,
        gateOpen: input.gateOpen,
        untilDone: (end, send) => endOfRunTurns(end, { ...input, send }, watchSignal),
        deliver: input.deliver
      })
    })
    .catch((error: unknown) => {
      if (watchSignal.aborted) {
        return { status: 'dispatch_failed' as const, ...automationRunFailure('runCancelled') }
      }
      throw error
    })
    .finally(() => {
      watchSignal.removeEventListener('abort', abortInitialWatch)
      finishAutomationRunWatch(input.run.id, watchSignal)
      unregisterActiveAutomationRun(input.run.id)
      if (input.releaseOwnChat) {
        void input.sessions.release(input.send.sessionId)
      }
    })
}

// An automation run's result as a note in its bot's Chat: the person sees it, the bot reads it later.

import type { AgentMessageSource } from '../../shared/agent-session/journal/agent-session-message-source'
import {
  formatOrcaSessionAddress,
  isOrcaSessionId
} from '../../shared/agent-session/identity/orca-session-address'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { AutomationBotTarget } from '../../shared/automations/automation-definition'
import { hasAutomationSchedule } from '../../shared/automation-event-triggers'
import {
  automationRunFailure,
  type AutomationRunFailure
} from '../../shared/automations/history/automation-run-failure-copy'
import {
  automationResultNoteBody,
  automationResultNoteClientMessageId,
  makeAutomationResultNote,
  type AutomationResultNote
} from '../../shared/bots/bot-automation-result-note'
import { writeStructuredAgentSessionOrcaNote } from '../native-chat/agent-session-wire/structured-agent-session-orca-note'
import { requireStructuredHost, type runtimeBotChats } from './bot-chat-session'
import type { Bot } from '../../shared/bot-types'
import type { BotRunResult } from './bot-run-results'

/** The run's conversation as the Chat shows the sender of its result. */
export function runSender(sessionId: string, name: string): AgentMessageSource {
  return {
    kind: 'agent',
    senders: isOrcaSessionId(sessionId)
      ? [
          {
            party: {
              address: formatOrcaSessionAddress(sessionId),
              terminalHandle: null,
              orcaSessionId: sessionId
            },
            name
          }
        ]
      : [],
    orchestration: null
  }
}

export type BotRunNoteDependencies = {
  /** An Orca note in the bot's Chat: the agent reads it only with the person's next message. */
  noteToChat(bot: Bot, note: AutomationResultNote): Promise<unknown>
}

/** A run in its own conversation leaves a note in the Chat, unless the bot is to react to it. */
export function takesNote(
  target: Pick<AutomationBotTarget, 'runsIn' | 'resultsTo' | 'letBotReact'>
): boolean {
  return target.resultsTo === 'chat' && target.runsIn === 'new' && !target.letBotReact
}

/** Nothing for a target that takes no note. Writing can fail; the run still ended, so its history
 *  records only the miss. */
export async function leave(
  deps: BotRunNoteDependencies,
  result: BotRunResult,
  outcome: AutomationResultNote['outcome'],
  text: string,
  options?: { stopped?: true }
): Promise<{ error?: string }> {
  if (!takesNote(result.target)) {
    return {}
  }
  try {
    await deps.noteToChat(result.bot, botRunResultNote(result, outcome, text, options))
    return {}
  } catch (error) {
    console.warn('[bots] could not add a run result note to the Chat', error)
    return { error: "The result couldn't be added to the bot's Chat." }
  }
}

/** Somebody stopped the run: its note says so, and the owner is not told that something went wrong. */
export async function leaveStopped(
  deps: BotRunNoteDependencies,
  result: BotRunResult
): Promise<{ status: 'dispatch_failed' } & AutomationRunFailure> {
  const stopped = automationRunFailure('stopped')
  await leave(deps, result, 'couldNotFinish', stopped.error, { stopped: true })
  return { status: 'dispatch_failed', ...stopped }
}

/** Leaves a couldNotFinish note in Home Chat when the target takes a note; returns true when the note was written. */
export async function leaveFailure(
  deps: BotRunNoteDependencies,
  result: BotRunResult,
  text: string
): Promise<boolean> {
  if (!takesNote(result.target)) {
    return false
  }
  const outcome = await leave(deps, result, 'couldNotFinish', text)
  return !outcome.error
}

function botRunResultNote(
  { automation, bot, run, sessionId, outcomeMeta }: BotRunResult,
  outcome: AutomationResultNote['outcome'],
  result: string,
  options?: { stopped?: true }
): AutomationResultNote {
  // Never overwrite failure or stopped copy with an earlier optimistic run_result summary/outcome.
  const applyOutcomeMeta = outcome === 'finished' && options?.stopped !== true
  return makeAutomationResultNote({
    automationId: automation.id,
    automationName: automation.name,
    botName: bot.name,
    runId: run.id,
    sessionId,
    trigger: hasAutomationSchedule(automation) ? 'schedule' : 'event',
    outcome,
    result:
      applyOutcomeMeta && outcomeMeta?.outcomeSummary?.trim()
        ? outcomeMeta.outcomeSummary.trim()
        : result,
    at: Date.now(),
    ...(run.trigger === 'manual' ? { manual: true as const } : {}),
    ...(run.trial === true ? { trial: true as const } : {}),
    ...(run.trialKind ? { trialKind: run.trialKind } : {}),
    ...(run.earlierMissedCount && run.earlierMissedCount > 0
      ? { earlierMissedCount: run.earlierMissedCount }
      : {}),
    ...(options?.stopped ? { stopped: true as const } : {}),
    ...(applyOutcomeMeta && outcomeMeta?.outcome ? { runOutcome: outcomeMeta.outcome } : {}),
    ...(applyOutcomeMeta && outcomeMeta?.outcomeNeeds
      ? { outcomeNeeds: outcomeMeta.outcomeNeeds }
      : {}),
    ...(applyOutcomeMeta && outcomeMeta?.deliverables && outcomeMeta.deliverables.length > 0
      ? { deliverables: outcomeMeta.deliverables }
      : {}),
    ...(applyOutcomeMeta && outcomeMeta?.claimsMark ? { claimsMark: outcomeMeta.claimsMark } : {})
  })
}

/** Somebody or a limit ended this run: its history already says which, before its chat was told to stop. */
export function withEndReason(
  runtime: Pick<OrcaRuntimeService, 'listAutomationRuns'>,
  note: AutomationResultNote
): AutomationResultNote {
  if (note.stopped !== true) {
    return note
  }
  const run = runtime.listAutomationRuns(note.automationId).find((entry) => entry.id === note.runId)
  if (run?.status !== 'dispatch_failed' || !run.errorCode || !run.error) {
    return note
  }
  // "Stop all" keeps the words of whoever asked for it, which alone would not say that the run was stopped.
  const result =
    run.errorCode === 'stopped' && run.error !== note.result
      ? `${note.result} (${run.error})`
      : run.error
  return {
    ...note,
    result,
    endedBy: { code: run.errorCode, ...(run.errorParams ? { params: run.errorParams } : {}) }
  }
}

export function runtimeNoteToChat(
  runtime: OrcaRuntimeService,
  chats: ReturnType<typeof runtimeBotChats>
): BotRunNoteDependencies['noteToChat'] {
  return async (bot, note) => {
    // A bot deleted while a run was in flight has no Home Chat left; skip without crashing.
    const liveBot = runtime.bots.list().find((entry) => entry.id === bot.id)
    if (!liveBot) {
      return
    }
    // Drop stale trial notes if a newer trial run already superseded this run.
    if (note.trial === true) {
      const liveAuto = runtime
        .listAutomations()
        .find((entry) => entry.id === note.automationId)
      if (liveAuto?.trial?.lastTrialRunId && liveAuto.trial.lastTrialRunId !== note.runId) {
        return
      }
    }
    const homeSessionId = await chats.ensure(liveBot.id)
    const host = await requireStructuredHost(runtime)
    const msgId = automationResultNoteClientMessageId(note.runId)
    const body = automationResultNoteBody(withEndReason(runtime, note))
    await writeStructuredAgentSessionOrcaNote(host, homeSessionId, msgId, body)
    // If an employee started this trial in another chat, mirror the trial result note there too.
    if (note.trial === true) {
      const originSessionId = runtime
        .listAutomations()
        .find((entry) => entry.id === note.automationId)?.trial?.originSessionId
      if (originSessionId && originSessionId !== homeSessionId) {
        await writeStructuredAgentSessionOrcaNote(host, originSessionId, msgId, body).catch(
          () => {}
        )
      }
    }
  }
}

// Outcome-reporting lifecycle for bot automation runs: opening prompt instruction, active run
// registration, single internal follow-up when outcome was omitted, deliverable capture, and needs_owner guard.
import type { Automation } from '../../shared/automations/automation-definition'
import { automationDayKey } from '../../shared/automations/automation-limits'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { AutomationRunOutcome } from '../../shared/automations/history/automation-run-outcome'
import type { Bot } from '../../shared/bot-types'
import { AUTOMATION_OUTCOME_FOLLOWUP_SOURCE } from '../../shared/ztc-bots/pelago-work-notice'
import { chatPaneKey } from '../../shared/agent-session/view/structured-agent-session-projection'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { BotRunCompletion } from '../bots/bot-run-results'
import type { BotRunSend, BotTurnEnd, BotTurnWatch } from '../bots/bot-run-turn-watch'
import { runtimeBotOwnerNotice } from '../bots/bot-could-not-finish'
import { nextToolResultMessage } from '../pelago-tools/entrance/tool-entrance-runtime'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { automationNeedsNoticeText } from './automation-owner-notice-text'
import type { BotAutomationSessions } from './bot-automation-launch'
import { automationRunOperationId } from './launch/automation-run-operation'
import {
  collectAutomationRunDeliverables,
  consumeRecordedAutomationRunResult,
  peekRecordedAutomationRunResult,
  registerActiveAutomationRun,
  unregisterActiveAutomationRun
} from './run-history/automation-run-result-registry'
import { getActiveAutomationRunWatchdog } from './run-history/automation-run-watchdog'

export type BotAutomationOutcomeHooks = {
  /** Whether opening prompts ask the employee to call `run_result` / `bot run-result` and missing ones follow up once. */
  enabled: true
  /** Optional deliverable collector (defaults to empty when running in unit tests without runtime). */
  collectDeliverables?: (input: {
    botId: string
    sessionId: string
    sinceMs: number
    reported?: readonly { name: string; path: string }[]
  }) => Promise<{ name: string; path: string }[]>
  /** The message that opens the run's next turn while a request of it waits for a yes; null when none is open. */
  nextResultMessage?: (sessionId: string, since: number) => Promise<BotRunSend | null>
  /** Called when a run settles with `outcome === 'needs_owner'` to persist the daily pause & notify once. */
  onNeedsOwner?: (input: {
    automation: Automation
    run: AutomationRun
    bot: Bot
    sessionId: string
    summary: string
    needs: string
    fromExternalTrigger?: boolean
  }) => Promise<void>
}

export function automationOutcomeInstruction(agent: Bot['agent']): string {
  if (agent === 'pelago-direct') {
    return '[Pelago: before you finish this scheduled run, call the `run_result` tool once with `result` ("done" | "nothing" | "needs-owner"), a one-line `summary`, and `needs` if the owner must act.]'
  }
  return '[Pelago: before you finish this scheduled run, run `pelago bot run-result --result done|nothing|needs-owner --summary "<one-line summary>" [--needs "<what the owner must do>"]` once.]'
}

export function automationOutcomeFollowupPrompt(agent: Bot['agent']): string {
  if (agent === 'pelago-direct') {
    return 'You finished this scheduled run without calling `run_result`. Call `run_result` once now with `result` ("done", "nothing", or "needs-owner"), a one-line `summary`, and `needs` if the owner needs to do something.'
  }
  return 'You finished this scheduled run without reporting its outcome. Run `pelago bot run-result --result done|nothing|needs-owner --summary "<one-line summary>" [--needs "<what the owner must do>"]` once now.'
}

export function appendOutcomeInstructionToPrompt(promptText: string, agent: Bot['agent']): string {
  return `${promptText}\n\n${automationOutcomeInstruction(agent)}`
}

/** Runs after the initial turn ends: sends at most ONE internal follow-up if outcome was omitted,
 *  collects deliverables, attaches outcome fields onto `completion`, and records `needs_owner` guard. */
export async function settleBotAutomationOutcome(input: {
  hooks: BotAutomationOutcomeHooks
  automation: Automation
  run: AutomationRun
  bot: Bot
  sessionId: string
  startedAt: number
  ended: BotTurnEnd
  sessions: Pick<BotAutomationSessions, 'sendToSession'>
  watchFresh: () => Promise<BotTurnWatch>
  gateOpen: () => boolean
  deliver: (finalEnded: BotTurnEnd, outcomeMeta: {
    outcome?: AutomationRunOutcome
    outcomeSummary?: string
    outcomeNeeds?: string
    deliverables?: { name: string; path: string }[]
    outcomeFollowupSent?: true
    outcomeFromExternalTrigger?: boolean
  }) => Promise<BotRunCompletion>
}): Promise<BotRunCompletion> {
  const { hooks, automation, run, bot, sessionId, startedAt, ended } = input

  // If the cost/duration watchdog already stopped this run, preserve its failure reason.
  const watchdogFailure = getActiveAutomationRunWatchdog(run.id)?.trippedFailure() ?? null
  if (watchdogFailure) {
    return { status: 'dispatch_failed', ...watchdogFailure }
  }

  // Only completed successful turns get outcome resolution / missing-outcome follow-up.
  // Empty replies are left to Task E's failure handling without sending a redundant follow-up.
  if ('unavailable' in ended || ended.outcome !== 'success') {
    return input.deliver(ended, {})
  }

  let recorded = peekRecordedAutomationRunResult(run.id)
  let followupSent: true | undefined

  if (!recorded && ended.message.trim() !== '' && input.gateOpen()) {
    followupSent = true
    let followWatch: BotTurnWatch | null = null
    try {
      followWatch = await input.watchFresh()
      const followSend: BotRunSend = await input.sessions.sendToSession(
        bot,
        sessionId,
        automationOutcomeFollowupPrompt(bot.agent),
        {
          memorySource: AUTOMATION_OUTCOME_FOLLOWUP_SOURCE,
          messageId: automationRunOperationId(run, 'outcome-followup'),
          beforeDelivery: input.gateOpen
        }
      )
      await followWatch.next(followSend).catch(() => null)
    } catch {
      followWatch?.dispose()
    }
    recorded = peekRecordedAutomationRunResult(run.id)
  }

  const finalRecorded = consumeRecordedAutomationRunResult(run.id)
  const outcome: AutomationRunOutcome = finalRecorded?.outcome ?? 'not_said'
  const outcomeSummary = finalRecorded?.summary
  const outcomeNeeds = finalRecorded?.needs
  const fromExternalTrigger = Boolean(finalRecorded?.fromExternalTrigger)
  const deliverables = hooks.collectDeliverables
    ? await hooks.collectDeliverables({
        botId: bot.id,
        sessionId,
        sinceMs: startedAt,
        reported: finalRecorded?.deliverables
      })
    : (finalRecorded?.deliverables ?? [])

  const delivered = await input.deliver(ended, {
    outcome,
    ...(outcomeSummary ? { outcomeSummary } : {}),
    ...(outcomeNeeds ? { outcomeNeeds } : {}),
    ...(deliverables.length > 0 ? { deliverables } : {}),
    ...(followupSent ? { outcomeFollowupSent: true } : {}),
    ...(fromExternalTrigger ? { outcomeFromExternalTrigger: true } : {})
  })

  if (delivered.status === 'completed' && outcome === 'needs_owner' && run.trial !== true && hooks.onNeedsOwner) {
    await hooks
      .onNeedsOwner({
        automation,
        run,
        bot,
        sessionId,
        summary: outcomeSummary ?? ended.message.trim().slice(0, 300),
        needs: outcomeNeeds ?? outcomeSummary ?? ended.message.trim().slice(0, 300),
        fromExternalTrigger
      })
      .catch((error: unknown) =>
        console.warn('[automations] failed to persist needs_owner guard:', error)
      )
  }

  return {
    ...delivered,
    ...(delivered.status === 'completed'
      ? {
          outcome,
          ...(outcomeSummary ? { outcomeSummary } : {}),
          ...(outcomeNeeds ? { outcomeNeeds } : {}),
          ...(deliverables.length > 0 ? { deliverables } : {}),
          ...(followupSent ? { outcomeFollowupSent: true as const } : {}),
          ...(fromExternalTrigger ? { outcomeFromExternalTrigger: true as const } : {})
        }
      : {})
  }
}

export function createRuntimeAutomationOutcomeHooks(
  runtime: OrcaRuntimeService
): BotAutomationOutcomeHooks {
  const notice = runtimeBotOwnerNotice(runtime)
  return {
    enabled: true,
    nextResultMessage: nextToolResultMessage,
    collectDeliverables: (input) => collectAutomationRunDeliverables(runtime, input),
    onNeedsOwner: async ({ automation, run, bot, sessionId, summary, needs, fromExternalTrigger }) => {
      const dayKey = automationDayKey(automation.timezone, Date.now())
      const res = await runtime.pelagoOrg.automationGuards.upsert({
        automationId: automation.id,
        dayKey,
        kind: 'needs_owner',
        botId: bot.id,
        runId: run.id,
        sessionId,
        summary,
        needs,
        ...(fromExternalTrigger ? { fromExternalTrigger: true } : {}),
        claimNotification: true
      })
      if (res.shouldNotify) {
        notice.notify({
          id: `automation-needs-owner:${automation.id}:${dayKey}`,
          title: `${bot.name} · ${automation.name}`,
          body: automationNeedsNoticeText(needs, fromExternalTrigger === true),
          worktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
          ...(sessionId ? { paneKey: chatPaneKey(sessionId) } : {})
        })
      }
    }
  }
}

export { registerActiveAutomationRun, unregisterActiveAutomationRun }

/** A turn that ended only to wait for a yes is not the end of the run: the turn its result opens is, and what the
 *  employee said about the run before that counts no more. */
async function endOfRunTurns(
  first: BotTurnEnd,
  input: {
    run: AutomationRun
    send: BotRunSend
    now: number
    outcomeHooks?: BotAutomationOutcomeHooks
    watchFresh: () => Promise<BotTurnWatch>
    gateOpen: () => boolean
  }
): Promise<BotTurnEnd> {
  let ended = first
  while (!('unavailable' in ended) && ended.outcome === 'success' && input.gateOpen()) {
    const next = await input.outcomeHooks?.nextResultMessage?.(input.send.sessionId, input.now)
    if (!next || !input.gateOpen()) {
      break
    }
    consumeRecordedAutomationRunResult(input.run.id)
    const after = await (await input.watchFresh()).next(next)
    if ('unavailable' in after) {
      break
    }
    ended = after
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
    }
  ) => Promise<BotRunCompletion>
  withdrawnError: () => string
}): Promise<BotRunCompletion> {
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
  return input.turns
    .next(input.send)
    .then((ended) => endOfRunTurns(ended, input))
    .then((ended) => {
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
        deliver: input.deliver
      })
    })
    .finally(() => {
      unregisterActiveAutomationRun(input.run.id)
      if (input.releaseOwnChat) {
        void input.sessions.release(input.send.sessionId)
      }
    })
}

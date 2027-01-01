// Outcome-reporting lifecycle for bot automation runs: opening prompt instruction, active run
// registration, single internal follow-up when outcome was omitted, deliverable capture, and needs_owner guard.
import type { Automation } from '../../shared/automations/automation-definition'
import { automationDayKey } from '../../shared/automations/automation-limits'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { AutomationRunOutcome } from '../../shared/automations/history/automation-run-outcome'
import { hasVisibleAnswerText } from '../../shared/agent-session/lifecycle/empty-answer-guard'
import { isQuietBotResult } from '../../shared/bot-quiet-result'
import { mayContactOwner } from '../../shared/ztc-bots/pelago-org-authority'
import type { Bot } from '../../shared/bot-types'
import type { PelagoClaimsMark } from '../../shared/ztc-bots/pelago-claims-mark'
import { RUN_RESULT_NOTE_START } from '../../shared/ztc-bots/pelago-host-notes'
import { AUTOMATION_OUTCOME_FOLLOWUP_SOURCE } from '../../shared/ztc-bots/pelago-work-notice'
import { chatPaneKey } from '../../shared/agent-session/view/structured-agent-session-projection'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { BotRunCompletion } from '../bots/bot-run-results'
import type { BotRunSend, BotTurnEnd, BotTurnWatch } from '../bots/bot-run-turn-watch'
import { runtimeBotOwnerNotice } from '../bots/bot-could-not-finish'
import { compareRunWithRecord, settleRunClaims, type CompareRun } from '../bots/pelago-claims/claims-run'
import { quotaAfterTurn } from '../bots/pelago-model-routing/pelago-quota-after-turn'
import { callsPelagoTools } from '../bots/ztc-shared/pelago-calls-tools'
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
  nextResultMessage?: (
    sessionId: string,
    since: number,
    signal?: AbortSignal
  ) => Promise<BotRunSend | null>
  /** After a turn of the run failed: the message it goes on with on another model, or why none took over. Answers once
   *  that is decided, whoever noticed the failure first. */
  afterFailedTurn?: (send: BotRunSend) => Promise<{ carriedAs?: BotRunSend; failureText?: string }>
  /** Compares what the run hands in with the record; absent in tests without a runtime. */
  compareRun?: CompareRun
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

export function automationOutcomeInstruction(
  agent: Bot['agent'],
  options?: { isReminder?: boolean }
): string {
  const reminderHint = options?.isReminder
    ? ' For a reminder, put the actual reminder content itself in `summary` (not meta-status like "reminded" or "marked done").'
    : ''
  if (callsPelagoTools(agent)) {
    return `${RUN_RESULT_NOTE_START}, call the \`run_result\` tool once with \`result\` ("done" | "nothing" | "needs-owner"), a one-line \`summary\`, and \`needs\` if the owner must act.${reminderHint}]`
  }
  return `${RUN_RESULT_NOTE_START}, run \`pelago bot run-result --result done|nothing|needs-owner --summary "<one-line summary>" [--needs "<what the owner must do>"]\` once.${reminderHint}]`
}

export function automationOutcomeFollowupPrompt(
  agent: Bot['agent'],
  options?: { isReminder?: boolean; sessionId?: string }
): string {
  const reminderHint = options?.isReminder
    ? ' For a reminder, put the actual reminder content itself in `summary` (not meta-status like "reminded" or "marked done").'
    : ''
  if (callsPelagoTools(agent, options?.sessionId)) {
    return `You finished this scheduled run without calling \`run_result\`. Call \`run_result\` once now with \`result\` ("done", "nothing", or "needs-owner"), a one-line \`summary\`, and \`needs\` if the owner needs to do something.${reminderHint}`
  }
  return `You finished this scheduled run without reporting its outcome. Run \`pelago bot run-result --result done|nothing|needs-owner --summary "<one-line summary>" [--needs "<what the owner must do>"]\` once now.${reminderHint}`
}

export function appendOutcomeInstructionToPrompt(
  promptText: string,
  agent: Bot['agent'],
  options?: { isReminder?: boolean }
): string {
  return `${promptText}\n\n${automationOutcomeInstruction(agent, options)}`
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
  untilDone?: (ended: BotTurnEnd, send: BotRunSend) => Promise<BotTurnEnd>
  deliver: (finalEnded: BotTurnEnd, outcomeMeta: {
    outcome?: AutomationRunOutcome
    outcomeSummary?: string
    outcomeNeeds?: string
    deliverables?: { name: string; path: string }[]
    outcomeFollowupSent?: true
    outcomeFromExternalTrigger?: boolean
    claimsMark?: PelagoClaimsMark
  }) => Promise<BotRunCompletion>
}): Promise<BotRunCompletion> {
  const { hooks, automation, run, bot, sessionId, startedAt } = input
  let { ended } = input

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

  if (
    !recorded &&
    !isQuietBotResult(ended.message) &&
    hasVisibleAnswerText(ended.message) &&
    input.gateOpen()
  ) {
    followupSent = true
    let followWatch: BotTurnWatch | null = null
    try {
      followWatch = await input.watchFresh()
      const isReminder = automation.once?.by !== undefined && !automation.on?.length
      const followSend: BotRunSend = await input.sessions.sendToSession(
        bot,
        sessionId,
        automationOutcomeFollowupPrompt(bot.agent, { isReminder, sessionId }),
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

  let claimsMark: PelagoClaimsMark | null = null
  if (!isQuietBotResult(ended.message)) {
    const claims = await settleRunClaims({
      compare: hooks.compareRun,
      bot, run, sessionId, ended,
      order: automation.prompt,
      since: startedAt,
      saidOfRun: () => peekRecordedAutomationRunResult(run.id)?.summary ?? '',
      sessions: input.sessions,
      watchFresh: input.watchFresh,
      gateOpen: input.gateOpen,
      untilDone: input.untilDone
    })
    ended = claims.ended
    claimsMark = claims.mark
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
    ...(fromExternalTrigger ? { outcomeFromExternalTrigger: true } : {}),
    ...(claimsMark ? { claimsMark } : {})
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
          ...(fromExternalTrigger ? { outcomeFromExternalTrigger: true as const } : {}),
          claimsMark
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
    afterFailedTurn: ({ sessionId, clientMessageId }) =>
      quotaAfterTurn(runtime, sessionId, { clientMessageId }),
    compareRun: compareRunWithRecord(runtime),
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
      // Whoever may not turn to the owner has their manager called for it (`pelago-duty`); Home still lists it.
      if (res.shouldNotify && mayContactOwner(bot, runtime.bots.list(), runtime.pelagoOrg.listDepartmentsCached())) {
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
export { runBotAutomationWatch } from './bot-automation-run-watch'

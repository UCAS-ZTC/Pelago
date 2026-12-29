// What an event tells about a reply, and a failure event the employee who looks into it.
import type { Automation } from '../../../shared/automations/automation-definition'
import {
  getAutomationRunListedAt,
  isFinalAutomationRunStatus,
  type AutomationRun
} from '../../../shared/automations/history/automation-run'
import { quietBotResultText } from '../../../shared/bot-quiet-result'
import { sanitizePelagoUserText } from '../../../shared/i18n/pelago-brand-copy'
import type { EventWordsLocale } from '../../../shared/ztc-events/ztc-event-result-words'
import type { FailedTaskFacts } from '../../../shared/ztc-events/ztc-event-wake-message'
import { withoutResultBlock } from '../../../shared/ztc-events/ztc-result-block'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { resolveBriefingLocale } from '../pelago-org/pelago-delegation-briefing-copy'
import { resolveActiveOrgPreambleLocale } from '../ztc-shared/ztc-shared-topics-preamble'

/** The start of what was said; empty for an employee who had nothing to report, so that rules and
 *  chat apps never pass on the code for staying silent. */
export function startOfReply(text: string): string {
  return withoutResultBlock(quietBotResultText(text)).slice(0, 500)
}

/** A failed turn always says why, or where to look when no reason was recorded. */
export function turnFailureResult(
  failed: boolean,
  input: { sessionId: string; assistantText?: string }
): { error?: string } {
  if (!failed) {
    return {}
  }
  const reason = input.assistantText?.trim()
  return {
    error: reason
      ? reason.slice(0, 500)
      : `The turn failed and no reason was recorded. Open chat ${input.sessionId} to see how it ended.`
  }
}

/** Marks a failed turn that already reports itself, so one failure is not looked into twice. */
export function turnFailureOwner(
  runtime: { listAutomationRuns(): readonly AutomationRun[] },
  input: { sessionId: string; failed: boolean; delegated: boolean; homeChatId?: string | null }
): { delegationHandled?: true; automationHandled?: true } {
  if (!input.failed) {
    return {}
  }
  if (input.delegated) {
    return { delegationHandled: true }
  }
  // A finished run owns its own chat; in the Home Chat a later turn may be anyone's.
  const ownsChat = input.sessionId !== input.homeChatId
  return runtime
    .listAutomationRuns()
    .some(
      (run) =>
        run.chatSessionId === input.sessionId &&
        (!isFinalAutomationRunStatus(run.status) || (ownsChat && run.status !== 'completed'))
    )
    ? { automationHandled: true }
    : {}
}

const STOPPED_BY_SOMEBODY = new Set(['stopped', 'runCancelled'])
const SKIPPED_ON_PURPOSE = new Set<AutomationRun['status']>([
  'skipped_precheck',
  'skipped_missed',
  'skipped_unavailable'
])

/** A run somebody stopped, or one that was skipped because its check said so, the computer was off or the
 *  employee is paused: nothing went wrong, so nobody is called to look into it. */
export function runNeedsNoAttention(run: Pick<AutomationRun, 'status' | 'errorCode'>): boolean {
  return SKIPPED_ON_PURPOSE.has(run.status) || STOPPED_BY_SOMEBODY.has(run.errorCode ?? '')
}

const EARLIER_RUNS_SHOWN = 3
const TASK_CHARS_SHOWN = 400

/** Who does the task, what it asks for and how it went before. The employee called to look into the
 *  failure may run no commands on an event, so the event itself has to say it. */
export function failedTaskFacts(
  runtime: {
    listAutomationRuns(): readonly AutomationRun[]
    bots: { list(): readonly { id: string; name: string }[] }
  },
  automation: Pick<Automation, 'prompt' | 'bot'> | undefined,
  run: Pick<AutomationRun, 'id' | 'automationId'>
): FailedTaskFacts {
  const earlierRuns = runtime
    .listAutomationRuns()
    .filter(
      ({ id, automationId, status }) =>
        automationId === run.automationId &&
        id !== run.id &&
        (status === 'completed' || status === 'dispatch_failed')
    )
    .map((earlier) => ({ at: getAutomationRunListedAt(earlier), ok: earlier.status === 'completed' }))
    .sort((left, right) => right.at - left.at)
    .slice(0, EARLIER_RUNS_SHOWN)
  const employee = runtime.bots.list().find((bot) => bot.id === automation?.bot?.botId)
  return {
    ...(employee ? { doneBy: employee.name } : {}),
    ...(automation?.prompt ? { task: automation.prompt.slice(0, TASK_CHARS_SHOWN) } : {}),
    earlierRuns
  }
}

export function automationRunErrorText(run: Pick<AutomationRun, 'error'>): string | null {
  return run.error ? sanitizePelagoUserText(run.error) : null
}

/** The owner's language, for the words Pelago adds to a message or a card; English before settings load. */
export function eventWordsLocale(runtime: Pick<OrcaRuntimeService, 'requireStore'>): EventWordsLocale {
  try {
    return resolveBriefingLocale(
      resolveActiveOrgPreambleLocale(runtime.requireStore().getSettings().uiLanguage)
    )
  } catch {
    return 'en'
  }
}

// What an event tells about a reply, and a failure event the employee who looks into it.
import type { Automation } from '../../../shared/automations/automation-definition'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import {
  getAutomationRunListedAt,
  isFinalAutomationRunStatus,
  type AutomationRun
} from '../../../shared/automations/history/automation-run'
import { wasRunStopped } from '../../../shared/automations/history/automation-run-stopped'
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

export const TRANSIENT_CHAT_FAILURE_WINDOW_MS = 30 * 60_000
export const TRANSIENT_CHAT_FAILURE_ESCALATE_COUNT = 3

const TRANSIENT_MODEL_CODE_RE =
  /\b(?:upstream_stream_reset|upstream_network_error|upstream_timeout)\b/i
const TRANSIENT_HTTP_STATUS_RE = /\bHTTP(?:\/[\d.]+)?[\s:]+(?:429|502|503|504|529)\b/i
const TRANSIENT_NETWORK_OR_TIMEOUT_RE =
  /\b(?:econnrefused|econnreset|econnaborted|enotfound|eservfail|ehostunreach|enetunreach|etimedout|und_err_(?:connect|headers|body)_timeout|socket hang up|fetch failed|other side closed|upstream connection timed out)\b/i
const QUOTA_OR_BILLING_RE =
  /\b(?:insufficient_quota|insufficient_balance|credit balance is too low|billing_hard_limit|billing_not_active)\b/i

/** True when a failed turn error represents a transient upstream network drop or service-busy status. */
export function isTransientModelFailureError(errorText: string | null | undefined): boolean {
  const text = errorText?.trim() ?? ''
  if (!text || QUOTA_OR_BILLING_RE.test(text)) {
    return false
  }
  return (
    TRANSIENT_MODEL_CODE_RE.test(text) ||
    TRANSIENT_HTTP_STATUS_RE.test(text) ||
    TRANSIENT_NETWORK_OR_TIMEOUT_RE.test(text)
  )
}

/** Tracks per-bot transient user-chat failures in a rolling 30-minute window before escalating to triage. */
export class TransientChatFailureTracker {
  private readonly timestampsByBot = new BoundedMap<string, number[]>({ maxEntries: 512 })

  /** Records one failure and returns true while still below the 3-in-30m escalation threshold. */
  shouldSuppressTriage(botId: string, now = Date.now()): boolean {
    const cutoff = now - TRANSIENT_CHAT_FAILURE_WINDOW_MS
    const recent = (this.timestampsByBot.get(botId) ?? []).filter((ts) => ts > cutoff)
    recent.push(now)
    if (recent.length > TRANSIENT_CHAT_FAILURE_ESCALATE_COUNT) {
      recent.splice(0, recent.length - TRANSIENT_CHAT_FAILURE_ESCALATE_COUNT)
    }
    this.timestampsByBot.set(botId, recent)
    return recent.length < TRANSIENT_CHAT_FAILURE_ESCALATE_COUNT
  }

  clear(): void {
    this.timestampsByBot.clear()
  }
}

/** Marks a failed turn that already reports itself or is an occasional transient user-chat drop. */
export function turnFailureOwner(
  runtime: { listAutomationRuns(): readonly AutomationRun[] },
  input: {
    sessionId: string
    failed: boolean
    delegated: boolean
    homeChatId?: string | null
    botId?: string
    error?: string
    userInitiated?: boolean
    transientTracker?: TransientChatFailureTracker
    now?: number
  }
): { delegationHandled?: true; automationHandled?: true; transientHandled?: true } {
  if (!input.failed) {
    return {}
  }
  if (input.delegated) {
    return { delegationHandled: true }
  }
  // A finished run owns its own chat; in the Home Chat a later turn may be anyone's.
  const ownsChat = input.sessionId !== input.homeChatId
  const isAutomation = runtime
    .listAutomationRuns()
    .some(
      (run) =>
        run.chatSessionId === input.sessionId &&
        (!isFinalAutomationRunStatus(run.status) || (ownsChat && run.status !== 'completed'))
    )
  if (isAutomation) {
    return { automationHandled: true }
  }
  if (
    input.userInitiated &&
    input.botId &&
    isTransientModelFailureError(input.error) &&
    (input.transientTracker
      ? input.transientTracker.shouldSuppressTriage(input.botId, input.now)
      : true)
  ) {
    return { transientHandled: true }
  }
  return {}
}

const SKIPPED_ON_PURPOSE = new Set<AutomationRun['status']>([
  'skipped_precheck',
  'skipped_missed',
  'skipped_unavailable'
])

/** A run somebody stopped, or one that was skipped because its check said so, the computer was off or the
 *  employee is paused: nothing went wrong, so nobody is called to look into it. */
export function runNeedsNoAttention(run: Pick<AutomationRun, 'status' | 'errorCode'>): boolean {
  return SKIPPED_ON_PURPOSE.has(run.status) || wasRunStopped(run)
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

export function buildAutomationFinishedEvent(input: {
  runtime: Pick<OrcaRuntimeService, 'listAutomationRuns' | 'bots'>
  automation: Automation | undefined
  run: AutomationRun
  explicit: Record<string, unknown> | null
  fenced: Record<string, unknown> | null
}) {
  const { runtime, automation, run, explicit, fenced } = input
  const failed = run.status !== 'completed'
  const outputText = run.outputSnapshot?.content ?? ''
  const durationMs = run.startedAt ? Math.max(0, Date.now() - run.startedAt) : null
  const outcomeFields = {
    ...(run.outcome ? { outcome: run.outcome } : {}),
    ...(run.outcomeSummary ? { outcomeSummary: run.outcomeSummary } : {}),
    ...(run.outcomeNeeds ? { outcomeNeeds: run.outcomeNeeds } : {})
  }
  const mergedResult = {
    status: run.status,
    ok: !failed,
    durationMs,
    error: automationRunErrorText(run),
    outputPreview: startOfReply(outputText),
    ...outcomeFields,
    ...fenced,
    ...explicit
  }
  return {
    type: failed ? ('automation.failed' as const) : ('automation.completed' as const),
    source: `automation:${run.automationId}`,
    subject: run.automationId,
    actorBotId: automation?.bot?.botId,
    payload: {
      automationId: run.automationId,
      automationName: automation?.name ?? run.automationId,
      runId: run.id,
      status: run.status,
      chatSessionId: run.chatSessionId ?? null,
      ...outcomeFields,
      ...(failed ? failedTaskFacts(runtime, automation, run) : {})
    },
    result: mergedResult
  }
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

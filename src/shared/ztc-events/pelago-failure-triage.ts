// The ready-made rule that asks one employee to look when something fails, and how it recognizes its own failures.
import type { ZtcEventEnvelope, ZtcEventRule } from './ztc-event-types'

export const FAILURE_TRIAGE_RULE_ID = 'pelago-playbook-failure-triage'

/** One cause (a model service that is down, say) fails many chats and tasks; the triage employee hears of it once. */
export const FAILURE_TRIAGE_COOLDOWN_MS = 10 * 60_000

export type FailureTriageWording = {
  name: string
  description: string
  routeName: string
  prompt: string
}

export type FailureTriageRuleInput = Pick<
  ZtcEventRule,
  'id' | 'name' | 'description' | 'eventTypes' | 'matchMode' | 'maxDepth' | 'cooldownMs' | 'routes'
>

export function failureTriageRule(
  triageBotId: string,
  wording: FailureTriageWording
): FailureTriageRuleInput {
  return {
    id: FAILURE_TRIAGE_RULE_ID,
    name: wording.name,
    description: wording.description,
    eventTypes: ['automation.failed', 'worker.failed', 'bot.turn.failed'],
    matchMode: 'first',
    maxDepth: 4,
    cooldownMs: FAILURE_TRIAGE_COOLDOWN_MS,
    routes: [
      {
        id: 'triage-failure',
        name: wording.routeName,
        // A failed delegation, routine, occasional transient user-chat drop, or non-failure
        // automation outcome (needs_owner / nothing_to_do) is already handled, and nobody looks
        // into their own failed turn (with the model service down that would loop).
        when: {
          all: [
            { path: 'payload.delegationHandled', op: '!exists' },
            { path: 'payload.automationHandled', op: '!exists' },
            { path: 'payload.transientHandled', op: '!exists' },
            { path: 'payload.outcome', op: 'not_in', value: ['needs_owner', 'nothing_to_do'] },
            { path: 'payload.botId', op: '!=', value: triageBotId }
          ]
        },
        action: { kind: 'wake_bot', botId: triageBotId, promptTemplate: wording.prompt }
      }
    ]
  }
}

/**
 * True when the employee this rule wakes caused the failure themselves. The rule's own condition names whoever was
 * chosen first, so this also holds after the owner picks somebody else.
 */
export function isTriageOwnFailure(
  rule: Pick<ZtcEventRule, 'id' | 'routes'>,
  event: Pick<ZtcEventEnvelope, 'type' | 'actorBotId' | 'payload'>
): boolean {
  if (
    rule.id !== FAILURE_TRIAGE_RULE_ID ||
    (event.type !== 'bot.turn.failed' && event.type !== 'worker.failed')
  ) {
    return false
  }
  const failedBotId = event.actorBotId ?? event.payload.botId
  return rule.routes.some(
    ({ action }) => action.kind === 'wake_bot' && action.botId === failedBotId
  )
}

/** What the failure says went wrong, without the ids, times and counts that differ each time; null when unsaid. */
export function failureCause(
  event: Pick<ZtcEventEnvelope, 'payload' | 'result'>
): string | null {
  const text = [event.result.error, event.result.reason, event.payload.reason, event.result.summary].find(
    (value): value is string => typeof value === 'string' && value.trim() !== ''
  )
  return text
    ? text
        .slice(0, 500)
        .toLowerCase()
        .replace(/[\w.:-]*\d[\w.:-]*/g, '#')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 200)
    : null
}

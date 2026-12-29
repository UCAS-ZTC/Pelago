// What `event rules` and `event emit` print, and the wait they read: a rule's cooldown in plain seconds.
import type {
  ZtcEventDispatchRecord,
  ZtcEventEnvelope,
  ZtcEventRule
} from '../../shared/ztc-events/ztc-event-types'
import { getPresentStringFlag } from '../arguments/flags'
import { RuntimeClientError } from '../runtime/connection/types'

const MAX_COOLDOWN_SECONDS = 86_400

export type SavedEventRuleAnswer = {
  rule: ZtcEventRule | null
  pendingApproval?: boolean
  proposal?: { proposalId: string }
  /** The wait the rule gets once approved; an older host sends none. */
  cooldownMs?: number
  warnings?: string[]
}

/** `--cooldown <seconds>` in milliseconds; undefined when it is not given. */
export function readCooldownFlag(flags: Map<string, string | boolean>): number | undefined {
  const raw = getPresentStringFlag(flags, 'cooldown')?.trim()
  if (raw === undefined) {
    return undefined
  }
  const seconds = raw === '' ? Number.NaN : Number(raw)
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > MAX_COOLDOWN_SECONDS) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--cooldown must be a number of seconds from 0 (no wait) to ${MAX_COOLDOWN_SECONDS}`
    )
  }
  return Math.round(seconds * 1_000)
}

function waitWords(cooldownMs: number): string {
  return cooldownMs > 0
    ? `It waits ${cooldownMs / 1_000} s before it runs again for the same subject; events in between are only recorded.`
    : 'It has no wait: every matching event runs it.'
}

export function formatSavedEventRule(answer: SavedEventRuleAnswer): string {
  const { rule, pendingApproval, proposal, warnings } = answer
  const cooldownMs = pendingApproval ? answer.cooldownMs : rule?.cooldownMs
  const saved = pendingApproval
    ? `Queued event rule change for owner approval (${proposal?.proposalId ?? 'pending'}).`
    : `Saved event rule "${rule?.name ?? 'rule'}" (${rule?.id ?? ''}).`
  const head = cooldownMs === undefined ? saved : `${saved} ${waitWords(cooldownMs)}`
  return warnings && warnings.length > 0
    ? [head, ...warnings.map((warning) => `Note: ${warning}`)].join('\n')
    : head
}

export function formatEventRuleList({ rules }: { rules: readonly ZtcEventRule[] }): string {
  return rules.length === 0
    ? 'No event rules configured.'
    : rules
        .map(
          (r) =>
            `${r.enabled ? '[ON] ' : '[OFF]'}${r.circuitBroken ? ' [TRIPPED]' : ''} ${r.id} \u2014 ${r.name} (${r.eventTypes.join(', ')}) [${r.routes.length} routes, ${r.cooldownMs > 0 ? `waits ${r.cooldownMs / 1_000} s` : 'no wait'}]`
        )
        .join('\n')
}

/** A rule that held back is named with its reason, so an event nobody acted on is not taken for a delivered one. */
export function formatEmittedEvent({
  event,
  dispatches
}: {
  event: ZtcEventEnvelope
  dispatches: readonly ZtcEventDispatchRecord[]
}): string {
  const skipped = dispatches.filter(({ status }) => status === 'skipped')
  return [
    `Emitted ${event.type} (${event.eventId}, correlation ${event.correlationId}) -> ${dispatches.length - skipped.length} dispatch(es)${skipped.length > 0 ? `, ${skipped.length} held back` : ''}.`,
    ...skipped.map(({ ruleName, summary }) => `Held back by "${ruleName}": ${summary ?? 'skipped'}`)
  ].join('\n')
}

// Local-trusted owner event source & pattern classifiers aligned 100% between runtime dispatch and UI guards.
import type { ZtcEventEnvelope } from './ztc-event-types'

/**
 * Classifies whether an event originates from a verified local owner-controlled source eligible for
 * explicit `allowTrustedTools` opt-in. External webhooks, bot/worker turns, and chained rule emits
 * ALWAYS return false (strict zero-trust isolation).
 */
export function isLocalTrustedOwnerEventSource(
  event: Pick<ZtcEventEnvelope, 'type' | 'source'>
): boolean {
  const src = event.source.trim()
  if (src === 'cli' || src === 'owner') {
    return true
  }
  if (event.type === 'card.action' && src.startsWith('card:')) {
    return true
  }
  if (event.type === 'local.git.changed' && src.startsWith('git:')) {
    return true
  }
  if (event.type === 'local.pr.checks_finished' && src.startsWith('pr:')) {
    return true
  }
  if (event.type.startsWith('automation.') && src.startsWith('automation:')) {
    return true
  }
  if (
    (event.type === 'local.webhook' || event.type.startsWith('local.webhook.')) &&
    src === 'local.webhook'
  ) {
    return true
  }
  return false
}

const VALID_TRUSTED_SUBTOPIC_RE = /^(?:\*|[a-z0-9_-]+(?:\.[a-z0-9_-]+)*(?:\.\*)?)$/

/** True when a rule's event-type pattern matches ONLY local-trusted owner sources (case-sensitive, aligned 100% with runtime). */
export function isLocalTrustedEventPattern(pattern: string): boolean {
  const p = pattern.trim()
  if (
    p === 'local.git.changed' ||
    p === 'local.pr.checks_finished' ||
    p === 'local.webhook' ||
    p === 'card.action'
  ) {
    return true
  }
  if (p.startsWith('local.webhook.')) {
    return VALID_TRUSTED_SUBTOPIC_RE.test(p.slice('local.webhook.'.length))
  }
  if (p.startsWith('automation.')) {
    return VALID_TRUSTED_SUBTOPIC_RE.test(p.slice('automation.'.length))
  }
  return false
}

const SYSTEM_UNTRUSTED_PREFIXES = [
  'bot.',
  'worker.',
  'delegation.',
  'card.',
  'pipeline.',
  'proposal.',
  'audit.',
  'im.',
  'a2a.',
  'local.'
] as const

/** True if a custom bare topic (e.g. `training`, `deploy.*`) can be safely migrated into `local.webhook.<topic>`. */
export function isBareCustomWebhookTopic(pattern: string): boolean {
  const p = pattern.trim()
  if (!p || p === '*' || isLocalTrustedEventPattern(p)) {
    return false
  }
  const lower = p.toLowerCase()
  if (SYSTEM_UNTRUSTED_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return false
  }
  return VALID_TRUSTED_SUBTOPIC_RE.test(lower)
}

export function normalizeBareTopicToTrustedLocalWebhook(pattern: string): string {
  const trimmed = pattern.trim()
  return isBareCustomWebhookTopic(trimmed) ? `local.webhook.${trimmed.toLowerCase()}` : trimmed
}

/** Splits rule event patterns into local-trusted vs untrusted (and identifies bare custom webhook topics). */
export function classifyEventTypesTrust(eventTypes: readonly string[]): {
  allTrusted: boolean
  anyTrusted: boolean
  trustedPatterns: string[]
  untrustedPatterns: string[]
  migratableBareTopics: string[]
} {
  const trustedPatterns: string[] = []
  const untrustedPatterns: string[] = []
  const migratableBareTopics: string[] = []
  for (const raw of eventTypes) {
    const p = raw.trim()
    if (!p) {
      continue
    }
    if (isLocalTrustedEventPattern(p)) {
      trustedPatterns.push(p)
    } else {
      untrustedPatterns.push(p)
      if (isBareCustomWebhookTopic(p)) {
        migratableBareTopics.push(p)
      }
    }
  }
  return {
    allTrusted: trustedPatterns.length > 0 && untrustedPatterns.length === 0,
    anyTrusted: trustedPatterns.length > 0,
    trustedPatterns,
    untrustedPatterns,
    migratableBareTopics
  }
}

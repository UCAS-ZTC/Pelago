// Shared domain types and constants for the ZTC Result-Driven Event Engine.
export const ZTC_BUILT_IN_EVENT_TYPES = [
  'automation.completed',
  'automation.failed',
  'worker.done',
  'worker.failed',
  'bot.turn.completed',
  'bot.turn.failed',
  'bot.item.changed',
  'card.action',
  'bot.custom',
  'delegation.assigned',
  'delegation.reported',
  'delegation.failed',
  'delegation.escalated',
  'delegation.rejected',
  'delegation.stalled',
  'delegation.accepted',
  'delegation.canceled',
  'delegation.batch.completed',
  'local.git.changed',
  'local.pr.checks_finished',
  'local.webhook',
  'pipeline.run.started',
  'pipeline.run.completed',
  'pipeline.run.failed',
  'pipeline.run.paused',
  'pipeline.run.canceled',
  'pipeline.step.completed',
  'pipeline.gate.failed'
] as const

export type ZtcBuiltInEventType = (typeof ZTC_BUILT_IN_EVENT_TYPES)[number]

export const ZTC_EVENT_HARD_MAX_DEPTH = 12
export const ZTC_EVENT_DEFAULT_MAX_DEPTH = 6
export const ZTC_EVENT_CIRCUIT_BREAKER_THRESHOLD = 3

export const ZTC_EVENT_PREDICATE_OPS = [
  '=',
  '!=',
  'in',
  'not_in',
  'contains',
  'startsWith',
  'matches',
  '>',
  '>=',
  '<',
  '<=',
  'exists',
  '!exists'
] as const

export type ZtcEventPredicateOp = (typeof ZTC_EVENT_PREDICATE_OPS)[number]

export type ZtcEventConditionLeaf = {
  path: string
  op: ZtcEventPredicateOp
  value?: unknown
}

export type ZtcEventConditionGroup =
  | {
      all: (
        | ZtcEventConditionLeaf
        | { all?: ZtcEventConditionLeaf[]; any?: ZtcEventConditionLeaf[] }
      )[]
    }
  | {
      any: (
        | ZtcEventConditionLeaf
        | { all?: ZtcEventConditionLeaf[]; any?: ZtcEventConditionLeaf[] }
      )[]
    }

export type ZtcEventCondition = ZtcEventConditionLeaf | ZtcEventConditionGroup

export type ZtcEventRouteAction =
  | {
      kind: 'wake_bot'
      botId: string
      promptTemplate: string
      target?: 'chat' | 'new_chat'
    }
  | {
      kind: 'patch_card'
      cardId: string
      ownerBotId?: string
      shared?: boolean
      blockId?: string
      seriesId: string
      seriesName?: string
      xTemplate: string
      yPath: string
      statusTemplate?: string
      subtitleTemplate?: string
      detailTitleTemplate?: string
      detailMarkdownTemplate?: string
      maxPoints?: number
    }
  | {
      kind: 'upsert_card'
      cardId: string
      ownerBotId?: string
      shared?: boolean
      titleTemplate: string
      subtitleTemplate?: string
      statusTemplate?: string
      markdownTemplate: string
      tags?: string[]
    }
  | {
      kind: 'run_automation'
      automationId: string
    }
  | {
      kind: 'run_command'
      command: string
      cwd?: string
      worktreeId?: string
      timeoutMs?: number
      emitResultEventType?: string
    }
  | {
      kind: 'emit_event'
      eventType: string
      subjectTemplate?: string
      payloadTemplate?: Record<string, unknown>
    }
  | {
      kind: 'notify_im'
      target: 'owner_dm'
      channels?: ('feishu' | 'telegram')[]
      titleTemplate?: string
      messageTemplate: string
      severity?: 'info' | 'warning' | 'critical'
    }
  | {
      kind: 'run_pipeline'
      pipelineId: string
      inputTemplate?: Record<string, unknown>
      worktreeId?: string
      /** Explicit owner-only opt-in allowing local-trusted events (repo watch, owner automation, local loopback) to run tool-enabled pipelines. */
      allowTrustedTools?: boolean
    }

export type ZtcEventRoute = {
  id: string
  name: string
  when?: ZtcEventCondition
  action: ZtcEventRouteAction
}

export type ZtcEventRule = {
  id: string
  name: string
  description?: string
  enabled: boolean
  eventTypes: string[]
  matchMode: 'all' | 'first'
  maxDepth: number
  cooldownMs: number
  routes: ZtcEventRoute[]
  failureCount: number
  circuitBroken: boolean
  trippedAt?: number | null
  createdAt: number
  updatedAt: number
}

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

/** True when a rule's event-type pattern can match a local-trusted owner source (used for UI affordances). */
export function isLocalTrustedEventPattern(pattern: string): boolean {
  const p = pattern.trim().toLowerCase()
  return (
    p === 'local.git.changed' ||
    p === 'local.pr.checks_finished' ||
    p === 'local.webhook' ||
    p === 'local.*' ||
    p === 'card.action' ||
    p.startsWith('automation.')
  )
}

export type ZtcEventEnvelope = {
  eventId: string
  type: string
  source: string
  occurredAt: number
  correlationId: string
  parentEventId?: string
  rootKey: string
  depth: number
  actorBotId?: string
  subject?: string
  payload: Record<string, unknown>
  result: Record<string, unknown>
}

export type ZtcEventDispatchStatus = 'ok' | 'failed' | 'skipped'

export type ZtcEventDispatchRecord = {
  dispatchId: string
  eventId: string
  correlationId: string
  ruleId: string
  ruleName: string
  routeId: string
  routeName: string
  actionKind: ZtcEventRouteAction['kind'] | 'guard'
  status: ZtcEventDispatchStatus
  summary?: string
  error?: string
  metadata?: Record<string, unknown>
  startedAt: number
  finishedAt: number
}

export type ZtcEventTrace = {
  correlationId: string
  events: ZtcEventEnvelope[]
  dispatches: ZtcEventDispatchRecord[]
}

export type ZtcLocalWebhookStatus = {
  enabled: boolean
  listening: boolean
  host: string
  port: number | null
  url: string | null
  tokenPreview: string | null
  token?: string
}

// Shared domain types and constants for the ZTC Result-Driven Event Engine.
export const ZTC_BUILT_IN_EVENT_TYPES = [
  'automation.completed',
  'automation.failed',
  'automation.missed',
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
/** The wait of a new rule that names none, so a busy event does not start an employee again and again. */
export const ZTC_EVENT_DEFAULT_COOLDOWN_MS = 30_000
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
  createdByBotId?: string | null
  createdAt: number
  updatedAt: number
}

export {
  classifyEventTypesTrust,
  isBareCustomWebhookTopic,
  isLocalTrustedEventPattern,
  isLocalTrustedOwnerEventSource,
  normalizeBareTopicToTrustedLocalWebhook
} from './ztc-event-trust-patterns'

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

/** When each rule last did something, by rule id; a rule missing here has not in the kept history. */
export type ZtcEventRuleLastRuns = Record<string, { at: number; ok: boolean; error?: string }>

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

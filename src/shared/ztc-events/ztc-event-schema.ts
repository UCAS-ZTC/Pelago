// Lazy Zod schemas and RPC parameter contracts for the ZTC Result-Driven Event Engine.
import * as z from 'zod'
import { OptionalString } from '../rpc-contract/rpc-param-primitives'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { pelagoBotCallerFields } from '../ztc-bots/pelago-governance-contract'
import { ZTC_EVENT_HARD_MAX_DEPTH, ZTC_EVENT_PREDICATE_OPS } from './ztc-event-types'

export * from './ztc-event-types'

const EventTypePattern = /^[a-z0-9][a-z0-9._:*-]{0,119}$/i
const RuleIdPattern = /^[a-z0-9][a-z0-9._:-]{0,79}$/i

function buildLeafConditionSchema() {
  return z.strictObject({
    path: z.string().trim().min(1).max(160),
    op: z.enum(ZTC_EVENT_PREDICATE_OPS),
    value: z.unknown().optional()
  })
}

export function buildZtcConditionSchema() {
  const leaf = buildLeafConditionSchema()
  const nestedGroup = z.union([
    z.strictObject({ all: z.array(leaf).min(1).max(20) }),
    z.strictObject({ any: z.array(leaf).min(1).max(20) })
  ])
  const item = z.union([leaf, nestedGroup])
  return z.union([
    leaf,
    z.strictObject({ all: z.array(item).min(1).max(20) }),
    z.strictObject({ any: z.array(item).min(1).max(20) })
  ])
}

const buildConditionSchema = buildZtcConditionSchema

function buildActionSchema() {
  return z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('wake_bot'),
      botId: z.string().trim().min(1).max(120),
      promptTemplate: z.string().trim().min(1).max(8_000),
      target: z.enum(['chat', 'new_chat']).optional()
    }),
    z.strictObject({
      kind: z.literal('patch_card'),
      cardId: z.string().trim().min(1).max(80),
      ownerBotId: z.string().trim().min(1).max(120).optional(),
      shared: z.boolean().optional(),
      blockId: z.string().trim().min(1).max(64).optional(),
      seriesId: z.string().trim().min(1).max(64),
      seriesName: z.string().trim().min(1).max(80).optional(),
      xTemplate: z.string().trim().min(1).max(160),
      yPath: z.string().trim().min(1).max(160),
      statusTemplate: z.string().max(40).optional(),
      subtitleTemplate: z.string().max(240).optional(),
      detailTitleTemplate: z.string().max(160).optional(),
      detailMarkdownTemplate: z.string().max(4_000).optional(),
      maxPoints: z.number().int().min(2).max(300).optional()
    }),
    z.strictObject({
      kind: z.literal('upsert_card'),
      cardId: z.string().trim().min(1).max(80),
      ownerBotId: z.string().trim().min(1).max(120).optional(),
      shared: z.boolean().optional(),
      titleTemplate: z.string().trim().min(1).max(160),
      subtitleTemplate: z.string().max(240).optional(),
      statusTemplate: z.string().max(40).optional(),
      markdownTemplate: z.string().max(20_000),
      tags: z.array(z.string().trim().min(1).max(40)).max(12).optional()
    }),
    z.strictObject({
      kind: z.literal('run_automation'),
      automationId: z.string().trim().min(1).max(120)
    }),
    z.strictObject({
      kind: z.literal('run_command'),
      command: z.string().trim().min(1).max(2_000),
      cwd: z.string().max(500).optional(),
      worktreeId: z.string().trim().min(1).max(200).optional(),
      timeoutMs: z.number().int().min(500).max(120_000).optional(),
      emitResultEventType: z.string().trim().regex(EventTypePattern).optional()
    }),
    z.strictObject({
      kind: z.literal('emit_event'),
      eventType: z.string().trim().regex(EventTypePattern),
      subjectTemplate: z.string().max(240).optional(),
      payloadTemplate: z.record(z.string(), z.unknown()).optional()
    }),
    z.strictObject({
      kind: z.literal('notify_im'),
      target: z.literal('owner_dm'),
      channels: z
        .array(z.enum(['feishu', 'telegram']))
        .min(1)
        .max(2)
        .optional(),
      titleTemplate: z.string().max(160).optional(),
      messageTemplate: z.string().trim().min(1).max(4_000),
      severity: z.enum(['info', 'warning', 'critical']).optional()
    }),
    z.strictObject({
      kind: z.literal('run_pipeline'),
      pipelineId: z.string().trim().min(1).max(80),
      inputTemplate: z.record(z.string(), z.unknown()).optional(),
      worktreeId: z.string().trim().min(1).max(200).optional(),
      allowTrustedTools: z.boolean().optional()
    })
  ])
}

export const ZtcEventRulesListParams = lazyZodSchema(() => z.object({}))

export const ZtcEventRuleUpsertParams = lazyZodSchema(() =>
  z.strictObject({
    id: z.string().trim().regex(RuleIdPattern).optional(),
    name: z.string().trim().min(1, 'Missing rule name').max(120),
    description: z.string().max(500).optional(),
    enabled: z.boolean().optional(),
    eventTypes: z.array(z.string().trim().regex(EventTypePattern)).min(1).max(20),
    matchMode: z.enum(['all', 'first']).optional(),
    maxDepth: z.number().int().min(1).max(ZTC_EVENT_HARD_MAX_DEPTH).optional(),
    cooldownMs: z.number().int().min(0).max(86_400_000).optional(),
    routes: z
      .array(
        z.strictObject({
          id: z.string().trim().min(1).max(64),
          name: z.string().trim().min(1).max(120),
          when: buildConditionSchema().optional(),
          action: buildActionSchema()
        })
      )
      .min(1)
      .max(20),
    ...pelagoBotCallerFields()
  })
)

export const ZtcEventRuleToggleParams = lazyZodSchema(() =>
  z.strictObject({
    id: z.string().trim().min(1).max(80),
    enabled: z.boolean(),
    resetCircuitBreaker: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const ZtcEventRuleDeleteParams = lazyZodSchema(() =>
  z.strictObject({
    id: z.string().trim().min(1).max(80),
    ...pelagoBotCallerFields()
  })
)

export const ZtcEventEmitParams = lazyZodSchema(() =>
  z.strictObject({
    type: z.string().trim().regex(EventTypePattern, 'Invalid event type'),
    source: OptionalString,
    subject: OptionalString,
    payload: z.record(z.string(), z.unknown()).optional(),
    result: z.record(z.string(), z.unknown()).optional(),
    correlationId: OptionalString,
    ...pelagoBotCallerFields()
  })
)

export const ZtcEventLogListParams = lazyZodSchema(() =>
  z.strictObject({
    type: OptionalString,
    correlationId: OptionalString,
    limit: z.number().int().min(1).max(200).optional()
  })
)

export const ZtcEventTraceGetParams = lazyZodSchema(() =>
  z.strictObject({
    correlationId: z.string().trim().min(1).max(120)
  })
)

export const ZtcEventReplayParams = lazyZodSchema(() =>
  z.strictObject({
    eventId: z.string().trim().min(1).max(120),
    ...pelagoBotCallerFields()
  })
)

export const ZtcBotReturnSetParams = lazyZodSchema(() =>
  z.strictObject({
    result: z.record(z.string(), z.unknown()),
    runId: OptionalString,
    ...pelagoBotCallerFields()
  })
)

export const ZtcEventWebhookStatusParams = lazyZodSchema(() =>
  z.strictObject({
    revealToken: z.boolean().optional()
  })
)

export const ZtcEventWebhookSetParams = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean(),
    port: z.number().int().min(0).max(65_535).optional(),
    rotateToken: z.boolean().optional()
  })
)

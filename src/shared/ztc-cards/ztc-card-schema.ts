// Lazy Zod schemas and RPC parameter contracts for Hark-style live dashboard cards.
import * as z from 'zod'
import { OptionalString } from '../rpc-contract/rpc-param-primitives'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { ZtcEvidenceRefSchema } from '../ztc-bots/pelago-verified-artifact-rpc-params'
import {
  ZTC_CARD_ID_PATTERN,
  ZTC_CARD_STATUSES,
  ZTC_CHART_COLOR_TOKENS,
  ZTC_CHART_TYPES
} from './ztc-card-types'

export * from './ztc-card-types'

function buildActionSchema() {
  return z.strictObject({
    id: z.string().trim().min(1).max(64),
    label: z.string().trim().min(1).max(80),
    variant: z.enum(['default', 'secondary', 'destructive', 'outline']).optional(),
    confirm: z.string().max(240).optional(),
    kind: z.enum([
      'emit_event',
      'ask_bot',
      'run_automation',
      'review_worktree',
      'delegation_decision'
    ]),
    eventType: z.string().trim().min(1).max(120).optional(),
    botId: z.string().trim().min(1).max(120).optional(),
    prompt: z.string().max(4_000).optional(),
    automationId: z.string().trim().min(1).max(120).optional(),
    worktreeId: z.string().trim().min(1).max(200).optional(),
    repoId: z.string().trim().min(1).max(200).optional(),
    branch: z.string().trim().min(1).max(200).optional(),
    baseRef: z.string().trim().min(1).max(200).optional(),
    delegationId: z.string().trim().min(1).max(120).optional(),
    decision: z.enum(['accept', 'reject']).optional(),
    payload: z.record(z.string(), z.unknown()).optional()
  })
}

function buildVisualBlockOptions<TExtra extends z.ZodRawShape>(extraItemShape: TExtra) {
  const cell = z.union([z.string().max(2_000), z.number(), z.boolean(), z.null()])
  const status = z.enum(ZTC_CARD_STATUSES)
  const column = z.strictObject({
    key: z.string().min(1).max(64),
    label: z.string().min(1).max(80),
    align: z.enum(['left', 'right']).optional(),
    sortable: z.boolean().optional()
  })
  return [
    z.strictObject({
      type: z.literal('markdown'),
      id: z.string().max(64).optional(),
      content: z.string().max(60_000)
    }),
    z.strictObject({
      type: z.literal('metrics'),
      id: z.string().max(64).optional(),
      items: z
        .array(
          z.strictObject({
            label: z.string().min(1).max(80),
            value: z.string().min(1).max(80),
            delta: z.string().max(40).optional(),
            trend: z.enum(['up', 'down', 'flat']).optional(),
            sparkline: z.array(z.number().finite()).max(60).optional(),
            ...extraItemShape
          })
        )
        .max(12)
    }),
    z.strictObject({
      type: z.literal('chart'),
      id: z.string().max(64).optional(),
      title: z.string().max(120).optional(),
      chartType: z.enum(ZTC_CHART_TYPES),
      height: z.number().int().min(100).max(520).optional(),
      xLabel: z.string().max(60).optional(),
      yLabel: z.string().max(60).optional(),
      unit: z.string().max(20).optional(),
      series: z
        .array(
          z.strictObject({
            id: z.string().min(1).max(64),
            name: z.string().min(1).max(80),
            colorToken: z.enum(ZTC_CHART_COLOR_TOKENS).optional(),
            points: z
              .array(
                z.strictObject({
                  x: z.string().min(1).max(80),
                  y: z.number().finite(),
                  label: z.string().max(120).optional(),
                  ...extraItemShape
                })
              )
              .max(300)
          })
        )
        .max(8)
    }),
    z.strictObject({
      type: z.literal('table'),
      id: z.string().max(64).optional(),
      title: z.string().max(120).optional(),
      columns: z.array(column).min(1).max(16),
      rows: z
        .array(
          z.strictObject({
            id: z.string().min(1).max(80),
            cells: z.record(z.string(), cell),
            badge: z.strictObject({ column: z.string().min(1).max(64), tone: status }).optional(),
            ...extraItemShape
          })
        )
        .max(300)
    }),
    z.strictObject({
      type: z.literal('progress'),
      id: z.string().max(64).optional(),
      items: z
        .array(
          z.strictObject({
            label: z.string().min(1).max(100),
            value: z.number().finite(),
            max: z.number().positive().finite().optional(),
            detail: z.string().max(160).optional(),
            status: status.optional(),
            ...extraItemShape
          })
        )
        .max(24)
    })
  ] as const
}

function buildEvidenceRefSchema() {
  return ZtcEvidenceRefSchema
}

function buildDrillDownSchema() {
  return z.strictObject({
    title: z.string().trim().min(1).max(160),
    subtitle: z.string().max(240).optional(),
    markdown: z.string().max(40_000).optional(),
    blocks: z
      .array(z.discriminatedUnion('type', buildVisualBlockOptions({})))
      .max(8)
      .optional(),
    links: z
      .array(
        z.strictObject({
          label: z.string().trim().min(1).max(80),
          kind: z.enum(['bot_item', 'automation', 'chat', 'url']),
          target: z.string().trim().min(1).max(500)
        })
      )
      .max(10)
      .optional(),
    actions: z.array(buildActionSchema()).max(8).optional(),
    evidence: buildEvidenceRefSchema().optional()
  })
}

export const ZtcDrillDownSchema = lazyZodSchema(buildDrillDownSchema)

function buildCardBlockSchema() {
  return z.discriminatedUnion('type', [
    ...buildVisualBlockOptions({ drillDown: buildDrillDownSchema().optional() }),
    z.strictObject({
      type: z.literal('live-tasks'),
      id: z.string().max(64).optional(),
      botId: z.string().max(120).optional(),
      limit: z.number().int().min(1).max(50).optional()
    }),
    z.strictObject({
      type: z.literal('live-routines'),
      id: z.string().max(64).optional(),
      botId: z.string().max(120).optional(),
      limit: z.number().int().min(1).max(50).optional()
    })
  ])
}

const CardIdSchema = () =>
  z.string().trim().regex(ZTC_CARD_ID_PATTERN, 'Card id must match [a-z0-9._:-] (1-80 chars)')

const SpanSchema = () => z.union([z.literal(1), z.literal(2), z.literal('full')])

export const ZtcCardsListParams = lazyZodSchema(() =>
  z.strictObject({
    botId: OptionalString,
    includeShared: z.boolean().optional(),
    tag: OptionalString
  })
)

export const ZtcCardGetParams = lazyZodSchema(() =>
  z.strictObject({
    cardId: CardIdSchema(),
    ownerBotId: OptionalString,
    shared: z.boolean().optional(),
    callerSessionId: OptionalString
  })
)

export const ZtcCardUpsertParams = lazyZodSchema(() =>
  z.strictObject({
    cardId: CardIdSchema(),
    ownerBotId: OptionalString,
    shared: z.boolean().optional(),
    title: z.string().trim().min(1, 'Missing card title').max(160),
    subtitle: z.string().max(240).nullable().optional(),
    status: z.enum(ZTC_CARD_STATUSES).optional(),
    span: SpanSchema().optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
    pinned: z.boolean().optional(),
    sortOrder: z.number().int().min(-1000).max(10_000).optional(),
    blocks: z.array(buildCardBlockSchema()).max(16),
    actions: z.array(buildActionSchema()).max(8).optional(),
    evidence: buildEvidenceRefSchema().nullable().optional(),
    expiresAt: z.number().int().positive().nullable().optional(),
    expectedVersion: z.number().int().positive().optional(),
    callerSessionId: OptionalString
  })
)

export const ZtcCardPatchPointParams = lazyZodSchema(() =>
  z.strictObject({
    cardId: CardIdSchema(),
    ownerBotId: OptionalString,
    shared: z.boolean().optional(),
    blockId: OptionalString,
    seriesId: z.string().trim().min(1).max(64),
    seriesName: z.string().trim().min(1).max(80).optional(),
    colorToken: z.enum(ZTC_CHART_COLOR_TOKENS).optional(),
    x: z.string().trim().min(1).max(80),
    y: z.number().finite(),
    label: z.string().max(120).optional(),
    drillDown: buildDrillDownSchema().optional(),
    status: z.enum(ZTC_CARD_STATUSES).optional(),
    subtitle: z.string().max(240).optional(),
    maxPoints: z.number().int().min(2).max(300).optional(),
    createChart: z.boolean().optional(),
    callerSessionId: OptionalString
  })
)

export const ZtcCardUpdateMetaParams = lazyZodSchema(() =>
  z.strictObject({
    cardId: CardIdSchema(),
    ownerBotId: z.string().trim().min(1).max(120),
    pinned: z.boolean().optional(),
    sortOrder: z.number().int().min(-1000).max(10_000).optional(),
    span: SpanSchema().optional()
  })
)

export const ZtcCardRemoveParams = lazyZodSchema(() =>
  z.strictObject({
    cardId: CardIdSchema(),
    ownerBotId: OptionalString,
    shared: z.boolean().optional(),
    callerSessionId: OptionalString
  })
)

export const ZtcCardExecuteActionParams = lazyZodSchema(() =>
  z.strictObject({
    cardId: CardIdSchema(),
    ownerBotId: z.string().trim().min(1).max(120),
    actionId: z.string().trim().min(1).max(64),
    context: z.record(z.string(), z.unknown()).optional()
  })
)

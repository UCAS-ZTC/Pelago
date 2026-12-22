// RPC methods for Hark-style live interactive bot dashboard cards (`bots.cards.*`).
import { isPelagoDigestCardId } from '../../../../shared/ztc-bots/pelago-operating-digest'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  ZtcCardExecuteActionParams,
  ZtcCardGetParams,
  ZtcCardPatchPointParams,
  ZtcCardRemoveParams,
  ZtcCardUpdateMetaParams,
  ZtcCardUpsertParams,
  ZtcCardsListParams,
  type ZtcCardAction,
  type ZtcCardRecord
} from '../../../../shared/ztc-cards/ztc-card-schema'
import { runtimeBotChats } from '../../../bots/bot-chat-session'
import { botOfCaller } from '../../../bots/bot-of-caller'
import { defineMethod, InvalidArgumentError } from '../core'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import type { OrcaRuntimeService } from '../../orca-runtime'

const RESERVED_CARD_EVENT_PREFIXES = [
  'local.',
  'automation.',
  'delegation.',
  'pipeline.',
  'worker.',
  'bot.turn.'
] as const

function assertBotCardActionsSafe(
  isAgent: boolean,
  actions?: readonly { kind: string; eventType?: string }[],
  blocks?: readonly {
    kind?: string
    series?: readonly {
      points?: readonly { drillDown?: { actions?: readonly { kind: string; eventType?: string }[] } }[]
    }[]
  }[]
): void {
  if (!isAgent) {
    return
  }
  const checkList = (list?: readonly { kind: string; eventType?: string }[]) => {
    for (const act of list ?? []) {
      if (act.kind === 'emit_event' && act.eventType) {
        const lower = act.eventType.trim().toLowerCase()
        if (RESERVED_CARD_EVENT_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
          throw new InvalidArgumentError(
            `Agent callers cannot bind card actions to reserved internal event type "${act.eventType}".`
          )
        }
      }
    }
  }
  checkList(actions)
  for (const block of blocks ?? []) {
    for (const s of block.series ?? []) {
      for (const p of s.points ?? []) {
        checkList(p.drillDown?.actions)
      }
    }
  }
}

function resolveBotBySelector(runtime: OrcaRuntimeService, selector: string) {
  const lower = selector.trim().toLowerCase()
  return (
    runtime.bots.list().find((entry) => entry.id === selector) ??
    runtime.bots.list().find((entry) => entry.name.trim().toLowerCase() === lower) ??
    null
  )
}

function resolveCardOwner(
  runtime: OrcaRuntimeService,
  params: { ownerBotId?: string; shared?: boolean; callerSessionId?: string },
  context: {
    pairedDeviceId?: string
    caller?: Parameters<typeof isAgentRpcCaller>[0]
  },
  options: { write?: boolean; allowOrphanOwner?: boolean } = {}
): { ownerBotId: string; callerBotId: string | null } {
  const callerBot = botOfCaller(runtime, params.callerSessionId, context.pairedDeviceId)
  const isAgent = Boolean(context.caller && isAgentRpcCaller(context.caller))
  let ownerBotId: string
  if (params.shared || params.ownerBotId === ZTC_CARD_SHARED_OWNER_ID) {
    ownerBotId = ZTC_CARD_SHARED_OWNER_ID
  } else if (params.ownerBotId) {
    const bot = resolveBotBySelector(runtime, params.ownerBotId)
    if (!bot) {
      if (!isAgent && options.allowOrphanOwner) {
        ownerBotId = params.ownerBotId
      } else {
        throw new InvalidArgumentError(`Bot not found: ${params.ownerBotId}`)
      }
    } else {
      ownerBotId = bot.id
    }
  } else {
    ownerBotId = callerBot?.id ?? ZTC_CARD_SHARED_OWNER_ID
  }
  if (
    options.write &&
    isAgent &&
    ownerBotId !== ZTC_CARD_SHARED_OWNER_ID &&
    ownerBotId !== callerBot?.id
  ) {
    throw new InvalidArgumentError(
      'Bots can only modify their own dashboard cards or shared cards.'
    )
  }
  return { ownerBotId, callerBotId: callerBot?.id ?? null }
}

function findCardAction(card: ZtcCardRecord, actionId: string): ZtcCardAction | null {
  const match = (list?: readonly ZtcCardAction[]) => list?.find((entry) => entry.id === actionId) ?? null
  const top = match(card.actions)
  if (top) { return top }
  for (const block of card.blocks) {
    if (block.type === 'metrics' || block.type === 'progress') {
      for (const item of block.items) { const hit = match(item.drillDown?.actions); if (hit) { return hit } }
    } else if (block.type === 'chart') {
      for (const s of block.series) {
        for (const p of s.points) { const hit = match(p.drillDown?.actions); if (hit) { return hit } }
      }
    } else if (block.type === 'table') {
      for (const row of block.rows) { const hit = match(row.drillDown?.actions); if (hit) { return hit } }
    }
  }
  return null
}

const RESERVED_DIRECTIVE_CARD_PREFIX = /^directive-/i

function assertBotMayMutateCardId(cardId: string, isAgent: boolean): void {
  if (!isAgent) { return }
  const trimmed = cardId.trim()
  if (RESERVED_DIRECTIVE_CARD_PREFIX.test(trimmed)) {
    throw new InvalidArgumentError('Card IDs starting with "directive-" are reserved for server-managed directive briefings.')
  }
  if (isPelagoDigestCardId(trimmed) !== null) {
    throw new InvalidArgumentError('Operating digest card IDs ("pelago-digest-*") are reserved for host-managed executive briefings.')
  }
}

export const ZTC_BOTS_CARDS_METHODS = [
  defineMethod({
    name: 'bots.cards.list',
    permission: 'workspace',
    params: ZtcCardsListParams,
    handler: async (params, context) => {
      const isAgent = Boolean(context.caller && isAgentRpcCaller(context.caller))
      const callerBot = isAgent
        ? botOfCaller(context.runtime, undefined, context.pairedDeviceId)
        : null
      const requestedOwnerBotId =
        params.botId && params.botId !== ZTC_CARD_SHARED_OWNER_ID
          ? (resolveBotBySelector(context.runtime, params.botId)?.id ?? params.botId)
          : params.botId
      if (isAgent) {
        if (
          requestedOwnerBotId &&
          requestedOwnerBotId !== ZTC_CARD_SHARED_OWNER_ID &&
          requestedOwnerBotId !== callerBot?.id
        ) {
          return { cards: [] }
        }
        const cards = await context.runtime.botCards.list({
          ownerBotId: requestedOwnerBotId ?? callerBot?.id ?? ZTC_CARD_SHARED_OWNER_ID,
          includeShared:
            requestedOwnerBotId === undefined ? params.includeShared !== false : params.includeShared,
          ...(params.tag ? { tag: params.tag } : {})
        })
        return { cards }
      }
      const cards = await context.runtime.botCards.list({
        ...(requestedOwnerBotId ? { ownerBotId: requestedOwnerBotId } : {}),
        ...(params.includeShared !== undefined ? { includeShared: params.includeShared } : {}),
        ...(params.tag ? { tag: params.tag } : {})
      })
      return { cards }
    }
  }),
  defineMethod({
    name: 'bots.cards.get',
    permission: 'workspace',
    params: ZtcCardGetParams,
    handler: async (params, context) => {
      const isAgent = Boolean(context.caller && isAgentRpcCaller(context.caller))
      const { ownerBotId, callerBotId } = resolveCardOwner(context.runtime, params, context, {
        allowOrphanOwner: true
      })
      if (isAgent && ownerBotId !== ZTC_CARD_SHARED_OWNER_ID && ownerBotId !== callerBotId) {
        return { card: null }
      }
      const card = await context.runtime.botCards.get(ownerBotId, params.cardId)
      return { card }
    }
  }),
  defineMethod({
    name: 'bots.cards.upsert',
    permission: 'workspace',
    params: ZtcCardUpsertParams,
    handler: async (params, context) => {
      const isAgent = Boolean(context.caller && isAgentRpcCaller(context.caller))
      assertBotMayMutateCardId(params.cardId, isAgent)
      assertBotCardActionsSafe(
        isAgent,
        params.actions,
        params.blocks as Parameters<typeof assertBotCardActionsSafe>[2]
      )
      const { ownerBotId, callerBotId } = resolveCardOwner(context.runtime, params, context, {
        write: true
      })
      const card = await context.runtime.botCards.upsert({
        cardId: params.cardId,
        ownerBotId,
        title: params.title,
        subtitle: params.subtitle,
        status: params.status,
        span: params.span,
        tags: params.tags,
        pinned: params.pinned,
        sortOrder: params.sortOrder,
        blocks: params.blocks,
        actions: params.actions,
        evidence: params.evidence,
        expiresAt: params.expiresAt,
        expectedVersion: params.expectedVersion,
        updatedByBotId: callerBotId
      })
      return { card }
    }
  }),
  defineMethod({
    name: 'bots.cards.patchPoint',
    permission: 'workspace',
    params: ZtcCardPatchPointParams,
    handler: async (params, context) => {
      const isAgent = Boolean(context.caller && isAgentRpcCaller(context.caller))
      assertBotMayMutateCardId(params.cardId, isAgent)
      assertBotCardActionsSafe(isAgent, params.drillDown?.actions)
      const { ownerBotId, callerBotId } = resolveCardOwner(context.runtime, params, context, {
        write: true
      })
      const card = await context.runtime.botCards.patchPoint({
        cardId: params.cardId,
        ownerBotId,
        blockId: params.blockId,
        seriesId: params.seriesId,
        seriesName: params.seriesName,
        colorToken: params.colorToken,
        x: params.x,
        y: params.y,
        label: params.label,
        drillDown: params.drillDown,
        status: params.status,
        subtitle: params.subtitle,
        maxPoints: params.maxPoints,
        updatedByBotId: callerBotId
      })
      return { card }
    }
  }),
  defineMethod({
    name: 'bots.cards.updateMeta',
    permission: 'workspace',
    params: ZtcCardUpdateMetaParams,
    handler: async (params, context) => {
      if (!context.caller || isAgentRpcCaller(context.caller)) {
        throw new InvalidArgumentError('Only the owner can pin or resize cards from the dashboard.')
      }
      const card = await context.runtime.botCards.updateMeta(params.ownerBotId, params.cardId, {
        pinned: params.pinned,
        sortOrder: params.sortOrder,
        span: params.span
      })
      if (!card) {
        throw new InvalidArgumentError(`Card not found: ${params.ownerBotId}/${params.cardId}`)
      }
      return { card }
    }
  }),
  defineMethod({
    name: 'bots.cards.remove',
    permission: 'workspace',
    params: ZtcCardRemoveParams,
    handler: async (params, context) => {
      const isAgent = Boolean(context.caller && isAgentRpcCaller(context.caller))
      assertBotMayMutateCardId(params.cardId, isAgent)
      const { ownerBotId } = resolveCardOwner(context.runtime, params, context, {
        write: true,
        allowOrphanOwner: true
      })
      const removed = await context.runtime.botCards.remove(ownerBotId, params.cardId)
      return { removed }
    }
  }),
  defineMethod({
    name: 'bots.cards.executeAction',
    permission: 'workspace',
    params: ZtcCardExecuteActionParams,
    handler: async (params, context) => {
      if (!context.caller || isAgentRpcCaller(context.caller)) {
        throw new InvalidArgumentError('Only the owner can trigger card UI actions.')
      }
      const card = await context.runtime.botCards.get(params.ownerBotId, params.cardId)
      if (!card) {
        throw new InvalidArgumentError(`Card not found: ${params.ownerBotId}/${params.cardId}`)
      }
      const action = findCardAction(card, params.actionId)
      if (!action) {
        throw new InvalidArgumentError(`Card action not found: ${params.actionId}`)
      }
      if (action.kind === 'ask_bot') {
        const selector =
          action.botId ??
          (card.ownerBotId !== ZTC_CARD_SHARED_OWNER_ID ? card.ownerBotId : undefined)
        const bot = selector ? resolveBotBySelector(context.runtime, selector) : null
        if (!bot) {
          throw new InvalidArgumentError(
            'Card action ask_bot requires a target botId or a bot-owned card.'
          )
        }
        const suffix = params.context
          ? `\n\nContext:\n\`\`\`json\n${JSON.stringify(params.context, null, 2)}\n\`\`\``
          : ''
        const text = `${action.prompt ?? `Follow up on card "${card.title}" (${action.label}).`}${suffix}`
        const delivered = await runtimeBotChats(context.runtime).sendToChat(
          bot.id,
          text,
          'card-answer'
        )
        return { executed: true, kind: action.kind, botId: bot.id, sessionId: delivered.sessionId }
      }
      if (action.kind === 'run_automation') {
        if (!action.automationId) {
          throw new InvalidArgumentError('Card action run_automation requires automationId.')
        }
        const run = await context.runtime.runAutomationNow(action.automationId)
        return { executed: true, kind: action.kind, automationId: action.automationId, run }
      }
      const emitted = await context.runtime.botCards.emitActionEvent({
        card,
        action,
        context: params.context
      })
      return {
        executed: true,
        kind: action.kind,
        eventType: action.eventType ?? 'card.action',
        ...emitted
      }
    }
  })
] as const

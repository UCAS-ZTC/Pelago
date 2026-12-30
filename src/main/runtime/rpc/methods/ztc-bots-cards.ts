// RPC methods for Hark-style live interactive bot dashboard cards (`bots.cards.*`).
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
import { collectActiveModelFabricVaultSecrets } from '../../../pelago-direct/pelago-direct-model-catalog'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertBotManagementOwner, assertNonBrowserNonPluginCaller } from './bots-caller-gates'
import {
  assertBotCardActionsSafe,
  assertBotMayMutateCardId,
  isBotCardAgentCaller,
  resolveBotBySelector,
  resolveCardOwner,
  scrubCardStrings
} from './ztc-bots-cards-security'

function findCardAction(card: ZtcCardRecord, actionId: string): ZtcCardAction | null {
  const top = card.actions.find((a) => a.id === actionId)
  if (top) {
    return top
  }
  for (const block of card.blocks) {
    if (block.type === 'metrics' || block.type === 'progress') {
      for (const item of block.items) {
        const hit = item.drillDown?.actions?.find((a) => a.id === actionId)
        if (hit) {
          return hit
        }
      }
    } else if (block.type === 'table') {
      for (const row of block.rows) {
        const hit = row.drillDown?.actions?.find((a) => a.id === actionId)
        if (hit) {
          return hit
        }
      }
    } else if (block.type === 'chart') {
      for (const s of block.series) {
        for (const p of s.points) {
          const hit = p.drillDown?.actions?.find((a) => a.id === actionId)
          if (hit) {
            return hit
          }
        }
      }
    }
  }
  return null
}

export const ZTC_BOTS_CARDS_METHODS = [
  defineMethod({
    name: 'bots.cards.list',
    permission: 'workspace',
    params: ZtcCardsListParams,
    handler: async (params, context) => {
      const isAgent = isBotCardAgentCaller(context)
      const { ownerBotId, callerBotId } = await resolveCardOwner(
        context.runtime,
        { ownerBotId: params.botId },
        context
      )
      const requestedOwnerBotId = params.botId ? ownerBotId : undefined
      if (isAgent) {
        if (
          requestedOwnerBotId &&
          requestedOwnerBotId !== ZTC_CARD_SHARED_OWNER_ID &&
          requestedOwnerBotId !== callerBotId
        ) {
          return { cards: [] }
        }
        const scopedOwner = requestedOwnerBotId ?? callerBotId ?? ZTC_CARD_SHARED_OWNER_ID
        const cards = await context.runtime.botCards.list({
          ownerBotId: scopedOwner,
          includeShared: params.includeShared ?? true,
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
      const isAgent = isBotCardAgentCaller(context)
      const { ownerBotId, callerBotId } = await resolveCardOwner(
        context.runtime,
        params,
        context,
        { allowOrphanOwner: true }
      )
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
      assertNonBrowserNonPluginCaller(
        context,
        'Only the owner or a verified bot session can modify dashboard cards.'
      )
      const isAgent = isBotCardAgentCaller(context)
      if (isAgent && params.pinned !== undefined) {
        throw new InvalidArgumentError('Only the owner can pin or unpin dashboard cards.')
      }
      assertBotMayMutateCardId(params.cardId, isAgent)
      assertBotCardActionsSafe(isAgent, params.actions, params.blocks)
      const { ownerBotId, callerBotId } = await resolveCardOwner(
        context.runtime,
        params,
        context,
        { write: true }
      )
      const secrets = isAgent ? await collectActiveModelFabricVaultSecrets().catch(() => []) : []
      const card = await context.runtime.botCards.upsert({
        cardId: params.cardId,
        ownerBotId,
        title: scrubCardStrings(params.title, secrets),
        subtitle: scrubCardStrings(params.subtitle, secrets),
        status: params.status,
        span: params.span,
        tags: scrubCardStrings(params.tags, secrets),
        pinned: params.pinned,
        sortOrder: params.sortOrder,
        blocks: scrubCardStrings(params.blocks, secrets),
        actions: scrubCardStrings(params.actions, secrets),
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
      assertNonBrowserNonPluginCaller(
        context,
        'Only the owner or a verified bot session can modify dashboard cards.'
      )
      const isAgent = isBotCardAgentCaller(context)
      assertBotMayMutateCardId(params.cardId, isAgent)
      assertBotCardActionsSafe(isAgent, params.drillDown?.actions)
      const { ownerBotId, callerBotId } = await resolveCardOwner(
        context.runtime,
        params,
        context,
        { write: true }
      )
      const secrets = isAgent ? await collectActiveModelFabricVaultSecrets().catch(() => []) : []
      const card = await context.runtime.botCards.patchPoint({
        cardId: params.cardId,
        ownerBotId,
        blockId: params.blockId,
        seriesId: params.seriesId,
        seriesName: scrubCardStrings(params.seriesName, secrets),
        colorToken: params.colorToken,
        x: scrubCardStrings(params.x, secrets),
        y: params.y,
        label: scrubCardStrings(params.label, secrets),
        drillDown: scrubCardStrings(params.drillDown, secrets),
        status: params.status,
        subtitle: scrubCardStrings(params.subtitle, secrets),
        maxPoints: params.maxPoints,
        createChart: params.createChart,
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
      assertBotManagementOwner(context, 'Only the owner can pin or resize cards from the dashboard.')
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
      assertNonBrowserNonPluginCaller(
        context,
        'Only the owner or a verified bot session can modify dashboard cards.'
      )
      const isAgent = isBotCardAgentCaller(context)
      assertBotMayMutateCardId(params.cardId, isAgent)
      const { ownerBotId } = await resolveCardOwner(context.runtime, params, context, {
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
      assertBotManagementOwner(context, 'Only the owner can trigger card UI actions.')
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

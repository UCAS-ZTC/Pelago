// Hook inside `sendToBot` connecting `orchestration.send --to bot:X --type handoff` to `evaluateTeammateHandoff`.
import { isBotGroupMemberSession } from '../../../../../../shared/bots/bot-group'
import { turnActsForOwner } from '../../../../../bots/bot-request-asker'
import {
  botNotFound,
  botRequestRefusal
} from '../../../../../bots/bot-request-policy'
import {
  buildHandoffDelegationReceipt,
  evaluateTeammateHandoff
} from '../../../../../bots/pelago-org/pelago-handoff-delegation'
import { callsPelagoTools } from '../../../../../bots/ztc-shared/pelago-calls-tools'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import type { RpcContext } from '../../../core'
import { statusNoteInstead } from './bot-status-note'
import { refuse, toOtherChat, type ActingSender, type ReceivingBot } from './bot-recipient'

export type SendToBotHandoffOptions = {
  /** Set when `teammate_send` already ran `evaluateTeammateHandoff` before delegating to `sendToBot`. */
  skipHandoffPromotion?: boolean
  peerHandoffNote?: string
}

export type BotHandoffHookResult =
  | { kind: 'handled'; result: { receipt: unknown; nudge: () => void } }
  | { kind: 'mail'; receiving: ReceivingBot }

export async function resolvePreRequestBotHandling(
  context: RpcContext,
  mail: {
    params: { type?: string; subject: string; body?: string; item?: string }
    to: string
    newChat?: boolean
    messageId?: string
    holdNudge?: boolean
    images?: readonly string[]
    pairedSender?: unknown
    pairedDevice?: boolean
    skipHandoffPromotion?: boolean
    peerHandoffNote?: string
  },
  acting: ActingSender,
  receiving: ReceivingBot
): Promise<BotHandoffHookResult> {
  const note = await statusNoteInstead(context, mail, acting, receiving)
  if (note) {
    return { kind: 'handled', result: note }
  }
  return resolveBotHandoffHandling(context, mail, acting, receiving)
}

/** Promotes superior->subordinate handoffs into formal delegations/rework or annotates peer handoffs. */
export async function resolveBotHandoffHandling(
  context: RpcContext,
  mail: {
    params: { type?: string; subject: string; body?: string; item?: string }
    to: string
    newChat?: boolean
    messageId?: string
    holdNudge?: boolean
    pairedSender?: unknown
    pairedDevice?: boolean
    skipHandoffPromotion?: boolean
    peerHandoffNote?: string
  },
  acting: ActingSender,
  receiving: ReceivingBot
): Promise<BotHandoffHookResult> {
  if (mail.skipHandoffPromotion) {
    return {
      kind: 'mail',
      receiving: mail.peerHandoffNote
        ? { ...receiving, peerHandoffNote: mail.peerHandoffNote }
        : receiving
    }
  }
  if (
    mail.params.type !== 'handoff' ||
    mail.newChat === true ||
    mail.messageId !== undefined ||
    mail.holdNudge === true ||
    mail.params.item !== undefined ||
    receiving.via !== 'alias' ||
    Boolean(mail.pairedSender) ||
    mail.pairedDevice === true ||
    acting.worker !== undefined ||
    !acting.bot ||
    isBotGroupMemberSession(acting.sessionId) ||
    mail.to.includes('bot-group-member-')
  ) {
    return { kind: 'mail', receiving }
  }

  const { runtime } = context
  const liveBots = runtime.bots.list()
  const target = liveBots.find((entry) => entry.id === receiving.bot.id)
  const refusal = target
    ? botRequestRefusal({
        enabled: runtime.bots.enabled(),
        target,
        senderBotId: acting.bot.id,
        toOtherChat: toOtherChat(receiving, acting.sessionId),
        type: 'handoff',
        fromWorker: false
      })
    : botNotFound(receiving.bot.name, liveBots)
  if (refusal || !target) {
    return refuse(refusal ?? botNotFound(receiving.bot.name, liveBots))
  }

  let evaluated: Awaited<ReturnType<typeof evaluateTeammateHandoff>>
  try {
    evaluated = await evaluateTeammateHandoff({
      runtime,
      senderBot: acting.bot,
      senderSessionId: acting.sessionId,
      senderActsForOwner: turnActsForOwner(acting.turn),
      targetBot: target,
      subject: mail.params.subject,
      body: mail.params.body,
      useNativeCollabTools: callsPelagoTools(acting.bot.agent, acting.sessionId)
    })
  } catch (error) {
    if (error instanceof OrchestrationError) {
      throw error
    }
    throw new OrchestrationError(
      'invalid_argument',
      error instanceof Error ? error.message : String(error)
    )
  }

  if (evaluated.kind === 'peer_mail') {
    return {
      kind: 'mail',
      receiving: evaluated.peerNote
        ? { ...receiving, peerHandoffNote: evaluated.peerNote }
        : receiving
    }
  }

  const receipt = buildHandoffDelegationReceipt(evaluated.outcome)
  context.recordMutationReceipt?.(receipt)
  return { kind: 'handled', result: { receipt, nudge: () => {} } }
}

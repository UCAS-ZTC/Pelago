// The chat a colleague's request goes to: the one it names, else the bot's Home Chat, and a chat of its own while that
// one waits for a person.
import { isBotGroupMemberSession } from '../../../../../../shared/bots/bot-group'
import { chatWaitsForPerson } from '../../../../../bots/bot-chat-waits-for-person'
import { heldChatSentNext, type HeldChat } from '../../../../../bots/bot-held-chat-request'
import type { BotRequestRecord } from '../../../../../bots/bot-request-view'
import type { BotRequestAdmission } from '../../../../orchestration/db/bot-requests/bot-request-store'
import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import type { ReceivingBot } from './bot-recipient'
import { exposeMessage } from './mailbox-message-receipt'

export async function receivingChat(
  runtime: OrcaRuntimeService,
  found: ReceivingBot,
  mail: { newChat?: boolean; params: { type?: string } },
  callerSessionId: string | undefined
): Promise<ReceivingBot> {
  if (mail.newChat) {
    return { ...found, newChat: true }
  }
  const mayOpenOne =
    found.via === 'alias' &&
    (mail.params.type === 'handoff' || mail.params.type === 'question') &&
    !isBotGroupMemberSession(callerSessionId)
  return mayOpenOne && (await chatWaitsForPerson(runtime, found.bot.chatSessionId))
    ? { ...found, newChat: true, homeWaits: true }
    : found
}

/** What the sender does next, after the word that its request waits for nobody. */
export function sentNext(
  { homeWaits, bot, peerHandoffNote }: ReceivingBot,
  record: BotRequestRecord,
  held: HeldChat | null | undefined
): string {
  const opened = homeWaits
    ? `${bot.name}'s Home chat waits for a person's answer, so this opened a chat of its own there and starts now. `
    : ''
  const peerNote = peerHandoffNote ? ` ${peerHandoffNote}` : ''
  return `${opened}${heldChatSentNext(record, held)}${peerNote}`
}

export function blockedBotRequestReceipt(
  db: OrchestrationDb,
  targetName: string,
  blocked: Exclude<BotRequestAdmission, { kind: 'sent' }>
): { sent: false; receipt: unknown } {
  const earlier = db.getMessageById(blocked.messageId)
  return {
    sent: false,
    receipt: {
      ...(earlier ? { message: exposeMessage(earlier) } : {}),
      duplicate: true,
      next: `${targetName} already has this request, so no second message was sent.`
    }
  }
}

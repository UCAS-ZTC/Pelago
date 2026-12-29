// The chat a colleague's request goes to: the one it names, else the bot's Home Chat, and a chat of its own while that
// one waits for a person.
import { isBotGroupMemberSession } from '../../../../../../shared/bots/bot-group'
import { chatWaitsForPerson } from '../../../../../bots/bot-chat-waits-for-person'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import type { ReceivingBot } from './bot-recipient'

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

/** Told to the sender ahead of the usual next step. */
export function homeWaitsWords({ homeWaits, bot }: ReceivingBot): string {
  return homeWaits
    ? `${bot.name}'s Home chat waits for a person's answer, so this opened a chat of its own there and starts now. `
    : ''
}

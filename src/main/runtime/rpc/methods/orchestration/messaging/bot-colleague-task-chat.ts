// A colleague named by name who works on the same order is written to in the chat where they do.
import { isOrcaSessionId } from '../../../../../../shared/agent-session/identity/orca-session-address'
import { isBotGroupMemberSession } from '../../../../../../shared/bots/bot-group'
import { botOfSession } from '../../../../../bots/bot-session-tabs'
import { taskChatOfColleague } from '../../../../../bots/pelago-org/pelago-colleague-task-chat'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import { receivingBot, type ReceivingBot } from './bot-recipient'
import { sessionAddress } from './bot-request-conversation'

export async function colleagueAtSameTask(
  runtime: OrcaRuntimeService,
  receiving: ReceivingBot,
  /** `--chat new`, an item's chat and mail from elsewhere chose their chat already. */
  mail: { newChat?: boolean; pairedSender?: unknown; messageId?: string; params: { item?: string } },
  callerSessionId: string | undefined
): Promise<{ to: string; receiving: ReceivingBot } | null> {
  const { bot, via, peerHandoffNote } = receiving
  const sender = callerSessionId ? botOfSession(runtime.bots, callerSessionId) : null
  if (
    !callerSessionId ||
    !sender ||
    sender.id === bot.id ||
    via !== 'alias' ||
    mail.newChat ||
    mail.pairedSender ||
    mail.messageId ||
    mail.params.item !== undefined ||
    isBotGroupMemberSession(callerSessionId)
  ) {
    return null
  }
  try {
    const chat = await taskChatOfColleague(
      runtime.pelagoOrg.store(),
      { botId: sender.id, sessionId: callerSessionId },
      bot
    )
    if (!chat || !isOrcaSessionId(chat)) {
      return null
    }
    const to = sessionAddress(chat)
    // A chat that is gone takes no mail; then their own chat gets it, as before.
    const there = await receivingBot(runtime, { kind: 'session' }, to)
    return there?.bot.id === bot.id
      ? { to, receiving: { ...there, ...(peerHandoffNote ? { peerHandoffNote } : {}) } }
      : null
  } catch {
    return null
  }
}

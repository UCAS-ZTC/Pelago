// Pure transcript derivation helpers for BotGroupChat (session readers, owner rows, follow item count).
import type { Bot } from '../../../../shared/bot-types'
import {
  botGroupOwnerMessageBlocks,
  type BotGroup,
  type BotGroupMessage,
  type BotGroupTurn
} from '../../../../shared/bots/bot-group'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'

export type BotGroupSessionReaderSpec = Pick<BotGroupTurn, 'sessionId' | 'agent'> & {
  operationIds: string[]
}

export function deriveBotGroupSessionReaders(
  group: BotGroup | undefined,
  bots: readonly Bot[],
  messages: readonly BotGroupMessage[]
): BotGroupSessionReaderSpec[] {
  if (!group) {
    return []
  }
  const bySession = new Map<string, BotGroupSessionReaderSpec>()
  for (const member of group.members) {
    const bot = bots.find((candidate) => candidate.id === member.botId && candidate.hostId === group.hostId)
    if (bot) {
      bySession.set(member.sessionId, {
        sessionId: member.sessionId,
        agent: bot.agent,
        operationIds: []
      })
    }
  }
  for (const message of messages) {
    for (const turn of message.turns) {
      if (!turn.revoked && !turn.frozenItems && turn.error === undefined) {
        bySession.set(turn.sessionId, {
          sessionId: turn.sessionId,
          agent: turn.agent,
          operationIds: [...(bySession.get(turn.sessionId)?.operationIds ?? []), turn.operationId]
        })
      }
    }
  }
  return [...bySession.values()]
}

export function buildBotGroupOwnerRows(
  messages: readonly BotGroupMessage[]
): Map<string, NativeChatMessage> {
  return new Map(
    messages.flatMap((message): [string, NativeChatMessage][] =>
      message.author.kind === 'owner'
        ? [
            [
              message.id,
              {
                id: message.id,
                role: 'user',
                blocks: botGroupOwnerMessageBlocks(message),
                timestamp: message.createdAt,
                source: 'transcript',
                ...(message.automationRun ? { automationRun: message.automationRun } : {})
              }
            ]
          ]
        : []
    )
  )
}

export function countBotGroupTranscriptItems(messages: readonly BotGroupMessage[]): number {
  return messages.reduce(
    (count, message) =>
      count +
      1 +
      message.turns.length +
      (message.remoteAsks?.filter((ask) => ask.reply).length ?? 0),
    0
  )
}

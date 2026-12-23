import type { BotGroupHandoffNotice, BotGroupMessage } from './bot-group-schema'

/** What a bot's room line says: who asked or told whom, whose reply the asker read, a fan-in synthesis, a clarification wake, a handoff guard notice, or a plain follow-up. */
export type BotGroupPeerLine =
  | { kind: 'asked' | 'told'; from: string; to: string }
  | { kind: 'read'; reader: string; peer: string }
  | { kind: 'followed'; bot: string }
  | { kind: 'items'; bot: string }
  | { kind: 'paused'; count: number }
  | { kind: 'synthesis'; bot: string; sources: string[] }
  | {
      kind: 'clarification'
      bot: string
      pending: string[]
      pendingBotIds: string[]
      round: number
    }
  | {
      kind: 'notice'
      reason: BotGroupHandoffNotice['reason']
      speaker: string
      targets: string[]
      maxHops?: number
      maxRounds?: number
    }

/** A row with no stored requester or replier (older ones too) is a plain follow-up: the room's
 *  loaded history cannot say which peer, if any, it answered. */
export function botGroupPeerLine(message: BotGroupMessage): BotGroupPeerLine {
  if (message.handoffNotice) {
    return {
      kind: 'notice',
      reason: message.handoffNotice.reason,
      speaker: message.handoffNotice.speakerName,
      targets: message.handoffNotice.targetNames,
      ...(message.handoffNotice.maxHops !== undefined
        ? { maxHops: message.handoffNotice.maxHops }
        : {}),
      ...(message.handoffNotice.maxRounds !== undefined
        ? { maxRounds: message.handoffNotice.maxRounds }
        : {})
    }
  }
  if (message.pausedAfter) {
    return { kind: 'paused', count: message.pausedAfter }
  }
  const name =
    (message.author.kind === 'bot' ? message.author.name : null) ?? message.turns[0]?.botName ?? ''
  if (message.clarificationWake) {
    return {
      kind: 'clarification',
      bot: message.turns[0]?.botName ?? name,
      pending: message.clarificationPendingNames ?? message.convergedFrom ?? [],
      pendingBotIds: message.clarificationPendingBotIds ?? [],
      round: message.clarificationRound ?? 1
    }
  }
  if (message.synthesis) {
    return {
      kind: 'synthesis',
      bot: message.turns[0]?.botName ?? name,
      sources: message.convergedFrom ?? []
    }
  }
  if (message.requester) {
    const kind = message.requester.told ? 'told' : 'asked'
    return { kind, from: message.requester.name, to: message.turns[0]?.botName ?? name }
  }
  if (message.fromItems) {
    return { kind: 'items', bot: name }
  }
  return message.answeredBy
    ? { kind: 'read', reader: name, peer: message.answeredBy.name }
    : { kind: 'followed', bot: name }
}

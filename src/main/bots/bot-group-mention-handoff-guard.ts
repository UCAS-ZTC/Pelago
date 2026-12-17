// Hop-limit and per-root-request loop prevention for automated bot-to-bot @mention handoffs in group chats.
import type { BotGroupMessage } from '../../shared/bots/bot-group'
import type { BotGroupStore } from './bot-group-store'

/** Maximum automated bot-to-bot @mention handoff hops per human root post before stopping. */
export const MAX_GROUP_MENTION_HANDOFF_HOPS = 3

const PAGE_LIMIT = 100
const MAX_SCAN_PAGES = 10

function collectRootRequestMessages(
  store: BotGroupStore,
  groupId: string,
  threadId: string | undefined,
  rootRequestId: string,
  rootSequence: number,
  root: BotGroupMessage,
  currentMessage: BotGroupMessage
): BotGroupMessage[] {
  const byId = new Map<string, BotGroupMessage>([
    [root.id, root],
    [currentMessage.id, currentMessage]
  ])
  let beforeSequence = Number.MAX_SAFE_INTEGER
  for (let page = 0; page < MAX_SCAN_PAGES; page += 1) {
    const batch = store.roomMessages(groupId, threadId, PAGE_LIMIT, beforeSequence)
    if (batch.length === 0) {
      break
    }
    for (const entry of batch) {
      if (entry.id === rootRequestId || entry.rootRequestId === rootRequestId) {
        byId.set(entry.id, entry)
      }
    }
    const earliest = batch[0]!.sequence
    if (earliest <= rootSequence || batch.length < PAGE_LIMIT) {
      break
    }
    beforeSequence = earliest
  }
  return [...byId.values()]
}

export type GroupMentionHandoffState = {
  currentHops: number
  visitedBotIds: Set<string>
}

/**
 * Computes the current handoff hop depth and the set of bots that have already spoken or been
 * handed off under `rootRequestId` (reset naturally on every new human root post).
 */
export function collectRootRequestHandoffState(
  store: BotGroupStore,
  input: {
    groupId: string
    threadId: string | undefined
    rootRequestId: string
    rootSequence: number
    root: BotGroupMessage
    message: BotGroupMessage
    speakerBotId: string
  }
): GroupMentionHandoffState {
  const { groupId, threadId, rootRequestId, rootSequence, root, message, speakerBotId } = input
  const related = collectRootRequestMessages(
    store,
    groupId,
    threadId,
    rootRequestId,
    rootSequence,
    root,
    message
  )
  const visitedBotIds = new Set<string>([speakerBotId])
  let maxMentionedHop = 0
  let speakerMentionedHop = 0
  for (const entry of related) {
    for (const turn of entry.turns) {
      visitedBotIds.add(turn.botId)
      for (const handedId of turn.handedOff ?? []) {
        visitedBotIds.add(handedId)
      }
    }
    if (entry.mentioned) {
      if (entry.requester) {
        visitedBotIds.add(entry.requester.id)
      }
      const entryHop = entry.handoffs ?? 1
      if (entryHop > maxMentionedHop) {
        maxMentionedHop = entryHop
      }
      if (
        entry.turns.some((turn) => turn.botId === speakerBotId) &&
        entryHop > speakerMentionedHop
      ) {
        speakerMentionedHop = entryHop
      }
    }
  }
  const chainHop =
    message.id === rootRequestId
      ? 0
      : message.mentioned
        ? (message.handoffs ?? 1)
        : speakerMentionedHop
  const rootHops = Math.max(root.handoffs ?? 0, maxMentionedHop)
  return {
    currentHops: Math.max(chainHop, rootHops),
    visitedBotIds
  }
}

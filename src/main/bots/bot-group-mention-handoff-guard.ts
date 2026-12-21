// Hop-limit and per-root-request loop prevention for automated bot-to-bot @mention handoffs in group chats.
import type { BotGroupMessage } from '../../shared/bots/bot-group'
import type { BotGroupStore } from './bot-group-store'

/** Maximum automated bot-to-bot @mention handoff depth per branch under one human root post. */
export const MAX_GROUP_MENTION_HANDOFF_HOPS = 3
/** Separate total automated handoff ceiling per human root post to bound wide parallel fan-out amplification. */
export const MAX_GROUP_MENTION_HANDOFFS_PER_ROOT = 12

export function collectRootRequestMessages(
  store: BotGroupStore,
  groupId: string,
  threadId: string | undefined,
  rootRequestId: string,
  _rootSequence: number,
  root: BotGroupMessage,
  currentMessage?: BotGroupMessage
): BotGroupMessage[] {
  const byId = new Map<string, BotGroupMessage>([[root.id, root]])
  if (currentMessage) {
    byId.set(currentMessage.id, currentMessage)
  }
  for (const entry of store.rootMessages(groupId, threadId, rootRequestId)) {
    byId.set(entry.id, entry)
  }
  return [...byId.values()].toSorted((left, right) => left.sequence - right.sequence)
}

export type GroupMentionHandoffState = {
  /** Per-branch hop depth of `message` (never inflated by unrelated sibling branches). */
  currentHops: number
  /** Total automated mention handoff messages created under `rootRequestId`. */
  totalHandoffs: number
  /** Bots that have already spoken or been handed off under `rootRequestId`. */
  visitedBotIds: Set<string>
}

/**
 * Computes the per-branch handoff hop depth, total handoffs, and visited bot set under
 * `rootRequestId` (reset naturally on every new human root post).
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
  let speakerMentionedHop = 0
  let totalHandoffs = 0
  for (const entry of related) {
    for (const turn of entry.turns) {
      visitedBotIds.add(turn.botId)
      for (const handedId of turn.handedOff ?? []) {
        visitedBotIds.add(handedId)
      }
    }
    if (entry.mentioned && !entry.synthesis) {
      totalHandoffs += 1
      if (entry.requester) {
        visitedBotIds.add(entry.requester.id)
      }
      const entryHop = entry.handoffs ?? 1
      if (
        entry.turns.some((turn) => turn.botId === speakerBotId) &&
        entryHop > speakerMentionedHop
      ) {
        speakerMentionedHop = entryHop
      }
    }
  }
  // Per-branch depth: root starts at 0; each hop records its own branch depth in `entry.handoffs`.
  const chainHop =
    message.id === rootRequestId
      ? 0
      : message.mentioned
        ? (message.handoffs ?? 1)
        : speakerMentionedHop
  return {
    currentHops: chainHop,
    totalHandoffs,
    visitedBotIds
  }
}

// Atomic turn-settlement patching, handoff notices, persistence, and deferred sibling @mention relay queue.
import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import { appendHandoffNoticeLocked } from './bot-group-convergence'
import {
  MAX_GROUP_MENTION_HANDOFF_HOPS,
  MAX_GROUP_MENTION_HANDOFFS_PER_ROOT,
  type GroupMentionHandoffState,
  type MentionCandidate
} from './bot-group-mention-handoff-guard'
import {
  canConvergeFanoutWithoutPendingRelays,
  clearPendingMentionRelaysForRoomLocked,
  deletePendingMentionRelaysLocked,
  dropPendingMentionRelaysForTargetLocked,
  hasPendingMentionRelaysForFanoutParent,
  hasPendingMentionRelaysForTarget,
  peekPendingMentionRelaysForTarget,
  pruneExpiredPendingMentionRelays,
  queuePendingMentionRelaysLocked,
  takePendingMentionRelaysForTarget,
  type DroppedRelayFanoutRef,
  type PendingMentionRelayWithFanout
} from './bot-group-mention-relay-queue'
import { withNamingReply, type GroupMemberReply } from './bot-group-mention-text'
import type { BotGroupRuntime } from './bot-group-runtime'
import { reserveGroupTurns } from './bot-group-turn-reservation'

export {
  canConvergeFanoutWithoutPendingRelays,
  clearPendingMentionRelaysForRoomLocked,
  deletePendingMentionRelaysLocked,
  dropPendingMentionRelaysForTargetLocked,
  hasPendingMentionRelaysForFanoutParent,
  hasPendingMentionRelaysForTarget,
  peekPendingMentionRelaysForTarget,
  pruneExpiredPendingMentionRelays,
  queuePendingMentionRelaysLocked,
  takePendingMentionRelaysForTarget,
  type DroppedRelayFanoutRef,
  type PendingMentionRelayWithFanout
}

export type TurnSettlementMeta = {
  clarificationNeeded?: true
  clarificationQuestion?: string
  fullReplyPath?: string
}

export function collectActiveUnsettledBotIds(
  relatedMessages: readonly BotGroupMessage[], speakerBotId: string, fanoutParentOpId?: string
): Set<string> {
  const active = new Set<string>()
  for (const entry of relatedMessages) {
    if (fanoutParentOpId && entry.fanoutParentOpId !== fanoutParentOpId) { continue }
    for (const t of entry.turns) {
      if (t.botId !== speakerBotId && t.handedOff === undefined && t.error === undefined && t.reply === undefined && !t.revoked) {
        active.add(t.botId)
      }
    }
  }
  return active
}

export function collectClarificationAllowedBotIds(
  groups: BotGroupRuntime, currentMessage: BotGroupMessage, turn: BotGroupTurn, relatedMessages: readonly BotGroupMessage[]
): { isClarificationWake: boolean; wakeAlreadyConverged: boolean; clarificationAllowedBotIds: Set<string> } {
  const isClarificationWake = currentMessage.clarificationWake === true
  const wakeAlreadyConverged =
    isClarificationWake &&
    Boolean(groups.store.message(`synthesis:${turn.operationId}`) || groups.store.message(`clarification:${turn.operationId}`))
  const resolved = new Set<string>()
  if (isClarificationWake) {
    for (const entry of relatedMessages) {
      if (entry.fanoutParentOpId !== turn.operationId) { continue }
      for (const t of entry.turns) {
        if (t.handedOff !== undefined && !t.clarificationNeeded && t.error === undefined && !t.revoked) {
          resolved.add(t.botId)
        }
      }
    }
  }
  return {
    isClarificationWake,
    wakeAlreadyConverged,
    clarificationAllowedBotIds: new Set(
      isClarificationWake && !wakeAlreadyConverged
        ? (currentMessage.clarificationPendingBotIds ?? []).filter((id) => !resolved.has(id))
        : []
    )
  }
}

export function markHandedOffAtomic(
  groups: BotGroupRuntime, messageId: string, operationId: string, handedOff: string[],
  rootRequestId?: string, nextHops?: number, replySaved?: string, meta?: TurnSettlementMeta
): void {
  groups.store.patchTurn(
    messageId, operationId,
    (turn) => ({
      ...turn, handedOff,
      ...(turn.reply === undefined && replySaved !== undefined ? { reply: replySaved } : {}),
      ...(meta?.clarificationNeeded ? { clarificationNeeded: true as const } : {}),
      ...(meta?.clarificationQuestion ? { clarificationQuestion: meta.clarificationQuestion } : {}),
      ...(meta?.fullReplyPath ? { fullReplyPath: meta.fullReplyPath } : {})
    }),
    rootRequestId === messageId && nextHops !== undefined ? () => ({ handoffs: nextHops }) : undefined
  )
  if (rootRequestId && rootRequestId !== messageId && nextHops !== undefined) {
    const root = groups.store.message(rootRequestId)
    if (root) { groups.store.update({ ...root, handoffs: nextHops }) }
  }
}

export function appendAllHandoffNoticesLocked(
  groups: BotGroupRuntime,
  input: {
    noticeBase: { groupId: string; threadId: string | undefined; rootRequestId: string; rootSequence: number; operationId: string }
    speakerBotId: string; speakerName: string; nameOf: (id: string) => string
    pausedMentions: readonly MentionCandidate[]; batchOverflow: readonly MentionCandidate[]
    clarificationScopeBlocked: readonly MentionCandidate[]; loopBlocked: readonly MentionCandidate[]
  }
): boolean {
  let noticed = false
  const emit = (reason: 'member_paused' | 'hop_limit' | 'clarification_scope' | 'loop_blocked', list: readonly MentionCandidate[]) => {
    if (list.length === 0) { return }
    noticed = appendHandoffNoticeLocked(groups, {
      ...input.noticeBase,
      notice: {
        reason, speakerBotId: input.speakerBotId, speakerName: input.speakerName,
        targetNames: list.map(({ id }) => input.nameOf(id)),
        ...(reason === 'hop_limit' ? { maxHops: MAX_GROUP_MENTION_HANDOFF_HOPS } : {})
      }
    }) !== null || noticed
  }
  emit('member_paused', input.pausedMentions)
  emit('hop_limit', input.batchOverflow)
  emit('clarification_scope', input.clarificationScopeBlocked)
  emit('loop_blocked', input.loopBlocked)
  return noticed
}

export function persistMentionHandoffsLocked(
  groups: BotGroupRuntime,
  input: {
    messageId: string; currentMessage: BotGroupMessage; turn: BotGroupTurn; reply: GroupMemberReply
    groupId: string; threadId: string | undefined; rootRequestId: string; rootSequence: number
    targets: string[]; turns: readonly BotGroupTurn[]; contexts: Map<string, string>
    named: readonly MentionCandidate[]; nextHops: number; childFanoutParentOpId?: string
    peerClosureTargetIds: ReadonlySet<string>; peerClarificationAskTargetIds: ReadonlySet<string>
    settlementMeta: TurnSettlementMeta; emitNotices: () => void; queueDeferred?: () => void
  }
): BotGroupMessage[] {
  for (const wokenTurn of input.turns) {
    const start = input.named.find(({ id }) => id === wokenTurn.botId)?.start ?? 0
    const context = input.contexts.get(wokenTurn.operationId)
    if (context !== undefined) {
      input.contexts.set(wokenTurn.operationId, withNamingReply(context, input.turn, input.reply, start))
    }
  }
  const place = {
    groupId: input.groupId, ...(input.threadId ? { threadId: input.threadId } : {}),
    rootRequestId: input.rootRequestId, rootSequence: input.rootSequence
  }
  const speaker = { kind: 'bot' as const, id: input.turn.botId, name: input.turn.botName }
  const stored: BotGroupMessage[] = []
  groups.store.transaction(() => {
    markHandedOffAtomic(
      groups, input.messageId, input.turn.operationId, input.targets,
      input.rootRequestId, input.nextHops, input.reply.saved, input.settlementMeta
    )
    input.queueDeferred?.()
    input.emitNotices()
    for (const wokenTurn of input.turns) {
      const isClosure = input.peerClosureTargetIds.has(wokenTurn.botId)
      stored.push(
        groups.store.append(
          {
            ...place, id: `handoff:${input.turn.operationId}:${wokenTurn.botId}`,
            author: speaker, text: `${input.turn.botName} asked ${wokenTurn.botName}`,
            createdAt: Date.now(), requester: { id: input.turn.botId, name: input.turn.botName },
            mentioned: true,
            ...(!isClosure && input.childFanoutParentOpId ? { fanoutParentOpId: input.childFanoutParentOpId } : {}),
            ...(input.currentMessage.clarificationRound ? { clarificationRound: input.currentMessage.clarificationRound } : {}),
            ...(isClosure ? { peerClosureReturn: true as const } : {}),
            ...(input.peerClarificationAskTargetIds.has(wokenTurn.botId) ? { peerClarificationAsk: true as const } : {}),
            handoffs: input.nextHops, turns: [wokenTurn]
          },
          input.contexts
        )
      )
    }
  })
  return stored
}

export async function dispatchDeferredMentionRelayLocked(
  groups: BotGroupRuntime,
  input: {
    room: BotGroup; bots: readonly Bot[]; threadId: string | undefined
    relay: PendingMentionRelayWithFanout; handoffState: GroupMentionHandoffState; active: (botId: string) => boolean
    dispatchedCount?: number; omitFanoutParent?: boolean
  }
): Promise<BotGroupMessage | null> {
  const { room, bots, threadId, relay, handoffState, active } = input
  const totalSoFar = handoffState.totalHandoffs + (input.dispatchedCount ?? 0)
  const edgeKey = `${relay.fromBotId}->${relay.targetBotId}`
  if (
    !active(relay.targetBotId) ||
    bots.find((b) => b.id === relay.targetBotId)?.paused === true ||
    totalSoFar >= MAX_GROUP_MENTION_HANDOFFS_PER_ROOT ||
    handoffState.directedEdges.has(edgeKey)
  ) {
    deletePendingMentionRelaysLocked(groups, {
      groupId: relay.groupId, threadId, rootRequestId: relay.rootRequestId, relays: [relay]
    })
    return null
  }
  const msgId = `handoff:${relay.fromOperationId}:${relay.targetBotId}`
  if (groups.store.message(msgId)) {
    deletePendingMentionRelaysLocked(groups, {
      groupId: relay.groupId, threadId, rootRequestId: relay.rootRequestId, relays: [relay]
    })
    return null
  }
  const { turns, contexts } = await reserveGroupTurns(groups, room, threadId, bots, [relay.targetBotId])
  const woken = turns[0]
  if (!woken) {
    deletePendingMentionRelaysLocked(groups, {
      groupId: relay.groupId, threadId, rootRequestId: relay.rootRequestId, relays: [relay]
    })
    return null
  }
  const context = contexts.get(woken.operationId)
  if (context !== undefined) {
    contexts.set(
      woken.operationId,
      withNamingReply(context, { botId: relay.fromBotId, botName: relay.fromBotName } as BotGroupTurn, relay.reply, relay.mentionStart)
    )
  }
  const nextHops = Math.min(handoffState.currentHops + 1, MAX_GROUP_MENTION_HANDOFF_HOPS)
  const attachFanoutParent = Boolean(relay.fanoutParentOpId) && input.omitFanoutParent !== true
  let stored: BotGroupMessage | null = null
  groups.store.transaction(() => {
    const root = groups.store.message(relay.rootRequestId)
    if (root) { groups.store.update({ ...root, handoffs: nextHops }) }
    stored = groups.store.append(
      {
        groupId: relay.groupId, ...(threadId ? { threadId } : {}),
        rootRequestId: relay.rootRequestId, rootSequence: relay.rootSequence,
        id: msgId, author: { kind: 'bot', id: relay.fromBotId, name: relay.fromBotName },
        text: `${relay.fromBotName} asked ${woken.botName}`, createdAt: Date.now(),
        requester: { id: relay.fromBotId, name: relay.fromBotName },
        mentioned: true,
        ...(attachFanoutParent
          ? { fanoutParentOpId: relay.fanoutParentOpId }
          : { peerClosureReturn: true as const }),
        handoffs: nextHops, turns: [woken]
      },
      contexts
    )
    deletePendingMentionRelaysLocked(groups, {
      groupId: relay.groupId, threadId, rootRequestId: relay.rootRequestId, relays: [relay]
    })
  })
  return stored
}

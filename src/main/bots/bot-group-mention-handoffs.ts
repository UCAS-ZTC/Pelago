// A member's reply that names other members as @Name wakes them under the same person's post.
import type { BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import { botGroupReplyMentions } from '../../shared/bots/bot-group-mentions'
import { startsBotGroupRequest } from '../../shared/bots/bot-group-schema'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import {
  isWarRoomDispatcher,
  resolveFanoutParent,
  tryConvergeFanoutLocked
} from './bot-group-convergence'
import { deliverTurn } from './bot-group-delivery'
import {
  MAX_GROUP_MENTION_HANDOFF_HOPS,
  MAX_GROUP_MENTION_HANDOFFS_PER_ROOT,
  collectRootRequestHandoffState,
  selectAllowedMentionTargets
} from './bot-group-mention-handoff-guard'
import {
  extractPeerClarificationAskTargets,
  maybeSpillEarlyReplyLocked,
  resolveFanoutClarificationSettlement,
  resolveRootBatchRelayPrecedence,
  selectHighestPriorityDeferredRelay,
  settleSynthesisLockedTurn
} from './bot-group-mention-handoff-helpers'
import {
  appendAllHandoffNoticesLocked,
  collectActiveUnsettledBotIds,
  collectClarificationAllowedBotIds,
  dispatchDeferredMentionRelayLocked,
  hasPendingMentionRelaysForFanoutParent,
  markHandedOffAtomic,
  persistMentionHandoffsLocked,
  queuePendingMentionRelaysLocked,
  takePendingMentionRelaysForTarget,
  type TurnSettlementMeta
} from './bot-group-mention-relay'
import { blankMarkdownCode, type GroupMemberReply } from './bot-group-mention-text'
import type { BotGroupRuntime } from './bot-group-runtime'
import { reserveGroupTurns } from './bot-group-turn-reservation'

export { MAX_GROUP_MENTION_HANDOFF_HOPS, blankMarkdownCode, type GroupMemberReply }

/** Wakes each member `reply` names, on a line of its own under the post `message` serves. */
export async function handOffGroupMentions(
  groups: BotGroupRuntime,
  message: BotGroupMessage,
  turn: BotGroupTurn,
  reply: GroupMemberReply
): Promise<void> {
  const rootRequestId = message.rootRequestId ?? message.id
  const rootSequence = message.rootSequence ?? message.sequence
  const { groupId, threadId } = message
  const woken = await runKeyedSerializedOperation(groups.queues, groupId, async () => {
    const currentMessage = groups.store.message(message.id)
    const speaking = currentMessage?.turns.find((c) => c.operationId === turn.operationId)
    const root = groups.store.message(rootRequestId)
    if (
      !currentMessage || !speaking || speaking.handedOff ||
      speaking.error !== undefined || speaking.revoked || !root || !startsBotGroupRequest(root)
    ) {
      return []
    }
    const room = groups.store.room(groupId, threadId)
    const active = (botId: string, sessionId?: string) =>
      room.members.some(
        (m) =>
          m.botId === botId &&
          (sessionId === undefined || m.sessionId === sessionId) &&
          (m.stoppedThroughSequence ?? 0) < rootSequence
      )
    const speakerActive = active(turn.botId, turn.sessionId)

    const spilledRelativePath = await maybeSpillEarlyReplyLocked(
      groups, room, root, currentMessage, turn, reply.full, speakerActive, speaking.fullReplyPath
    )

    const mailed = new Set(speaking.mailed)
    if (speaking.answer !== undefined && currentMessage.requester) {
      mailed.add(currentMessage.requester.id)
    }
    const bots = groups.runtime.bots.list()
    const botById = new Map(bots.map((bot) => [bot.id, bot]))
    const nameOf = (id: string) => botById.get(id)?.name ?? id
    const maskedReply = speakerActive ? await blankMarkdownCode(reply.full, false) : ''
    const rawMentions = speakerActive
      ? botGroupReplyMentions(maskedReply, room, bots, turn.botId).filter(({ id }) => active(id) && !mailed.has(id))
      : []

    const noticeBase = { groupId, threadId, rootRequestId, rootSequence, operationId: turn.operationId }
    const baseMeta: TurnSettlementMeta = spilledRelativePath ? { fullReplyPath: spilledRelativePath } : {}
    let noticed = false

    if (currentMessage.synthesis) {
      settleSynthesisLockedTurn(groups, {
        messageId: message.id, turn, replySaved: reply.saved, rawMentions, nameOf, noticeBase, baseMeta
      })
      return []
    }

    const fanoutParentOpId = currentMessage.fanoutParentOpId
    const isClarificationWakeFlag = currentMessage.clarificationWake === true
    const speakerIsDispatcher =
      isClarificationWakeFlag ||
      (!fanoutParentOpId && (await isWarRoomDispatcher(groups, room, bots, turn.botId)))
    const isOwnerConcurrentRootBatch =
      !fanoutParentOpId &&
      !isClarificationWakeFlag &&
      currentMessage.author.kind === 'owner' &&
      currentMessage.turns.length > 1

    const pendingRelaysForSelf = speakerActive
      ? takePendingMentionRelaysForTarget(groups, groupId, threadId, rootRequestId, turn.botId)
      : []
    const { relaySenders, supersededRelaySenders } = await resolveRootBatchRelayPrecedence({
      rawMentions,
      pendingRelaysForSelf,
      isOwnerConcurrentRootBatch,
      speakerIsDispatcher,
      maskedReply,
      isDispatcherBot: (botId) => isWarRoomDispatcher(groups, room, bots, botId)
    })
    const filteredMentions = relaySenders.size > 0
      ? rawMentions.filter(({ id }) => !relaySenders.has(id))
      : rawMentions
    const pausedMentions = filteredMentions.filter(({ id }) => botById.get(id)?.paused === true)
    const candidates = filteredMentions.filter(({ id }) => {
      const bot = botById.get(id)
      return Boolean(bot && !bot.paused)
    })

    const fanoutParent = fanoutParentOpId ? resolveFanoutParent(groups.store, fanoutParentOpId) : null
    const { outwardCandidates, settlementMeta } = await resolveFanoutClarificationSettlement({
      fanoutParentOpId,
      fanoutDispatcherBotId: fanoutParent?.parentTurn.botId ?? null,
      fanoutParentBotName: fanoutParent?.parentTurn.botName,
      botById,
      requesterId: currentMessage.requester?.id,
      candidates,
      maskedReply,
      baseMeta
    })
    const handoffState = collectRootRequestHandoffState(groups.store, {
      groupId, threadId, rootRequestId, rootSequence, root, message: currentMessage, speakerBotId: turn.botId
    })
    const { currentHops, totalHandoffs, relatedMessages } = handoffState
    const activeUnsettledBotIds = collectActiveUnsettledBotIds(relatedMessages, turn.botId, fanoutParentOpId)

    const drainRelays = async (excludedFromBotIds?: ReadonlySet<string>): Promise<BotGroupMessage[]> => {
      const eligible = excludedFromBotIds && excludedFromBotIds.size > 0
        ? pendingRelaysForSelf.filter((r) => !excludedFromBotIds.has(r.fromBotId))
        : pendingRelaysForSelf
      const latestRelay = selectHighestPriorityDeferredRelay(eligible)
      if (!latestRelay) { return [] }
      const nextMsg = await dispatchDeferredMentionRelayLocked(groups, {
        room, bots, threadId, relay: latestRelay, handoffState, active: (id) => active(id)
      })
      if (!nextMsg) { return [] }
      groups.changed(groupId)
      return [nextMsg]
    }
    const convergeIfBranchDone = async (excludedFromBotIds?: ReadonlySet<string>): Promise<BotGroupMessage[]> => {
      if (!fanoutParentOpId) { return drainRelays(excludedFromBotIds) }
      if (
        hasPendingMentionRelaysForFanoutParent(groups, {
          groupId,
          threadId,
          rootRequestId,
          fanoutParentOpId,
          relatedMessages,
          bots,
          active: (id) => active(id)
        })
      ) {
        return drainRelays(excludedFromBotIds)
      }
      const next = await tryConvergeFanoutLocked(groups, {
        groupId, threadId, rootRequestId, rootSequence, fanoutParentOpId,
        triggerBotId: turn.botId, triggerBotName: turn.botName
      })
      return next ? [next] : []
    }

    const { isClarificationWake, wakeAlreadyConverged, clarificationAllowedBotIds } =
      collectClarificationAllowedBotIds(groups, currentMessage, turn, relatedMessages)
    const hopLimitExceeded =
      !isClarificationWake &&
      (currentHops >= MAX_GROUP_MENTION_HANDOFF_HOPS || totalHandoffs >= MAX_GROUP_MENTION_HANDOFFS_PER_ROOT)
    if (outwardCandidates.length > 0 && hopLimitExceeded) {
      console.warn('[bot-groups] mention handoff stopped: max hop limit reached', {
        groupId, threadId: threadId ?? null, rootRequestId, speakerBotId: turn.botId,
        currentHops, totalHandoffs, maxHops: MAX_GROUP_MENTION_HANDOFF_HOPS,
        skippedBotIds: outwardCandidates.map(({ id }) => id)
      })
      groups.store.transaction(() => {
        markHandedOffAtomic(groups, message.id, turn.operationId, [], undefined, undefined, reply.saved, settlementMeta)
        noticed = appendAllHandoffNoticesLocked(groups, {
          noticeBase, speakerBotId: turn.botId, speakerName: turn.botName, nameOf,
          pausedMentions, batchOverflow: outwardCandidates, clarificationScopeBlocked: [], loopBlocked: []
        }) || noticed
      })
      if (noticed) { groups.changed(groupId) }
      return convergeIfBranchDone()
    }

    const isRespondingToPeerHandoff =
      !fanoutParentOpId && !isClarificationWake && currentMessage.mentioned === true &&
      Boolean(currentMessage.requester?.id) && currentMessage.requester?.id !== turn.botId
    const isMultiTargetDispatcherFanout =
      speakerIsDispatcher &&
      outwardCandidates.length >= 2
    const selection = selectAllowedMentionTargets({
      outwardCandidates, speakerBotId: turn.botId, state: handoffState, activeUnsettledBotIds,
      isClarificationWake, clarificationAllowedBotIds,
      allowBoundedPeerReturn:
        !fanoutParentOpId && !speakerIsDispatcher && currentMessage.peerClosureReturn !== true,
      allowRootBatchEarlySettledHandoff: isOwnerConcurrentRootBatch,
      isMultiTargetDispatcherFanout,
      isPeerClarificationAsk: currentMessage.peerClarificationAsk === true,
      requesterBotId: currentMessage.requester?.id,
      ...(isRespondingToPeerHandoff && speakerIsDispatcher && currentMessage.requester?.id
        ? { passivePeerReturnTargetId: currentMessage.requester.id }
        : {})
    })
    const totalDispatcherTargets = selection.named.length + selection.deferredActiveTargets.length
    const deferredFanoutParentOpId =
      fanoutParentOpId ??
      (speakerIsDispatcher && totalDispatcherTargets >= 2 ? turn.operationId : undefined)
    if (selection.deferredActiveTargets.length > 0) {
      queuePendingMentionRelaysLocked(groups, {
        groupId,
        threadId,
        rootRequestId,
        rootSequence,
        turn,
        reply,
        targets: selection.deferredActiveTargets,
        ...(deferredFanoutParentOpId ? { fanoutParentOpId: deferredFanoutParentOpId } : {}),
        ...(speakerIsDispatcher ? { fromDispatcher: true } : {})
      })
    }

    let named = selection.named
    let batchOverflow: typeof selection.named = []
    if (!isClarificationWake) {
      const remaining = Math.max(0, MAX_GROUP_MENTION_HANDOFFS_PER_ROOT - totalHandoffs)
      if (named.length > remaining) { batchOverflow = named.slice(remaining); named = named.slice(0, remaining) }
    }
    const { loopBlocked, clarificationScopeBlocked, peerClosureTargetIds } = selection
    const peerClarificationAskTargetIds = extractPeerClarificationAskTargets({
      fanoutParentOpId, speakerIsDispatcher, peerClosureTargetIds, currentHops, maskedReply, nameOf
    })
    if (loopBlocked.length > 0) {
      console.warn('[bot-groups] mention handoff skipped already-visited bot(s) to prevent loop', {
        groupId, threadId: threadId ?? null, rootRequestId, speakerBotId: turn.botId,
        currentHops, skippedBotIds: loopBlocked.map(({ id }) => id)
      })
    }
    const targets = named.map(({ id }) => id)
    const suppressedRelays = new Set<string>([
      ...supersededRelaySenders,
      ...targets,
      ...selection.deferredActiveTargets.map(({ id }) => id)
    ])
    const emitNotices = () => {
      noticed = appendAllHandoffNoticesLocked(groups, {
        noticeBase, speakerBotId: turn.botId, speakerName: turn.botName, nameOf,
        pausedMentions, batchOverflow, clarificationScopeBlocked, loopBlocked
      }) || noticed
    }
    const settleWithoutTargets = async (): Promise<BotGroupMessage[]> => {
      groups.store.transaction(() => {
        markHandedOffAtomic(groups, message.id, turn.operationId, [], undefined, undefined, reply.saved, settlementMeta)
        emitNotices()
      })
      if (noticed || settlementMeta.clarificationNeeded || settlementMeta.fullReplyPath) { groups.changed(groupId) }
      if (isClarificationWake && !wakeAlreadyConverged) {
        const converged = await tryConvergeFanoutLocked(groups, {
          groupId, threadId, rootRequestId, rootSequence,
          fanoutParentOpId: turn.operationId, triggerBotId: turn.botId, triggerBotName: turn.botName
        })
        if (converged) { return [converged] }
      }
      return convergeIfBranchDone(suppressedRelays)
    }
    if (targets.length === 0) { return settleWithoutTargets() }

    const childFanoutParentOpId = fanoutParentOpId ?? (speakerIsDispatcher ? turn.operationId : undefined)
    const nextHops = isClarificationWake ? Math.min(currentHops + 1, MAX_GROUP_MENTION_HANDOFF_HOPS) : currentHops + 1
    const { turns, contexts } = await reserveGroupTurns(groups, room, threadId, bots, targets)
    if (turns.length === 0) { return settleWithoutTargets() }
    const stored = persistMentionHandoffsLocked(groups, {
      messageId: message.id, currentMessage, turn, reply, groupId, threadId, rootRequestId, rootSequence,
      targets, turns, contexts, named, nextHops, childFanoutParentOpId,
      peerClosureTargetIds, peerClarificationAskTargetIds, settlementMeta, emitNotices
    })
    groups.changed(groupId)
    return [...stored, ...(await drainRelays(suppressedRelays))]
  })
  for (const line of woken) {
    for (const wokenTurn of line.turns) { void deliverTurn(groups, line, wokenTurn) }
  }
}

/** Atomically records that a member's turn sent a peer request to `botId` without overwriting sibling turns. */
export function noteGroupTurnMailed(groups: BotGroupRuntime, operationId: string | undefined, botId: string): void {
  const message = operationId ? groups.store.operationMessage(operationId) : null
  if (!message || !operationId) { return }
  groups.store.patchTurn(message.id, operationId, (turn) =>
    turn.mailed?.includes(botId) ? null : { ...turn, mailed: [...(turn.mailed ?? []), botId] }
  )
}

// A member's reply that names other members as @Name wakes them under the same person's post.
import type { BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import { botGroupReplyMentions } from '../../shared/bots/bot-group-mentions'
import { startsBotGroupRequest } from '../../shared/bots/bot-group-schema'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { detectSpecialistClarificationRequest } from './bot-group-clarification'
import {
  appendHandoffNoticeLocked,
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
  blankMarkdownCode,
  withNamingReply,
  type GroupMemberReply
} from './bot-group-mention-text'
import {
  TRANSCRIPT_SPILL_EARLY_THRESHOLD_CHARS,
  scrubClarificationSnippet,
  spillBotGroupReplyTranscript
} from './bot-group-transcript-spill'
import { reserveGroupTurns } from './bot-group-turn-reservation'
import type { BotGroupRuntime } from './bot-group-runtime'

export { MAX_GROUP_MENTION_HANDOFF_HOPS, blankMarkdownCode, type GroupMemberReply }

type TurnSettlementMeta = {
  clarificationNeeded?: true
  clarificationQuestion?: string
  fullReplyPath?: string
}

/** Wakes each member `reply` names, on a line of its own under the post `message` serves; mail
 *  turns (peer replies, worker reports) follow mentions too, and a person's Stop ends the chain. */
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
    const speaking = currentMessage?.turns.find(
      (candidate) => candidate.operationId === turn.operationId
    )
    const root = groups.store.message(rootRequestId)
    if (
      !currentMessage ||
      !speaking ||
      speaking.handedOff ||
      speaking.error !== undefined ||
      speaking.revoked ||
      !root ||
      !startsBotGroupRequest(root)
    ) {
      return []
    }
    const room = groups.store.room(groupId, threadId)
    const active = (botId: string, sessionId?: string) =>
      room.members.some(
        (member) =>
          member.botId === botId &&
          (sessionId === undefined || member.sessionId === sessionId) &&
          (member.stoppedThroughSequence ?? 0) < rootSequence
      )
    const speakerActive = active(turn.botId, turn.sessionId)

    // Proactively spill long fan-out replies (>4.5k) or >16k replies BEFORE 16k slicing discards text.
    let spilledRelativePath: string | undefined = speaking.fullReplyPath
    const shouldEarlySpill =
      speakerActive &&
      !spilledRelativePath &&
      ((Boolean(currentMessage.fanoutParentOpId) &&
        reply.full.length > TRANSCRIPT_SPILL_EARLY_THRESHOLD_CHARS) ||
        reply.full.length > 16_000)
    if (shouldEarlySpill) {
      const spilled = await spillBotGroupReplyTranscript(
        groups,
        room,
        root,
        turn,
        reply.full
      ).catch(() => null)
      if (spilled) {
        spilledRelativePath = spilled.relativePath
      }
    }

    const mailed = new Set(speaking.mailed)
    const requester = currentMessage.requester
    if (speaking.answer !== undefined && requester) {
      mailed.add(requester.id)
    }
    const bots = groups.runtime.bots.list()
    const botById = new Map(bots.map((bot) => [bot.id, bot]))
    const nameOf = (id: string) => botById.get(id)?.name ?? id
    const maskedReply = speakerActive ? await blankMarkdownCode(reply.full, false) : ''
    const rawMentions = speakerActive
      ? botGroupReplyMentions(maskedReply, room, bots, turn.botId).filter(
          ({ id }) => active(id) && !mailed.has(id)
        )
      : []

    const noticeBase = {
      groupId,
      threadId,
      rootRequestId,
      rootSequence,
      operationId: turn.operationId
    }
    const baseMeta: TurnSettlementMeta = spilledRelativePath
      ? { fullReplyPath: spilledRelativePath }
      : {}
    let noticed = false

    // Terminal synthesis turns are strictly locked against initiating another automated relay round.
    if (currentMessage.synthesis) {
      if (rawMentions.length > 0) {
        const skippedNames = rawMentions.map(({ id }) => nameOf(id))
        console.warn('[bot-groups] mention handoff blocked: terminal synthesis turn is locked', {
          groupId,
          threadId: threadId ?? null,
          rootRequestId,
          speakerBotId: turn.botId,
          skippedBotIds: rawMentions.map(({ id }) => id)
        })
        groups.store.transaction(() => {
          markHandedOff(
            groups,
            message.id,
            turn.operationId,
            [],
            undefined,
            undefined,
            reply.saved,
            baseMeta
          )
          noticed =
            appendHandoffNoticeLocked(groups, {
              ...noticeBase,
              notice: {
                reason: 'synthesis_locked',
                speakerBotId: turn.botId,
                speakerName: turn.botName,
                targetNames: skippedNames
              }
            }) !== null
        })
        if (noticed || spilledRelativePath) {
          groups.changed(groupId)
        }
      } else {
        markHandedOff(
          groups,
          message.id,
          turn.operationId,
          [],
          undefined,
          undefined,
          reply.saved,
          baseMeta
        )
        if (spilledRelativePath) {
          groups.changed(groupId)
        }
      }
      return []
    }

    const pausedMentions = rawMentions.filter(({ id }) => botById.get(id)?.paused === true)
    const candidates = rawMentions.filter(({ id }) => {
      const bot = botById.get(id)
      return Boolean(bot && !bot.paused)
    })

    const fanoutParentOpId = currentMessage.fanoutParentOpId
    const fanoutParent = fanoutParentOpId
      ? resolveFanoutParent(groups.store, fanoutParentOpId)
      : null
    const fanoutDispatcherBotId = fanoutParent?.parentTurn.botId ?? null
    const convergenceReturnBotIds = new Set<string>()
    if (fanoutParentOpId) {
      if (fanoutDispatcherBotId) {
        convergenceReturnBotIds.add(fanoutDispatcherBotId)
      }
      if (currentMessage.requester?.id) {
        convergenceReturnBotIds.add(currentMessage.requester.id)
      }
    }
    const mentionsDispatcher = Boolean(
      fanoutDispatcherBotId && candidates.some(({ id }) => id === fanoutDispatcherBotId)
    )
    const rawOutwardCandidates =
      convergenceReturnBotIds.size > 0
        ? candidates.filter(({ id }) => !convergenceReturnBotIds.has(id))
        : candidates

    // Detect specialist clarification requests on fanned-out branches BEFORE dispatching outward peers.
    const dispatcherBot = fanoutDispatcherBotId ? botById.get(fanoutDispatcherBotId) : undefined
    const leadNames = [
      ...(fanoutParent?.parentTurn.botName ? [fanoutParent.parentTurn.botName] : []),
      ...(dispatcherBot?.org?.title ? [dispatcherBot.org.title] : [])
    ]
    const clarification = fanoutParentOpId
      ? detectSpecialistClarificationRequest(maskedReply, {
          mentionsDispatcher,
          hasOutwardTargets: rawOutwardCandidates.length > 0,
          leadNames
        })
      : { needed: false }
    const scrubbedQuestion = clarification.needed
      ? await scrubClarificationSnippet(clarification.question)
      : undefined

    const settlementMeta: TurnSettlementMeta = {
      ...baseMeta,
      ...(clarification.needed
        ? {
            clarificationNeeded: true as const,
            ...(scrubbedQuestion ? { clarificationQuestion: scrubbedQuestion } : {})
          }
        : {})
    }
    const outwardCandidates = clarification.needed ? [] : rawOutwardCandidates

    const handoffState = collectRootRequestHandoffState(groups.store, {
      groupId,
      threadId,
      rootRequestId,
      rootSequence,
      root,
      message: currentMessage,
      speakerBotId: turn.botId
    })
    const { currentHops, totalHandoffs, relatedMessages } = handoffState

    // Collect currently unsettled sibling/peer turns (across all related messages in peer rooms).
    const activeUnsettledBotIds = new Set<string>()
    for (const entry of relatedMessages) {
      if (fanoutParentOpId && entry.fanoutParentOpId !== fanoutParentOpId) {
        continue
      }
      for (const siblingTurn of entry.turns) {
        if (
          siblingTurn.botId !== turn.botId &&
          siblingTurn.handedOff === undefined &&
          siblingTurn.error === undefined &&
          siblingTurn.reply === undefined &&
          !siblingTurn.revoked
        ) {
          activeUnsettledBotIds.add(siblingTurn.botId)
        }
      }
    }

    const convergeIfBranchDone = async (): Promise<BotGroupMessage[]> => {
      if (!fanoutParentOpId) {
        return []
      }
      const next = await tryConvergeFanoutLocked(groups, {
        groupId,
        threadId,
        rootRequestId,
        rootSequence,
        fanoutParentOpId,
        triggerBotId: turn.botId,
        triggerBotName: turn.botName
      })
      return next ? [next] : []
    }

    const isClarificationWake = currentMessage.clarificationWake === true
    const wakeAlreadyConverged =
      isClarificationWake &&
      Boolean(
        groups.store.message(`synthesis:${turn.operationId}`) ||
          groups.store.message(`clarification:${turn.operationId}`)
      )
    const ownerResolvedBotIds = new Set<string>()
    if (isClarificationWake) {
      for (const entry of relatedMessages) {
        if (entry.fanoutParentOpId !== turn.operationId) {
          continue
        }
        for (const t of entry.turns) {
          if (t.handedOff !== undefined && !t.clarificationNeeded && t.error === undefined && !t.revoked) {
            ownerResolvedBotIds.add(t.botId)
          }
        }
      }
    }
    const clarificationAllowedBotIds = new Set<string>(
      isClarificationWake && !wakeAlreadyConverged
        ? (currentMessage.clarificationPendingBotIds ?? []).filter(
            (id) => !ownerResolvedBotIds.has(id)
          )
        : []
    )
    const hopLimitExceeded =
      !isClarificationWake &&
      (currentHops >= MAX_GROUP_MENTION_HANDOFF_HOPS ||
        totalHandoffs >= MAX_GROUP_MENTION_HANDOFFS_PER_ROOT)
    if (outwardCandidates.length > 0 && hopLimitExceeded) {
      console.warn('[bot-groups] mention handoff stopped: max hop limit reached', {
        groupId,
        threadId: threadId ?? null,
        rootRequestId,
        speakerBotId: turn.botId,
        currentHops,
        totalHandoffs,
        maxHops: MAX_GROUP_MENTION_HANDOFF_HOPS,
        skippedBotIds: outwardCandidates.map(({ id }) => id)
      })
      groups.store.transaction(() => {
        markHandedOff(
          groups,
          message.id,
          turn.operationId,
          [],
          undefined,
          undefined,
          reply.saved,
          settlementMeta
        )
        if (pausedMentions.length > 0) {
          noticed =
            appendHandoffNoticeLocked(groups, {
              ...noticeBase,
              notice: {
                reason: 'member_paused',
                speakerBotId: turn.botId,
                speakerName: turn.botName,
                targetNames: pausedMentions.map(({ id }) => nameOf(id))
              }
            }) !== null || noticed
        }
        noticed =
          appendHandoffNoticeLocked(groups, {
            ...noticeBase,
            notice: {
              reason: 'hop_limit',
              speakerBotId: turn.botId,
              speakerName: turn.botName,
              targetNames: outwardCandidates.map(({ id }) => nameOf(id)),
              maxHops: MAX_GROUP_MENTION_HANDOFF_HOPS
            }
          }) !== null || noticed
      })
      if (noticed) {
        groups.changed(groupId)
      }
      return convergeIfBranchDone()
    }

    const speakerIsDispatcher =
      isClarificationWake ||
      (!fanoutParentOpId && (await isWarRoomDispatcher(groups, room, bots, turn.botId)))
    const selection = selectAllowedMentionTargets({
      outwardCandidates,
      speakerBotId: turn.botId,
      state: handoffState,
      activeUnsettledBotIds,
      isClarificationWake,
      clarificationAllowedBotIds,
      allowBoundedPeerReturn: !fanoutParentOpId && !speakerIsDispatcher,
      isPeerClarificationAsk: currentMessage.peerClarificationAsk === true,
      requesterBotId: currentMessage.requester?.id
    })

    // Enforce per-root total handoff ceiling on batch fan-outs (clarification re-dispatch exempt, bounded by MAX_CLARIFICATION_ROUNDS).
    let named = selection.named
    let batchOverflow: typeof selection.named = []
    if (!isClarificationWake) {
      const remaining = Math.max(0, MAX_GROUP_MENTION_HANDOFFS_PER_ROOT - totalHandoffs)
      if (named.length > remaining) {
        batchOverflow = named.slice(remaining)
        named = named.slice(0, remaining)
      }
    }
    const { loopBlocked, clarificationScopeBlocked, peerClosureTargetIds } = selection
    // If a leaderless peer return (`B -> @A`) is actually asking A a clarifying question, mark it as
    // `peerClarificationAsk` instead of `peerClosureReturn` so A can answer @B once within the hop cap.
    const peerClarificationAskTargetIds = new Set<string>()
    if (
      !fanoutParentOpId &&
      !speakerIsDispatcher &&
      peerClosureTargetIds.size > 0 &&
      currentHops + 1 < MAX_GROUP_MENTION_HANDOFF_HOPS
    ) {
      const targetNames = [...peerClosureTargetIds].map((id) => nameOf(id))
      const peerAsk = detectSpecialistClarificationRequest(maskedReply, {
        mentionsDispatcher: true,
        hasOutwardTargets: false,
        leadNames: targetNames
      })
      if (peerAsk.needed) {
        for (const id of peerClosureTargetIds) {
          peerClarificationAskTargetIds.add(id)
          peerClosureTargetIds.delete(id)
        }
      }
    }

    if (loopBlocked.length > 0) {
      console.warn('[bot-groups] mention handoff skipped already-visited bot(s) to prevent loop', {
        groupId,
        threadId: threadId ?? null,
        rootRequestId,
        speakerBotId: turn.botId,
        currentHops,
        skippedBotIds: loopBlocked.map(({ id }) => id)
      })
    }
    const targets = named.map(({ id }) => id)

    const appendNotices = () => {
      if (pausedMentions.length > 0) {
        noticed =
          appendHandoffNoticeLocked(groups, {
            ...noticeBase,
            notice: {
              reason: 'member_paused',
              speakerBotId: turn.botId,
              speakerName: turn.botName,
              targetNames: pausedMentions.map(({ id }) => nameOf(id))
            }
          }) !== null || noticed
      }
      if (batchOverflow.length > 0) {
        noticed =
          appendHandoffNoticeLocked(groups, {
            ...noticeBase,
            notice: {
              reason: 'hop_limit',
              speakerBotId: turn.botId,
              speakerName: turn.botName,
              targetNames: batchOverflow.map(({ id }) => nameOf(id)),
              maxHops: MAX_GROUP_MENTION_HANDOFF_HOPS
            }
          }) !== null || noticed
      }
      if (clarificationScopeBlocked.length > 0) {
        noticed =
          appendHandoffNoticeLocked(groups, {
            ...noticeBase,
            notice: {
              reason: 'clarification_scope',
              speakerBotId: turn.botId,
              speakerName: turn.botName,
              targetNames: clarificationScopeBlocked.map(({ id }) => nameOf(id))
            }
          }) !== null || noticed
      }
      if (loopBlocked.length > 0) {
        noticed =
          appendHandoffNoticeLocked(groups, {
            ...noticeBase,
            notice: {
              reason: 'loop_blocked',
              speakerBotId: turn.botId,
              speakerName: turn.botName,
              targetNames: loopBlocked.map(({ id }) => nameOf(id))
            }
          }) !== null || noticed
      }
    }

    const settleWithoutTargets = async (): Promise<BotGroupMessage[]> => {
      groups.store.transaction(() => {
        markHandedOff(
          groups,
          message.id,
          turn.operationId,
          [],
          undefined,
          undefined,
          reply.saved,
          settlementMeta
        )
        appendNotices()
      })
      if (noticed || settlementMeta.clarificationNeeded || settlementMeta.fullReplyPath) {
        groups.changed(groupId)
      }
      if (isClarificationWake && !wakeAlreadyConverged) {
        const converged = await tryConvergeFanoutLocked(groups, {
          groupId,
          threadId,
          rootRequestId,
          rootSequence,
          fanoutParentOpId: turn.operationId,
          triggerBotId: turn.botId,
          triggerBotName: turn.botName
        })
        if (converged) {
          return [converged]
        }
      }
      return convergeIfBranchDone()
    }

    if (targets.length === 0) {
      return settleWithoutTargets()
    }

    const childFanoutParentOpId =
      fanoutParentOpId ?? (speakerIsDispatcher ? turn.operationId : undefined)
    const nextHops = isClarificationWake
      ? Math.min(currentHops + 1, MAX_GROUP_MENTION_HANDOFF_HOPS)
      : currentHops + 1
    const { turns, contexts } = await reserveGroupTurns(groups, room, threadId, bots, targets)
    if (turns.length === 0) {
      return settleWithoutTargets()
    }
    for (const woken of turns) {
      const start = named.find(({ id }) => id === woken.botId)?.start ?? 0
      const context = contexts.get(woken.operationId)
      if (context !== undefined) {
        contexts.set(woken.operationId, withNamingReply(context, turn, reply, start))
      }
    }
    const place = { groupId, ...(threadId ? { threadId } : {}), rootRequestId, rootSequence }
    const speaker = { kind: 'bot' as const, id: turn.botId, name: turn.botName }
    const stored: BotGroupMessage[] = []
    groups.store.transaction(() => {
      markHandedOff(
        groups,
        message.id,
        turn.operationId,
        targets,
        rootRequestId,
        nextHops,
        reply.saved,
        settlementMeta
      )
      appendNotices()
      for (const woken of turns) {
        stored.push(
          groups.store.append(
            {
              ...place,
              id: `handoff:${turn.operationId}:${woken.botId}`,
              author: speaker,
              text: `${turn.botName} asked ${woken.botName}`,
              createdAt: Date.now(),
              requester: { id: turn.botId, name: turn.botName },
              mentioned: true,
              ...(childFanoutParentOpId ? { fanoutParentOpId: childFanoutParentOpId } : {}),
              ...(currentMessage.clarificationRound
                ? { clarificationRound: currentMessage.clarificationRound }
                : {}),
              ...(peerClosureTargetIds.has(woken.botId) ? { peerClosureReturn: true as const } : {}),
              ...(peerClarificationAskTargetIds.has(woken.botId)
                ? { peerClarificationAsk: true as const }
                : {}),
              handoffs: nextHops,
              turns: [woken]
            },
            contexts
          )
        )
      }
    })
    groups.changed(groupId)
    return stored
  })
  for (const line of woken) {
    for (const wokenTurn of line.turns) {
      void deliverTurn(groups, line, wokenTurn)
    }
  }
}

/** Records that a member's turn sent a peer request to `botId`; a send from no room turn has none. */
export function noteGroupTurnMailed(
  groups: BotGroupRuntime,
  operationId: string | undefined,
  botId: string
): void {
  const message = operationId ? groups.store.operationMessage(operationId) : null
  if (!message) {
    return
  }
  groups.store.update({
    ...message,
    turns: message.turns.map((turn) =>
      turn.operationId === operationId && !turn.mailed?.includes(botId)
        ? { ...turn, mailed: [...(turn.mailed ?? []), botId] }
        : turn
    )
  })
}

function markHandedOff(
  groups: BotGroupRuntime,
  messageId: string,
  operationId: string,
  handedOff: string[],
  rootRequestId?: string,
  nextHops?: number,
  replySaved?: string,
  meta?: TurnSettlementMeta
): void {
  const source = groups.store.message(messageId)
  if (source) {
    groups.store.update({
      ...source,
      ...(rootRequestId === messageId && nextHops !== undefined ? { handoffs: nextHops } : {}),
      turns: source.turns.map((turn) =>
        turn.operationId === operationId
          ? {
              ...turn,
              handedOff,
              ...(turn.reply === undefined && replySaved !== undefined ? { reply: replySaved } : {}),
              ...(meta?.clarificationNeeded ? { clarificationNeeded: true as const } : {}),
              ...(meta?.clarificationQuestion
                ? { clarificationQuestion: meta.clarificationQuestion }
                : {}),
              ...(meta?.fullReplyPath ? { fullReplyPath: meta.fullReplyPath } : {})
            }
          : turn
      )
    })
  }
  if (rootRequestId && rootRequestId !== messageId && nextHops !== undefined) {
    const root = groups.store.message(rootRequestId)
    if (root) {
      groups.store.update({ ...root, handoffs: nextHops })
    }
  }
}

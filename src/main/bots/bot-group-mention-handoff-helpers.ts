// Helper utilities for War-Room mention handoffs: root-batch relay precedence, early spill, synthesis lock, clarification asks.
import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import { detectSpecialistClarificationRequest } from './bot-group-clarification'
import { appendHandoffNoticeLocked } from './bot-group-convergence'
import {
  MAX_GROUP_MENTION_HANDOFF_HOPS,
  type MentionCandidate
} from './bot-group-mention-handoff-guard'
import {
  markHandedOffAtomic,
  type PendingMentionRelayWithFanout,
  type TurnSettlementMeta
} from './bot-group-mention-relay'
import type { BotGroupRuntime } from './bot-group-runtime'
import {
  TRANSCRIPT_SPILL_EARLY_THRESHOLD_CHARS,
  scrubClarificationSnippet,
  spillBotGroupReplyTranscript
} from './bot-group-transcript-spill'

// ASCII-only regex matching standby/waiting root-batch acknowledgements in EN/ZH/ZH-Hant.
const ROOT_BATCH_STANDBY_RE =
  /\b(?:waiting\s+for|standing\s+by|stand\s+by|awaiting|once\s+\S+\s+(?:posts?|finishes?|completes?|shares?))\b|(?:\u7b49\u5f85|\u7b49\u5019|\u5c31\u4f4d|\u5f85\u547d|\u7b49[^\n]{0,24}(?:\u5b8c\u6210|\u53d1\u5e03|\u767c\u5e03|\u5206\u914d|\u6d3e\u53d1|\u6d3e\u767c|\u6574\u7406))/i

export function isRootBatchStandbyReply(text: string): boolean {
  return ROOT_BATCH_STANDBY_RE.test(text)
}

/**
 * Selects the highest-priority eligible deferred mention relay to drain when a member finishes its turn (R4-03).
 * Priority order (highest first):
 *  3. Dispatcher/Lead fan-out relay (`fanoutParentOpId` + `fromDispatcher`)
 *  2. Fan-out branch relay (`fanoutParentOpId`)
 *  1. Dispatcher/Lead single-target relay (`fromDispatcher`)
 *  0. Peer-to-peer relay
 * Within the winning priority tier, picks the most recently queued relay (LIFO).
 */
export function selectHighestPriorityDeferredRelay(
  eligible: readonly PendingMentionRelayWithFanout[]
): PendingMentionRelayWithFanout | undefined {
  let best: PendingMentionRelayWithFanout | undefined
  let bestScore = -1
  for (const relay of eligible) {
    const score = (relay.fanoutParentOpId ? 2 : 0) + (relay.fromDispatcher === true ? 1 : 0)
    if (score >= bestScore) {
      best = relay
      bestScore = score
    }
  }
  return best
}

/**
 * Decides which pending relays targeting `speaker` suppress a reciprocal `@mention` vs are superseded
 * by `speaker`'s outward handoff on a concurrent owner root batch (R3-04).
 */
export async function resolveRootBatchRelayPrecedence(input: {
  rawMentions: readonly MentionCandidate[]
  pendingRelaysForSelf: readonly PendingMentionRelayWithFanout[]
  isOwnerConcurrentRootBatch: boolean
  speakerIsDispatcher: boolean
  maskedReply: string
  isDispatcherBot: (botId: string) => Promise<boolean>
}): Promise<{ relaySenders: Set<string>; supersededRelaySenders: Set<string> }> {
  const relaySenders = new Set<string>()
  const supersededRelaySenders = new Set<string>()
  if (input.pendingRelaysForSelf.length === 0) {
    return { relaySenders, supersededRelaySenders }
  }
  if (!input.isOwnerConcurrentRootBatch) {
    for (const relay of input.pendingRelaysForSelf) {
      relaySenders.add(relay.fromBotId)
    }
    return { relaySenders, supersededRelaySenders }
  }
  const mentionedIds = new Set(input.rawMentions.map((m) => m.id))
  const speakerIsStandby = isRootBatchStandbyReply(input.maskedReply)
  for (const relay of input.pendingRelaysForSelf) {
    if (!mentionedIds.has(relay.fromBotId)) {
      continue
    }
    const relayFromDispatcher =
      Boolean(relay.fanoutParentOpId) ||
      relay.fromDispatcher === true ||
      (await input.isDispatcherBot(relay.fromBotId))
    if (input.speakerIsDispatcher && !relayFromDispatcher) {
      supersededRelaySenders.add(relay.fromBotId)
      continue
    }
    if (!input.speakerIsDispatcher && relayFromDispatcher) {
      relaySenders.add(relay.fromBotId)
      continue
    }
    // Equal dispatcher role (e.g. leaderless 2-member peer room): standby yields to substantive handoff.
    const relayIsStandby = isRootBatchStandbyReply(relay.reply.full)
    if (speakerIsStandby && !relayIsStandby) {
      relaySenders.add(relay.fromBotId)
    } else {
      supersededRelaySenders.add(relay.fromBotId)
    }
  }
  return { relaySenders, supersededRelaySenders }
}

export async function maybeSpillEarlyReplyLocked(
  groups: BotGroupRuntime,
  room: BotGroup,
  root: BotGroupMessage,
  currentMessage: BotGroupMessage,
  turn: BotGroupTurn,
  replyFull: string,
  speakerActive: boolean,
  existingPath: string | undefined
): Promise<string | undefined> {
  const shouldSpill =
    speakerActive &&
    !existingPath &&
    ((Boolean(currentMessage.fanoutParentOpId) &&
      replyFull.length > TRANSCRIPT_SPILL_EARLY_THRESHOLD_CHARS) ||
      replyFull.length > 16_000)
  if (!shouldSpill) {
    return existingPath
  }
  const spilled = await spillBotGroupReplyTranscript(groups, room, root, turn, replyFull).catch(
    () => null
  )
  return spilled ? spilled.relativePath : existingPath
}

export function settleSynthesisLockedTurn(
  groups: BotGroupRuntime,
  input: {
    messageId: string
    turn: BotGroupTurn
    replySaved: string
    rawMentions: readonly MentionCandidate[]
    nameOf: (id: string) => string
    noticeBase: {
      groupId: string
      threadId: string | undefined
      rootRequestId: string
      rootSequence: number
      operationId: string
    }
    baseMeta: TurnSettlementMeta
  }
): void {
  let noticed = false
  if (input.rawMentions.length > 0) {
    console.warn('[bot-groups] mention handoff blocked: terminal synthesis turn is locked', {
      groupId: input.noticeBase.groupId,
      threadId: input.noticeBase.threadId ?? null,
      rootRequestId: input.noticeBase.rootRequestId,
      speakerBotId: input.turn.botId,
      skippedBotIds: input.rawMentions.map(({ id }) => id)
    })
    groups.store.transaction(() => {
      markHandedOffAtomic(
        groups,
        input.messageId,
        input.turn.operationId,
        [],
        undefined,
        undefined,
        input.replySaved,
        input.baseMeta
      )
      noticed =
        appendHandoffNoticeLocked(groups, {
          ...input.noticeBase,
          notice: {
            reason: 'synthesis_locked',
            speakerBotId: input.turn.botId,
            speakerName: input.turn.botName,
            targetNames: input.rawMentions.map(({ id }) => input.nameOf(id))
          }
        }) !== null
    })
  } else {
    markHandedOffAtomic(
      groups,
      input.messageId,
      input.turn.operationId,
      [],
      undefined,
      undefined,
      input.replySaved,
      input.baseMeta
    )
  }
  if (noticed || input.baseMeta.fullReplyPath) {
    groups.changed(input.noticeBase.groupId)
  }
}

export async function resolveFanoutClarificationSettlement(input: {
  fanoutParentOpId: string | undefined
  fanoutDispatcherBotId: string | null
  fanoutParentBotName: string | undefined
  botById: ReadonlyMap<string, Bot>
  requesterId: string | undefined
  candidates: readonly MentionCandidate[]
  maskedReply: string
  baseMeta: TurnSettlementMeta
}): Promise<{ outwardCandidates: readonly MentionCandidate[]; settlementMeta: TurnSettlementMeta }> {
  const convergenceReturnBotIds = new Set<string>()
  if (input.fanoutParentOpId) {
    if (input.fanoutDispatcherBotId) {
      convergenceReturnBotIds.add(input.fanoutDispatcherBotId)
    }
    if (input.requesterId) {
      convergenceReturnBotIds.add(input.requesterId)
    }
  }
  const mentionsDispatcher = Boolean(
    input.fanoutDispatcherBotId &&
      input.candidates.some(({ id }) => id === input.fanoutDispatcherBotId)
  )
  const rawOutwardCandidates =
    convergenceReturnBotIds.size > 0
      ? input.candidates.filter(({ id }) => !convergenceReturnBotIds.has(id))
      : input.candidates
  const dispatcherBot = input.fanoutDispatcherBotId
    ? input.botById.get(input.fanoutDispatcherBotId)
    : undefined
  const leadNames = [
    ...(input.fanoutParentBotName ? [input.fanoutParentBotName] : []),
    ...(dispatcherBot?.org?.title ? [dispatcherBot.org.title] : [])
  ]
  const clarification = input.fanoutParentOpId
    ? detectSpecialistClarificationRequest(input.maskedReply, {
        mentionsDispatcher,
        hasOutwardTargets: rawOutwardCandidates.length > 0,
        leadNames
      })
    : { needed: false }
  const scrubbedQuestion = clarification.needed
    ? await scrubClarificationSnippet(clarification.question)
    : undefined
  const settlementMeta: TurnSettlementMeta = {
    ...input.baseMeta,
    ...(clarification.needed
      ? {
          clarificationNeeded: true as const,
          ...(scrubbedQuestion ? { clarificationQuestion: scrubbedQuestion } : {})
        }
      : {})
  }
  return {
    outwardCandidates: clarification.needed ? [] : rawOutwardCandidates,
    settlementMeta
  }
}

export function extractPeerClarificationAskTargets(input: {
  fanoutParentOpId: string | undefined
  speakerIsDispatcher: boolean
  peerClosureTargetIds: Set<string>
  currentHops: number
  maskedReply: string
  nameOf: (id: string) => string
}): Set<string> {
  const askTargets = new Set<string>()
  if (
    !input.fanoutParentOpId &&
    !input.speakerIsDispatcher &&
    input.peerClosureTargetIds.size > 0 &&
    input.currentHops + 1 < MAX_GROUP_MENTION_HANDOFF_HOPS
  ) {
    const peerAsk = detectSpecialistClarificationRequest(input.maskedReply, {
      mentionsDispatcher: true,
      hasOutwardTargets: false,
      leadNames: [...input.peerClosureTargetIds].map((id) => input.nameOf(id))
    })
    if (peerAsk.needed) {
      for (const id of input.peerClosureTargetIds) {
        askTargets.add(id)
        input.peerClosureTargetIds.delete(id)
      }
    }
  }
  return askTargets
}

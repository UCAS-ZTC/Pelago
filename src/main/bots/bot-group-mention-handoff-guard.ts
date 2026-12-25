// Hop-limit, bounded natural peer relay, and clarification re-dispatch guards for group @mention handoffs.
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
  /** Directed automated handoff edges `${fromBotId}->${toBotId}` already dispatched under `rootRequestId`. */
  directedEdges: Set<string>
  /** Count of automated mention-wakes each bot has already received under `rootRequestId`. */
  mentionedWakeCounts: Map<string, number>
  /** All messages under `rootRequestId` sorted by sequence. */
  relatedMessages: BotGroupMessage[]
  /** Bots that initiated a handoff chain eventually reaching `speakerBotId` (true closure targets). */
  upstreamOriginatorBotIds: Set<string>
}

function collectUpstreamOriginators(
  directedEdges: ReadonlySet<string>,
  speakerBotId: string
): Set<string> {
  const incoming = new Map<string, string[]>()
  for (const edge of directedEdges) {
    const sep = edge.indexOf('->')
    if (sep <= 0) {
      continue
    }
    const from = edge.slice(0, sep)
    const to = edge.slice(sep + 2)
    const list = incoming.get(to) ?? []
    list.push(from)
    incoming.set(to, list)
  }
  const upstream = new Set<string>()
  const queue: string[] = [speakerBotId]
  while (queue.length > 0) {
    const cur = queue.shift()!
    for (const prev of incoming.get(cur) ?? []) {
      if (prev !== speakerBotId && !upstream.has(prev)) {
        upstream.add(prev)
        queue.push(prev)
      }
    }
  }
  return upstream
}

/**
 * Computes the per-branch handoff hop depth, total handoffs, visited bots, directed handoff edges,
 * and per-bot mention-wake counts under `rootRequestId` (reset naturally on every new human post).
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
  const directedEdges = new Set<string>()
  const mentionedWakeCounts = new Map<string, number>()
  let speakerMentionedHop = 0
  let totalHandoffs = 0

  for (const entry of related) {
    for (const turn of entry.turns) {
      visitedBotIds.add(turn.botId)
      for (const handedId of turn.handedOff ?? []) {
        visitedBotIds.add(handedId)
      }
    }
    if (entry.mentioned && !entry.synthesis && !entry.clarificationWake) {
      totalHandoffs += 1
      if (entry.requester) {
        visitedBotIds.add(entry.requester.id)
      }
      const entryHop = entry.handoffs ?? 1
      for (const turn of entry.turns) {
        if (entry.requester) {
          directedEdges.add(`${entry.requester.id}->${turn.botId}`)
        }
        mentionedWakeCounts.set(turn.botId, (mentionedWakeCounts.get(turn.botId) ?? 0) + 1)
        if (turn.botId === speakerBotId && entryHop > speakerMentionedHop) {
          speakerMentionedHop = entryHop
        }
      }
    } else if (entry.clarificationWake) {
      const entryHop = entry.handoffs ?? 1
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
      : message.mentioned || message.clarificationWake
        ? (message.handoffs ?? 1)
        : speakerMentionedHop
  return {
    currentHops: chainHop,
    totalHandoffs,
    visitedBotIds,
    directedEdges,
    mentionedWakeCounts,
    relatedMessages: related,
    upstreamOriginatorBotIds: collectUpstreamOriginators(directedEdges, speakerBotId)
  }
}

export type MentionCandidate = { id: string; start: number }

export type AllowedMentionSelection = {
  named: MentionCandidate[]
  loopBlocked: MentionCandidate[]
  /** Sibling targets currently running an unsettled turn in the same root request (eligible for deferred relay). */
  deferredActiveTargets: MentionCandidate[]
  /** Non-pending teammates mentioned during a clarification wake (surfaced transparently instead of silently dropped). */
  clarificationScopeBlocked: MentionCandidate[]
  /** Targets permitted specifically via bounded natural peer closure (`B -> @A` back to originator). */
  peerClosureTargetIds: Set<string>
}

/**
 * Selects which outward `@Name` candidates may be woken without creating infinite ping-pong:
 * - On a Lead `clarificationWake`, ONLY `clarificationAllowedBotIds` may be dispatched; citing an
 *   already-settled sibling in passing while dispatching a pending bot stays quiet, whereas naming
 *   an unrelated unvisited teammate (or dispatching zero pending bots) emits `clarification_scope`.
 * - Otherwise, fresh (unvisited) teammates are allowed.
 * - In leaderless peer rooms (`!fanoutParentOpId && !isDispatcher`), a single return reply back to
 *   an originator (`B -> @A`) is permitted when edge `B->A` has not fired yet and `A` has not yet
 *   been woken by an automated mention (`mentionedWakeCount === 0`), and when `B` asked a clarifying
 *   question (`isPeerClarificationAsk`), `A` gets one bounded answer back to `B` within hop limit.
 */
export function selectAllowedMentionTargets(input: {
  outwardCandidates: readonly MentionCandidate[]
  speakerBotId: string
  state: GroupMentionHandoffState
  activeUnsettledBotIds: ReadonlySet<string>
  isClarificationWake: boolean
  clarificationAllowedBotIds: ReadonlySet<string>
  allowBoundedPeerReturn: boolean
  /** True when the current message is an owner root post that simultaneously woke multiple members. */
  allowRootBatchEarlySettledHandoff?: boolean
  /** True when a dispatcher is fanning out to >=2 targets (preserve fan-in convergence instead of peerClosureReturn). */
  isMultiTargetDispatcherFanout?: boolean
  isPeerClarificationAsk?: boolean
  requesterBotId?: string
  /** When a lead/chief passively responds to a `mentioned: true` peer handoff, allow one bounded closure return to the requester. */
  passivePeerReturnTargetId?: string
}): AllowedMentionSelection {
  const {
    outwardCandidates,
    speakerBotId,
    state,
    activeUnsettledBotIds,
    isClarificationWake,
    clarificationAllowedBotIds,
    allowBoundedPeerReturn,
    allowRootBatchEarlySettledHandoff,
    isMultiTargetDispatcherFanout,
    isPeerClarificationAsk,
    requesterBotId,
    passivePeerReturnTargetId
  } = input
  const named: MentionCandidate[] = []
  const loopBlocked: MentionCandidate[] = []
  const deferredActiveTargets: MentionCandidate[] = []
  const clarificationScopeBlocked: MentionCandidate[] = []
  const peerClosureTargetIds = new Set<string>()

  if (isClarificationWake) {
    const nonPending: MentionCandidate[] = []
    for (const candidate of outwardCandidates) {
      if (activeUnsettledBotIds.has(candidate.id)) {
        continue
      }
      if (clarificationAllowedBotIds.has(candidate.id)) {
        named.push(candidate)
      } else {
        nonPending.push(candidate)
      }
    }
    for (const candidate of nonPending) {
      if (named.length === 0 || !state.visitedBotIds.has(candidate.id)) {
        clarificationScopeBlocked.push(candidate)
      }
    }
    return {
      named,
      loopBlocked,
      deferredActiveTargets,
      clarificationScopeBlocked,
      peerClosureTargetIds
    }
  }

  for (const candidate of outwardCandidates) {
    const { id } = candidate
    if (!state.visitedBotIds.has(id)) {
      named.push(candidate)
      continue
    }
    if (
      activeUnsettledBotIds.has(id) &&
      id !== speakerBotId &&
      !state.directedEdges.has(`${speakerBotId}->${id}`) &&
      (state.mentionedWakeCounts.get(id) ?? 0) === 0 &&
      state.currentHops < MAX_GROUP_MENTION_HANDOFF_HOPS
    ) {
      deferredActiveTargets.push(candidate)
      continue
    }
    // R2-11: In an owner-posted concurrent root batch (`@A ... @B`), if downstream sibling `id`
    // settled slightly before `speakerBotId`, allow ONE bounded handoff carrying `speakerBotId`'s output
    // so completion order never triggers a premature `loop_blocked` deadlock.
    if (
      allowRootBatchEarlySettledHandoff &&
      id !== speakerBotId &&
      !activeUnsettledBotIds.has(id) &&
      !state.directedEdges.has(`${speakerBotId}->${id}`) &&
      (state.mentionedWakeCounts.get(id) ?? 0) === 0 &&
      state.currentHops < MAX_GROUP_MENTION_HANDOFF_HOPS
    ) {
      named.push(candidate)
      if (!isMultiTargetDispatcherFanout) {
        peerClosureTargetIds.add(id)
      }
      continue
    }
    if (
      allowBoundedPeerReturn &&
      isPeerClarificationAsk &&
      requesterBotId &&
      id === requesterBotId &&
      id !== speakerBotId &&
      !activeUnsettledBotIds.has(id) &&
      (state.mentionedWakeCounts.get(id) ?? 0) <= 1 &&
      state.currentHops < MAX_GROUP_MENTION_HANDOFF_HOPS
    ) {
      named.push(candidate)
      continue
    }
    if (
      passivePeerReturnTargetId &&
      id === passivePeerReturnTargetId &&
      id !== speakerBotId &&
      !activeUnsettledBotIds.has(id) &&
      !state.directedEdges.has(`${speakerBotId}->${id}`) &&
      (state.mentionedWakeCounts.get(id) ?? 0) === 0 &&
      state.currentHops < MAX_GROUP_MENTION_HANDOFF_HOPS
    ) {
      named.push(candidate)
      peerClosureTargetIds.add(id)
      continue
    }
    if (
      allowBoundedPeerReturn &&
      id !== speakerBotId &&
      !activeUnsettledBotIds.has(id) &&
      !state.directedEdges.has(`${speakerBotId}->${id}`) &&
      (state.mentionedWakeCounts.get(id) ?? 0) === 0
    ) {
      named.push(candidate)
      if (state.upstreamOriginatorBotIds.has(id)) {
        peerClosureTargetIds.add(id)
      }
      continue
    }
    if (!activeUnsettledBotIds.has(id)) {
      loopBlocked.push(candidate)
    }
  }

  return {
    named,
    loopBlocked,
    deferredActiveTargets,
    clarificationScopeBlocked,
    peerClosureTargetIds
  }
}

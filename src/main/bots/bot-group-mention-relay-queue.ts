// Bounded deferred @mention relay queue, root-batch precedence, and cleanup/recovery helpers.
import type { Bot } from '../../shared/bot-types'
import type { BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import { startsBotGroupRequest } from '../../shared/bots/bot-group-schema'
import {
  collectRootRequestMessages,
  type MentionCandidate
} from './bot-group-mention-handoff-guard'
import type { GroupMemberReply } from './bot-group-mention-text'
import type { BotGroupRuntime, PendingMentionRelay } from './bot-group-runtime'

/** Maximum lifetime for an undrained deferred @mention relay before automatic eviction. */
export const PENDING_MENTION_RELAY_TTL_MS = 30 * 60 * 1_000
/** Maximum distinct `(groupId, threadId, rootRequestId)` relay buckets kept in memory. */
export const MAX_PENDING_MENTION_RELAY_KEYS = 256
/** Maximum queued relays per root request bucket. */
export const MAX_PENDING_MENTION_RELAYS_PER_KEY = 32

export type PendingMentionRelayWithFanout = PendingMentionRelay & {
  /** Preserved when a dispatcher fans out to >=2 members so deferred relays still converge for synthesis. */
  readonly fanoutParentOpId?: string
  /** True when queued by a War-Room dispatcher/lead so non-dispatcher standby mentions yield to it. */
  readonly fromDispatcher?: boolean
}

export type DroppedRelayFanoutRef = {
  readonly groupId: string
  readonly threadId: string | undefined
  readonly rootRequestId: string
  readonly rootSequence: number
  readonly fanoutParentOpId: string
}

const fallbackRelayQueues = new WeakMap<object, Map<string, PendingMentionRelayWithFanout[]>>()

export function getPendingMentionRelayMap(
  groups: BotGroupRuntime
): Map<string, PendingMentionRelayWithFanout[]> {
  const direct = (
    groups as { pendingMentionRelays?: Map<string, PendingMentionRelayWithFanout[]> }
  ).pendingMentionRelays
  if (direct) {
    return direct
  }
  let map = fallbackRelayQueues.get(groups)
  if (!map) {
    map = new Map()
    fallbackRelayQueues.set(groups, map)
  }
  return map
}

const relayKey = (groupId: string, threadId: string | undefined, rootRequestId: string) =>
  `${groupId}\0${threadId ?? ''}\0${rootRequestId}`

/** Evicts expired relays and bounds map cardinality so orphaned entries never leak memory. */
export function pruneExpiredPendingMentionRelays(
  groups: BotGroupRuntime,
  now = Date.now()
): void {
  const map = getPendingMentionRelayMap(groups)
  if (map.size === 0) {
    return
  }
  for (const [key, list] of map) {
    const fresh = list.filter((entry) => now - entry.completedAt <= PENDING_MENTION_RELAY_TTL_MS)
    if (fresh.length === 0) {
      map.delete(key)
    } else if (fresh.length !== list.length) {
      map.set(key, fresh)
    }
  }
  while (map.size > MAX_PENDING_MENTION_RELAY_KEYS) {
    const oldestKey = map.keys().next().value
    if (oldestKey === undefined) {
      break
    }
    map.delete(oldestKey)
  }
}

export function queuePendingMentionRelaysLocked(
  groups: BotGroupRuntime,
  input: {
    groupId: string
    threadId: string | undefined
    rootRequestId: string
    rootSequence: number
    turn: BotGroupTurn
    reply: GroupMemberReply
    targets: readonly MentionCandidate[]
    fanoutParentOpId?: string
    fromDispatcher?: boolean
  }
): void {
  if (input.targets.length === 0) {
    return
  }
  const now = Date.now()
  pruneExpiredPendingMentionRelays(groups, now)
  const map = getPendingMentionRelayMap(groups)
  const key = relayKey(input.groupId, input.threadId, input.rootRequestId)
  const list = map.get(key) ?? []
  for (const target of input.targets) {
    if (list.some((r) => r.fromBotId === input.turn.botId && r.targetBotId === target.id)) {
      continue
    }
    if (list.length >= MAX_PENDING_MENTION_RELAYS_PER_KEY) {
      const dropIndex = list.findIndex((r) => !r.fanoutParentOpId && r.fromDispatcher !== true)
      list.splice(dropIndex === -1 ? 0 : dropIndex, 1)
    }
    list.push({
      groupId: input.groupId,
      threadId: input.threadId,
      rootRequestId: input.rootRequestId,
      rootSequence: input.rootSequence,
      fromBotId: input.turn.botId,
      fromBotName: input.turn.botName,
      fromOperationId: input.turn.operationId,
      targetBotId: target.id,
      mentionStart: target.start,
      reply: input.reply,
      completedAt: now,
      ...(input.fanoutParentOpId ? { fanoutParentOpId: input.fanoutParentOpId } : {}),
      ...(input.fromDispatcher ? { fromDispatcher: true } : {})
    })
  }
  // Refresh key insertion order so active rooms stay newest during capacity eviction.
  map.delete(key)
  map.set(key, list)
  pruneExpiredPendingMentionRelays(groups, now)
}

export function takePendingMentionRelaysForTarget(
  groups: BotGroupRuntime,
  groupId: string,
  threadId: string | undefined,
  rootRequestId: string,
  targetBotId: string
): PendingMentionRelayWithFanout[] {
  pruneExpiredPendingMentionRelays(groups)
  const map = getPendingMentionRelayMap(groups)
  const key = relayKey(groupId, threadId, rootRequestId)
  const list = map.get(key)
  if (!list || list.length === 0) {
    return []
  }
  const matched: PendingMentionRelayWithFanout[] = []
  const remaining: PendingMentionRelayWithFanout[] = []
  for (const entry of list) {
    ;(entry.targetBotId === targetBotId ? matched : remaining).push(entry)
  }
  if (remaining.length === 0) {
    map.delete(key)
  } else {
    map.set(key, remaining)
  }
  return matched
}

export function hasPendingMentionRelaysForTarget(
  groups: BotGroupRuntime,
  groupId: string,
  threadId: string | undefined,
  rootRequestId: string,
  targetBotId: string
): boolean {
  pruneExpiredPendingMentionRelays(groups)
  const map = getPendingMentionRelayMap(groups)
  const list = map.get(relayKey(groupId, threadId, rootRequestId))
  return Boolean(list?.some((entry) => entry.targetBotId === targetBotId))
}

/**
 * Removes all queued relays targeting `targetBotId` under the specified room/thread/root scope
 * and returns distinct affected `fanoutParentOpId` descriptors so callers can unblock convergence.
 */
export function dropPendingMentionRelaysForTargetLocked(
  groups: BotGroupRuntime,
  filter: {
    groupId: string
    threadId?: string
    allThreads?: boolean
    rootRequestId?: string
    targetBotId: string
  }
): DroppedRelayFanoutRef[] {
  pruneExpiredPendingMentionRelays(groups)
  const map = getPendingMentionRelayMap(groups)
  const affectedByOp = new Map<string, DroppedRelayFanoutRef>()
  const inspectKey = (key: string) => {
    const list = map.get(key)
    if (!list || list.length === 0) {
      return
    }
    const remaining: PendingMentionRelayWithFanout[] = []
    for (const entry of list) {
      const matchesScope =
        entry.groupId === filter.groupId &&
        (filter.allThreads === true || entry.threadId === filter.threadId) &&
        (filter.rootRequestId === undefined || entry.rootRequestId === filter.rootRequestId)
      if (matchesScope && entry.targetBotId === filter.targetBotId) {
        if (entry.fanoutParentOpId && !affectedByOp.has(entry.fanoutParentOpId)) {
          affectedByOp.set(entry.fanoutParentOpId, {
            groupId: entry.groupId,
            threadId: entry.threadId,
            rootRequestId: entry.rootRequestId,
            rootSequence: entry.rootSequence,
            fanoutParentOpId: entry.fanoutParentOpId
          })
        }
      } else {
        remaining.push(entry)
      }
    }
    if (remaining.length === 0) {
      map.delete(key)
    } else if (remaining.length !== list.length) {
      map.set(key, remaining)
    }
  }

  if (filter.rootRequestId !== undefined && filter.allThreads !== true) {
    inspectKey(relayKey(filter.groupId, filter.threadId, filter.rootRequestId))
  } else {
    for (const key of map.keys()) {
      inspectKey(key)
    }
  }
  return [...affectedByOp.values()]
}

/** Clears all queued relays for a room/thread (whole-room stop) or entire group (group deletion). */
export function clearPendingMentionRelaysForRoomLocked(
  groups: BotGroupRuntime,
  groupId: string,
  threadId?: string,
  allThreads = false
): void {
  const map = getPendingMentionRelayMap(groups)
  const prefix = allThreads ? `${groupId}\0` : `${groupId}\0${threadId ?? ''}\0`
  for (const key of map.keys()) {
    if (key.startsWith(prefix)) {
      map.delete(key)
    }
  }
}

/**
 * Returns true when at least one live deferred relay belonging to `fanoutParentOpId` is still
 * queued waiting for an unsettled sibling's initial turn to finish before dispatching.
 */
export function hasPendingMentionRelaysForFanoutParent(
  groups: BotGroupRuntime,
  input: {
    groupId: string
    threadId: string | undefined
    rootRequestId: string
    fanoutParentOpId: string
    relatedMessages: readonly BotGroupMessage[]
    bots: readonly Bot[]
    active: (botId: string) => boolean
  }
): boolean {
  pruneExpiredPendingMentionRelays(groups)
  const map = getPendingMentionRelayMap(groups)
  const list = map.get(relayKey(input.groupId, input.threadId, input.rootRequestId))
  if (!list || list.length === 0) {
    return false
  }
  const unsettledBotIds = new Set<string>()
  for (const entry of input.relatedMessages) {
    for (const t of entry.turns) {
      if (
        t.handedOff === undefined &&
        t.error === undefined &&
        t.reply === undefined &&
        !t.revoked
      ) {
        unsettledBotIds.add(t.botId)
      }
    }
  }
  return list.some(
    (entry) =>
      entry.fanoutParentOpId === input.fanoutParentOpId &&
      unsettledBotIds.has(entry.targetBotId) &&
      input.active(entry.targetBotId) &&
      input.bots.find((b) => b.id === entry.targetBotId)?.paused !== true
  )
}

/** Checks whether a fan-out parent has zero remaining live deferred relays waiting on other siblings. */
export function canConvergeFanoutWithoutPendingRelays(
  groups: BotGroupRuntime,
  input: {
    groupId: string
    threadId: string | undefined
    rootRequestId: string
    rootSequence: number
    fanoutParentOpId: string
  }
): boolean {
  const root = groups.store.message(input.rootRequestId)
  if (!root || !startsBotGroupRequest(root)) {
    return true
  }
  const room = groups.store.room(input.groupId, input.threadId)
  const bots = groups.runtime.bots.list()
  const relatedMessages = collectRootRequestMessages(
    groups.store,
    input.groupId,
    input.threadId,
    input.rootRequestId,
    input.rootSequence,
    root
  )
  return !hasPendingMentionRelaysForFanoutParent(groups, {
    groupId: input.groupId,
    threadId: input.threadId,
    rootRequestId: input.rootRequestId,
    fanoutParentOpId: input.fanoutParentOpId,
    relatedMessages,
    bots,
    active: (botId) =>
      room.members.some(
        (m) => m.botId === botId && (m.stoppedThroughSequence ?? 0) < input.rootSequence
      )
  })
}

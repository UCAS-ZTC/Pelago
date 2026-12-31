// Fan-out convergence and cleanup helpers over durable SQLite-backed deferred @mention relays.
import type { Bot } from '../../shared/bot-types'
import type { BotGroupMessage } from '../../shared/bots/bot-group'
import { startsBotGroupRequest } from '../../shared/bots/bot-group-schema'
import {
  deleteBotGroupPendingRelays,
  listBotGroupPendingRelays
} from '../runtime/orchestration/db/bot-groups/bot-group-pending-relays-db'
import { collectRootRequestMessages } from './bot-group-mention-handoff-guard'
import {
  getPendingMentionRelayMap,
  getRelayDbConn,
  relayKey,
  toPendingMentionRelay,
  type DroppedRelayFanoutRef,
  type PendingMentionRelayWithFanout
} from './bot-group-mention-relay-queue'
import type { BotGroupRuntime } from './bot-group-runtime'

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
  const affectedByOp = new Map<string, DroppedRelayFanoutRef>()
  const recordAffected = (entry: PendingMentionRelayWithFanout) => {
    if (entry.fanoutParentOpId && !affectedByOp.has(entry.fanoutParentOpId)) {
      affectedByOp.set(entry.fanoutParentOpId, {
        groupId: entry.groupId,
        threadId: entry.threadId,
        rootRequestId: entry.rootRequestId,
        rootSequence: entry.rootSequence,
        fanoutParentOpId: entry.fanoutParentOpId
      })
    }
  }
  const conn = getRelayDbConn(groups)
  if (conn) {
    const matched = listBotGroupPendingRelays(conn, filter).map(toPendingMentionRelay)
    for (const entry of matched) {
      recordAffected(entry)
    }
    deleteBotGroupPendingRelays(conn, filter)
  }
  const map = getPendingMentionRelayMap(groups)
  for (const [key, list] of map.entries()) {
    const remaining: PendingMentionRelayWithFanout[] = []
    for (const entry of list) {
      const matchesScope =
        entry.groupId === filter.groupId &&
        (filter.allThreads === true || entry.threadId === filter.threadId) &&
        (filter.rootRequestId === undefined || entry.rootRequestId === filter.rootRequestId)
      if (matchesScope && entry.targetBotId === filter.targetBotId) {
        recordAffected(entry)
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
  return [...affectedByOp.values()]
}

/** Clears all queued relays for a room/thread (whole-room stop) or entire group (group deletion). */
export function clearPendingMentionRelaysForRoomLocked(
  groups: BotGroupRuntime,
  groupId: string,
  threadId?: string,
  allThreads = false
): void {
  const conn = getRelayDbConn(groups)
  if (conn) {
    deleteBotGroupPendingRelays(conn, { groupId, threadId, allThreads })
  }
  const map = getPendingMentionRelayMap(groups)
  const prefix = allThreads ? `${groupId}\0` : `${groupId}\0${threadId ?? ''}\0`
  for (const key of map.keys()) {
    if (key.startsWith(prefix)) {
      map.delete(key)
    }
  }
}

/** Returns true when at least one live deferred relay belonging to `fanoutParentOpId` is still waiting on an unsettled sibling. */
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
  const conn = getRelayDbConn(groups)
  const list = conn
    ? listBotGroupPendingRelays(conn, {
        groupId: input.groupId,
        threadId: input.threadId,
        rootRequestId: input.rootRequestId
      }).map(toPendingMentionRelay)
    : (getPendingMentionRelayMap(groups).get(
        relayKey(input.groupId, input.threadId, input.rootRequestId)
      ) ?? [])
  if (list.length === 0) {
    return false
  }
  const unsettledBotIds = new Set<string>()
  for (const entry of input.relatedMessages) {
    for (const t of entry.turns) {
      if (t.handedOff === undefined && t.error === undefined && t.reply === undefined && !t.revoked) {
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

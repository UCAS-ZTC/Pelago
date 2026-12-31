// Durable SQLite-backed deferred @mention relay queue with mirrored in-memory map.
import type { BotGroupTurn } from '../../shared/bots/bot-group'
import {
  deleteBotGroupPendingRelayIds,
  deleteExpiredBotGroupPendingRelays,
  listBotGroupPendingRelays,
  pendingMentionRelayRowId,
  upsertBotGroupPendingRelay,
  type StoredPendingMentionRelay
} from '../runtime/orchestration/db/bot-groups/bot-group-pending-relays-db'
import type { MentionCandidate } from './bot-group-mention-handoff-guard'
import type { GroupMemberReply } from './bot-group-mention-text'
import type { BotGroupRuntime, PendingMentionRelay } from './bot-group-runtime'

/** Explicit cleanup TTL when callers invoke `pruneExpiredPendingMentionRelays`. */
export const PENDING_MENTION_RELAY_TTL_MS = 30 * 60 * 1_000
export const MAX_PENDING_MENTION_RELAY_KEYS = 256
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

export function getRelayDbConn(groups: BotGroupRuntime) {
  const store = groups.store as { rawDatabase?: () => ReturnType<BotGroupRuntime['store']['rawDatabase']> } | undefined
  const db = store?.rawDatabase?.() ?? null
  return db ? { db } : null
}

export const relayKey = (groupId: string, threadId: string | undefined, rootRequestId: string) =>
  `${groupId}\0${threadId ?? ''}\0${rootRequestId}`

export function toPendingMentionRelay(row: StoredPendingMentionRelay): PendingMentionRelayWithFanout {
  return {
    groupId: row.groupId,
    threadId: row.threadId,
    rootRequestId: row.rootRequestId,
    rootSequence: row.rootSequence,
    fromBotId: row.fromBotId,
    fromBotName: row.fromBotName,
    fromOperationId: row.fromOperationId,
    targetBotId: row.targetBotId,
    mentionStart: row.mentionStart,
    reply: { full: row.reply.full, saved: row.reply.saved },
    completedAt: row.completedAt,
    ...(row.fanoutParentOpId ? { fanoutParentOpId: row.fanoutParentOpId } : {}),
    ...(row.fromDispatcher ? { fromDispatcher: true } : {})
  }
}

function syncMirrorBucket(
  groups: BotGroupRuntime,
  groupId: string,
  threadId: string | undefined,
  rootRequestId: string,
  entries: PendingMentionRelayWithFanout[]
): void {
  const map = getPendingMentionRelayMap(groups)
  const key = relayKey(groupId, threadId, rootRequestId)
  if (entries.length === 0) {
    map.delete(key)
  } else {
    map.set(key, entries)
  }
}

/** Explicitly removes relays older than `PENDING_MENTION_RELAY_TTL_MS` from SQLite and the mirror map. */
export function pruneExpiredPendingMentionRelays(
  groups: BotGroupRuntime,
  now = Date.now()
): void {
  const conn = getRelayDbConn(groups)
  if (conn) {
    deleteExpiredBotGroupPendingRelays(conn, now - PENDING_MENTION_RELAY_TTL_MS)
  }
  const map = getPendingMentionRelayMap(groups)
  for (const [key, list] of map) {
    const fresh = list.filter((entry) => now - entry.completedAt <= PENDING_MENTION_RELAY_TTL_MS)
    if (fresh.length === 0) {
      map.delete(key)
    } else if (fresh.length !== list.length) {
      map.set(key, fresh)
    }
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
  const conn = getRelayDbConn(groups)
  const map = getPendingMentionRelayMap(groups)
  const key = relayKey(input.groupId, input.threadId, input.rootRequestId)
  const existing = conn
    ? listBotGroupPendingRelays(conn, {
        groupId: input.groupId,
        threadId: input.threadId,
        rootRequestId: input.rootRequestId
      }).map(toPendingMentionRelay)
    : [...(map.get(key) ?? [])]

  for (const target of input.targets) {
    if (existing.some((r) => r.fromBotId === input.turn.botId && r.targetBotId === target.id)) {
      continue
    }
    const entry: PendingMentionRelayWithFanout = {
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
    }
    if (conn) {
      upsertBotGroupPendingRelay(conn, entry)
    }
    existing.push(entry)
  }
  syncMirrorBucket(groups, input.groupId, input.threadId, input.rootRequestId, existing)
}

export function peekPendingMentionRelaysForTarget(
  groups: BotGroupRuntime,
  groupId: string,
  threadId: string | undefined,
  rootRequestId: string,
  targetBotId: string
): PendingMentionRelayWithFanout[] {
  const conn = getRelayDbConn(groups)
  if (conn) {
    return listBotGroupPendingRelays(conn, { groupId, threadId, rootRequestId, targetBotId }).map(
      toPendingMentionRelay
    )
  }
  const list = getPendingMentionRelayMap(groups).get(relayKey(groupId, threadId, rootRequestId))
  return list ? list.filter((entry) => entry.targetBotId === targetBotId) : []
}

export function deletePendingMentionRelaysLocked(
  groups: BotGroupRuntime,
  input: {
    groupId: string
    threadId: string | undefined
    rootRequestId: string
    relays: readonly PendingMentionRelayWithFanout[]
  }
): void {
  if (input.relays.length === 0) {
    return
  }
  const ids = input.relays.map((r) => pendingMentionRelayRowId(r.fromOperationId, r.targetBotId))
  const idSet = new Set(ids)
  const conn = getRelayDbConn(groups)
  if (conn) {
    deleteBotGroupPendingRelayIds(conn, ids)
    const remaining = listBotGroupPendingRelays(conn, {
      groupId: input.groupId,
      threadId: input.threadId,
      rootRequestId: input.rootRequestId
    }).map(toPendingMentionRelay)
    syncMirrorBucket(groups, input.groupId, input.threadId, input.rootRequestId, remaining)
    return
  }
  const key = relayKey(input.groupId, input.threadId, input.rootRequestId)
  const list = getPendingMentionRelayMap(groups).get(key)
  if (!list) {
    return
  }
  syncMirrorBucket(
    groups,
    input.groupId,
    input.threadId,
    input.rootRequestId,
    list.filter((entry) => !idSet.has(pendingMentionRelayRowId(entry.fromOperationId, entry.targetBotId)))
  )
}

export function takePendingMentionRelaysForTarget(
  groups: BotGroupRuntime,
  groupId: string,
  threadId: string | undefined,
  rootRequestId: string,
  targetBotId: string
): PendingMentionRelayWithFanout[] {
  const matched = peekPendingMentionRelaysForTarget(
    groups,
    groupId,
    threadId,
    rootRequestId,
    targetBotId
  )
  if (matched.length > 0) {
    deletePendingMentionRelaysLocked(groups, { groupId, threadId, rootRequestId, relays: matched })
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
  return (
    peekPendingMentionRelaysForTarget(groups, groupId, threadId, rootRequestId, targetBotId).length >
    0
  )
}

export {
  canConvergeFanoutWithoutPendingRelays,
  clearPendingMentionRelaysForRoomLocked,
  dropPendingMentionRelaysForTargetLocked,
  hasPendingMentionRelaysForFanoutParent
} from './bot-group-mention-relay-fanout-check'

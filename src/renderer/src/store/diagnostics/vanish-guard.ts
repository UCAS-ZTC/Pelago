// Non-intrusive diagnostic probe monitoring structured chat message list transitions for unexpected vanish regressions.
import { agentJournalSubmissionKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'

export type VanishGuardReason =
  | 'batch'
  | 'snapshot'
  | 'history-page'
  | 'older-page'
  | 'reset'
  | 'thread-switch'
  | 'history-trim'

export type VanishGuardMessage = {
  id: string
  clientMessageId?: string
  isOptimistic?: boolean
  persisted?: boolean
  sequence?: number
}

export type VanishGuardTransitionContext = {
  sessionId: string
  prevSessionId?: string | null
  reason?: VanishGuardReason
  tombstonedIds?: ReadonlySet<string>
  pendingReplacementIds?: ReadonlySet<string>
  hasOlderAfterTransition?: boolean
  prevCursorSequence?: number
  authoritativeCursorSequence?: number
  nowMs?: number
}

export type VanishGuardIncident = {
  timestamp: number
  sessionId: string
  reason: VanishGuardReason
  vanishedIds: string[]
  vanishedCount: number
  prevCount: number
  nextCount: number
  healed: boolean
}

export type VanishGuardTransitionResult<T extends VanishGuardMessage> = {
  vanishedIds: string[]
  incident: VanishGuardIncident | null
  healedMessages: readonly T[]
}

export type VanishGuardOptions = {
  recencyWindowMs?: number
  pendingReplacementTtlMs?: number
  maxTrackedKeys?: number
  maxIncidents?: number
  logWarnings?: boolean
  onIncident?: (incident: VanishGuardIncident) => void
}

export type VanishGuard = {
  markLiveWrite: (sessionId: string, sendKey: string, nowMs?: number) => void
  markTombstone: (sessionId: string, sendKey: string, nowMs?: number) => void
  markPendingReplacement: (sessionId: string, sendKey: string, nowMs?: number) => void
  clearPendingReplacement: (sessionId: string, sendKey: string) => void
  observeTransition: <T extends VanishGuardMessage>(
    prev: readonly T[],
    next: readonly T[],
    ctx: VanishGuardTransitionContext
  ) => VanishGuardTransitionResult<T>
  readIncidents: () => VanishGuardIncident[]
  clearIncidents: () => void
  reset: () => void
}

const DEFAULT_RECENCY_WINDOW_MS = 10 * 60 * 1000
const DEFAULT_PENDING_TTL_MS = 5 * 60 * 1000
const DEFAULT_MAX_TRACKED_KEYS = 1_000
const DEFAULT_MAX_INCIDENTS = 100

/** Canonical SendKey for a message: clientMessageId-backed journal key when present, otherwise id. */
export function sendKeyOfMessage(message: VanishGuardMessage): string {
  return typeof message.clientMessageId === 'string' && message.clientMessageId.length > 0
    ? agentJournalSubmissionKey(message.clientMessageId)
    : message.id
}

function boundMap<K, V>(map: Map<K, V>, maxEntries: number): void {
  if (map.size <= maxEntries) {
    return
  }
  let excess = map.size - maxEntries
  for (const key of map.keys()) {
    map.delete(key)
    excess -= 1
    if (excess <= 0) {
      break
    }
  }
}

/** Restores vanished rows before their first surviving successor from `prev` (never blindly appended at tail). */
export function restoreVanishedMessages<T extends VanishGuardMessage>(
  prev: readonly T[],
  next: readonly T[],
  vanished: readonly T[]
): T[] {
  if (vanished.length === 0) {
    return [...next]
  }
  const prevIndexByKey = new Map<string, number>()
  prev.forEach((msg, index) => {
    prevIndexByKey.set(sendKeyOfMessage(msg), index)
  })
  const restored = [...next]
  for (const missing of vanished) {
    const missingKey = sendKeyOfMessage(missing)
    if (restored.some((candidate) => sendKeyOfMessage(candidate) === missingKey)) {
      continue
    }
    const prevIdx = prevIndexByKey.get(missingKey)
    let insertAt = restored.length
    if (prevIdx !== undefined) {
      for (const after of prev.slice(prevIdx + 1)) {
        const afterKey = sendKeyOfMessage(after)
        const foundIndex = restored.findIndex((row) => sendKeyOfMessage(row) === afterKey)
        if (foundIndex !== -1) {
          insertAt = foundIndex
          break
        }
      }
    }
    restored.splice(insertAt, 0, missing)
  }
  return restored
}

/** Creates an isolated, fail-safe VanishGuard diagnostic probe with position-preserving self-healing. */
export function createVanishGuard(options: VanishGuardOptions = {}): VanishGuard {
  const recencyWindowMs = options.recencyWindowMs ?? DEFAULT_RECENCY_WINDOW_MS
  const pendingTtlMs = options.pendingReplacementTtlMs ?? DEFAULT_PENDING_TTL_MS
  const maxTrackedKeys = options.maxTrackedKeys ?? DEFAULT_MAX_TRACKED_KEYS
  const maxIncidents = options.maxIncidents ?? DEFAULT_MAX_INCIDENTS
  const logWarnings = options.logWarnings ?? true

  const liveWrites = new Map<string, number>()
  const tombstones = new Map<string, number>()
  const pendingReplacements = new Map<string, number>()
  const incidents: VanishGuardIncident[] = []
  const scopedKey = (sessionId: string, key: string): string => `${sessionId}\0${key}`

  const markLiveWrite = (sessionId: string, sendKey: string, nowMs = Date.now()): void => {
    liveWrites.set(scopedKey(sessionId, sendKey), nowMs)
    boundMap(liveWrites, maxTrackedKeys)
  }
  const markTombstone = (sessionId: string, sendKey: string, nowMs = Date.now()): void => {
    tombstones.set(scopedKey(sessionId, sendKey), nowMs)
    boundMap(tombstones, maxTrackedKeys)
  }
  const markPendingReplacement = (sessionId: string, sendKey: string, nowMs = Date.now()): void => {
    pendingReplacements.set(scopedKey(sessionId, sendKey), nowMs)
    boundMap(pendingReplacements, maxTrackedKeys)
  }
  const clearPendingReplacement = (sessionId: string, sendKey: string): void => {
    pendingReplacements.delete(scopedKey(sessionId, sendKey))
  }
  const isPending = (sessionId: string, sendKey: string, nowMs: number): boolean => {
    const key = scopedKey(sessionId, sendKey)
    const at = pendingReplacements.get(key)
    if (at === undefined) {
      return false
    }
    if (nowMs - at > pendingTtlMs) {
      pendingReplacements.delete(key)
      return false
    }
    return true
  }

  const observeTransition = <T extends VanishGuardMessage>(
    prev: readonly T[],
    next: readonly T[],
    ctx: VanishGuardTransitionContext
  ): VanishGuardTransitionResult<T> => {
    try {
      const nowMs = ctx.nowMs ?? Date.now()
      const reason: VanishGuardReason = ctx.reason ?? 'batch'
      if (ctx.tombstonedIds) {
        for (const id of ctx.tombstonedIds) { markTombstone(ctx.sessionId, id, nowMs) }
      }
      for (const msg of next) {
        if (!msg.isOptimistic) {
          const key = sendKeyOfMessage(msg)
          markLiveWrite(ctx.sessionId, key, nowMs)
          tombstones.delete(scopedKey(ctx.sessionId, key))
          tombstones.delete(scopedKey(ctx.sessionId, msg.id))
        }
      }
      if (
        reason === 'reset' ||
        reason === 'thread-switch' ||
        reason === 'history-trim' ||
        (ctx.prevSessionId !== undefined &&
          ctx.prevSessionId !== null &&
          ctx.prevSessionId !== ctx.sessionId) ||
        prev.length === 0
      ) {
        return { vanishedIds: [], incident: null, healedMessages: next }
      }

      const authoritativeAdvance =
        (reason === 'snapshot' || reason === 'history-page') &&
        typeof ctx.prevCursorSequence === 'number' &&
        typeof ctx.authoritativeCursorSequence === 'number' &&
        ctx.authoritativeCursorSequence > ctx.prevCursorSequence

      const nextKeys = new Set<string>()
      const nextRawIds = new Set<string>()
      let minNextSequence: number | undefined
      for (const msg of next) {
        nextKeys.add(sendKeyOfMessage(msg))
        nextRawIds.add(msg.id)
        if (typeof msg.sequence === 'number') {
          minNextSequence =
            minNextSequence === undefined ? msg.sequence : Math.min(minNextSequence, msg.sequence)
        }
      }

      const vanished: T[] = []
      for (const msg of prev) {
        if (msg.isOptimistic) {
          continue
        }
        const key = sendKeyOfMessage(msg)
        if (
          nextKeys.has(key) ||
          nextRawIds.has(msg.id) ||
          ctx.tombstonedIds?.has(msg.id) ||
          ctx.tombstonedIds?.has(key) ||
          tombstones.has(scopedKey(ctx.sessionId, key)) ||
          tombstones.has(scopedKey(ctx.sessionId, msg.id)) ||
          ctx.pendingReplacementIds?.has(msg.id) ||
          ctx.pendingReplacementIds?.has(key) ||
          isPending(ctx.sessionId, key, nowMs)
        ) {
          continue
        }
        if (
          authoritativeAdvance &&
          msg.persisted === true &&
          typeof msg.sequence === 'number' &&
          msg.sequence <= ctx.authoritativeCursorSequence!
        ) {
          // Authoritative forward snapshot/history-page superseded this persisted row (same-epoch delete/rewind).
          markTombstone(ctx.sessionId, key, nowMs)
          continue
        }
        if (
          ctx.hasOlderAfterTransition &&
          minNextSequence !== undefined &&
          typeof msg.sequence === 'number' &&
          msg.sequence < minNextSequence
        ) {
          continue
        }
        const liveAt = liveWrites.get(scopedKey(ctx.sessionId, key))
        const recentlyLive = liveAt !== undefined && nowMs - liveAt < recencyWindowMs
        if (msg.persisted !== true && !recentlyLive) {
          continue
        }
        vanished.push(msg)
      }

      if (vanished.length === 0) {
        return { vanishedIds: [], incident: null, healedMessages: next }
      }

      const healedMessages = restoreVanishedMessages(prev, next, vanished)
      const incident: VanishGuardIncident = {
        timestamp: nowMs,
        sessionId: ctx.sessionId,
        reason,
        vanishedIds: vanished.map((msg) => sendKeyOfMessage(msg)),
        vanishedCount: vanished.length,
        prevCount: prev.length,
        nextCount: next.length,
        healed: true
      }
      incidents.push(incident)
      if (incidents.length > maxIncidents) {
        incidents.splice(0, incidents.length - maxIncidents)
      }
      if (logWarnings) {
        console.warn(
          `[VanishGuard] Self-healed ${incident.vanishedCount} vanished message(s) in session ${incident.sessionId} (${incident.reason}): ${incident.vanishedIds.join(', ')}`
        )
      }
      options.onIncident?.(incident)
      return { vanishedIds: incident.vanishedIds, incident, healedMessages }
    } catch {
      return { vanishedIds: [], incident: null, healedMessages: next }
    }
  }

  return {
    markLiveWrite,
    markTombstone,
    markPendingReplacement,
    clearPendingReplacement,
    observeTransition,
    readIncidents: () => [...incidents],
    clearIncidents: () => {
      incidents.length = 0
    },
    reset: () => {
      liveWrites.clear()
      tombstones.clear()
      pendingReplacements.clear()
      incidents.length = 0
    }
  }
}

export const desktopVanishGuard: VanishGuard = createVanishGuard({ logWarnings: false })

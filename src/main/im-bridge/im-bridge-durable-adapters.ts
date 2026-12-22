// SQLite-backed durable adapters for IM Bridge approvals, Telegram offset & daily briefing dates.
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import { hasForbiddenJsonKey } from '../../shared/ztc-events/ztc-json-path-evaluator'
import { loadDeliveredBriefingDates } from './im-bridge-briefing-format'
import type { ImBridgeDbRemote } from './im-bridge-sqlite-ops'
import {
  createImBridgeApprovalStateStore,
  createTelegramOffsetStore,
  type ImApprovalStateSnapshot,
  type ImBridgeApprovalStateStore,
  type TelegramOffsetStore
} from './im-bridge-state-store'

export type ImBridgeBriefingDateStore = {
  load: (out: Map<ImBridgeChannelId, string>) => Promise<void>
  save: (delivered: ReadonlyMap<ImBridgeChannelId, string>) => Promise<void>
  loadWeekly?: (out: Map<ImBridgeChannelId, string>) => Promise<void>
  saveWeekly?: (delivered: ReadonlyMap<ImBridgeChannelId, string>) => Promise<void>
}

function isValidCallbackEntry(x: unknown, now: number): boolean {
  if (!x || typeof x !== 'object' || Array.isArray(x) || hasForbiddenJsonKey(x)) {
    return false
  }
  const r = x as Record<string, unknown>
  return (
    typeof r.token === 'string' &&
    (r.channel === 'feishu' || r.channel === 'telegram') &&
    typeof r.ownerUserId === 'string' &&
    typeof r.targetKey === 'string' &&
    typeof r.targetKind === 'string' &&
    typeof r.expiresAt === 'number' &&
    r.expiresAt > now
  )
}

function isValidTrackedEntry(x: unknown): boolean {
  if (!x || typeof x !== 'object' || Array.isArray(x) || hasForbiddenJsonKey(x)) {
    return false
  }
  const r = x as Record<string, unknown>
  return (
    typeof r.targetKey === 'string' &&
    Boolean(r.snapshotCard && typeof r.snapshotCard === 'object') &&
    Array.isArray(r.messages)
  )
}

export function createSqliteApprovalStateStore(
  db: ImBridgeDbRemote,
  legacyJsonPath?: string
): ImBridgeApprovalStateStore {
  const legacy = legacyJsonPath ? createImBridgeApprovalStateStore(legacyJsonPath) : null
  return {
    load: async (now = Date.now()) => {
      // Do NOT swallow DB read exceptions into stale legacy JSON fallback — propagate so caller retries.
      const stored = await db.loadApprovalState()
      if (stored) {
        try {
          const callbacks: unknown = JSON.parse(stored.callbacksJson)
          const tracked: unknown = JSON.parse(stored.trackedJson)
          const liveCallbacks = Array.isArray(callbacks)
            ? (callbacks.filter((c) => isValidCallbackEntry(c, now)) as ImApprovalStateSnapshot['callbacks'])
            : []
          const liveTracked = Array.isArray(tracked)
            ? (tracked.filter(isValidTrackedEntry).slice(-512) as ImApprovalStateSnapshot['tracked'])
            : []
          return { version: 1, callbacks: liveCallbacks, tracked: liveTracked }
        } catch {
          return { version: 1, callbacks: [], tracked: [] }
        }
      }
      if (legacy) {
        const migrated = await legacy.load(now).catch(() => ({ version: 1 as const, callbacks: [], tracked: [] }))
        if (migrated.callbacks.length > 0 || migrated.tracked.length > 0) {
          await db
            .saveApprovalState(JSON.stringify(migrated.callbacks), JSON.stringify(migrated.tracked), now)
            .catch(() => undefined)
        }
        return migrated
      }
      return { version: 1, callbacks: [], tracked: [] }
    },
    save: async (snapshot) => {
      const now = Date.now()
      const liveCallbacks = snapshot.callbacks.filter((c) => c.expiresAt > now).slice(-2048)
      const liveTracked = snapshot.tracked.slice(-512)
      await db.saveApprovalState(JSON.stringify(liveCallbacks), JSON.stringify(liveTracked), now)
    }
  }
}

export function createSqliteTelegramOffsetStore(
  db: ImBridgeDbRemote,
  legacyJsonPath?: string
): TelegramOffsetStore {
  const legacy = legacyJsonPath ? createTelegramOffsetStore(legacyJsonPath) : null
  return {
    load: async (tokenHash) => {
      const key = `tg_offset:${tokenHash}`
      let raw: string | null
      try {
        raw = await db.getKv(key)
      } catch {
        // Never regress to stale legacy JSON on transient DB errors.
        return 0
      }
      if (raw !== null && /^\d+$/.test(raw)) {
        return Number.parseInt(raw, 10)
      }
      if (legacy) {
        const old = await legacy.load(tokenHash).catch(() => 0)
        if (old > 0) {
          await db.setKv(key, String(old)).catch(() => undefined)
        }
        return old
      }
      return 0
    },
    save: async (tokenHash, offset) => {
      if (!Number.isInteger(offset) || offset < 0) {
        return
      }
      await db.setKv(`tg_offset:${tokenHash}`, String(offset))
    }
  }
}

export function createSqliteBriefingDateStore(
  db: ImBridgeDbRemote,
  legacyJsonPath?: string
): ImBridgeBriefingDateStore {
  return {
    load: async (out) => {
      let foundAny = false
      for (const ch of ['feishu', 'telegram'] as const) {
        const val = await db.getKv(`briefing_date:${ch}`)
        if (val && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
          out.set(ch, val)
          foundAny = true
        }
      }
      if (!foundAny && legacyJsonPath) {
        await loadDeliveredBriefingDates(legacyJsonPath, out)
        for (const [ch, dateKey] of out.entries()) {
          await db.setKv(`briefing_date:${ch}`, dateKey).catch(() => undefined)
        }
      }
    },
    save: async (delivered) => {
      for (const [ch, dateKey] of delivered.entries()) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
          await db.setKv(`briefing_date:${ch}`, dateKey).catch(() => undefined)
        }
      }
    },
    loadWeekly: async (out) => {
      for (const ch of ['feishu', 'telegram'] as const) {
        const val = await db.getKv(`briefing_week:${ch}`)
        if (val && /^\d{4}-W\d{2}$/.test(val)) {
          out.set(ch, val)
        }
      }
    },
    saveWeekly: async (delivered) => {
      for (const [ch, weekKey] of delivered.entries()) {
        if (/^\d{4}-W\d{2}$/.test(weekKey)) {
          await db.setKv(`briefing_week:${ch}`, weekKey).catch(() => undefined)
        }
      }
    }
  }
}

// Strict-durability IndexedDB transport with 250ms leading+trailing debounce, pagehide flush, and 30-day GC.
import {
  committedTransaction,
  indexedDbConnection,
  settledRequest
} from '@/app-shell/storage/indexeddb-connection'
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import {
  broadcastDraftChange,
  getDraftProtectionMode,
  protectDraftBlob,
  warnDraftStorageFailure,
  type DraftBroadcastMeta
} from './draft-protection-and-broadcast'

const DB_NAME = 'pelago-shared-hub-drafts'
const STORE_NAME = 'drafts'
const WRITE_DEBOUNCE_MS = 250
export const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000

let openDb: (() => Promise<IDBDatabase>) | undefined
let gcScheduled = false

function database(): Promise<IDBDatabase> {
  if (typeof window === 'undefined' || !window.indexedDB) {
    return Promise.reject(new Error('IndexedDB unavailable'))
  }
  openDb ??= indexedDbConnection(window.indexedDB, DB_NAME, 1, (db) => {
    if (!db.objectStoreNames?.contains?.(STORE_NAME)) {
      db.createObjectStore(STORE_NAME)
    }
  })
  if (!gcScheduled) {
    gcScheduled = true
    void pruneExpiredDrafts().catch(() => undefined)
  }
  return openDb()
}

async function persistRecord(
  id: string,
  sealed: string | undefined,
  extraDeleteId?: string
): Promise<void> {
  const db = await database()
  const tx = db.transaction(STORE_NAME, 'readwrite', { durability: 'strict' })
  const store = tx.objectStore(STORE_NAME)
  if (sealed === undefined) {
    store.delete(id)
    if (extraDeleteId && extraDeleteId !== id) {
      store.delete(extraDeleteId)
    }
  } else {
    store.put({ version: 2, sealed, updatedAt: Date.now() }, id)
  }
  const done = committedTransaction(tx)
  tx.commit?.()
  await done
}

export async function readRawDraftRecord(id: string): Promise<unknown> {
  const db = await database()
  return settledRequest(db.transaction(STORE_NAME).objectStore(STORE_NAME).get(id))
}

export async function deleteRawDraftRecord(id: string): Promise<void> {
  const db = await database()
  const tx = db.transaction(STORE_NAME, 'readwrite', { durability: 'strict' })
  tx.objectStore(STORE_NAME).delete(id)
  const done = committedTransaction(tx)
  tx.commit?.()
  await done
}

export async function pruneExpiredDrafts(now = Date.now()): Promise<number> {
  const db = await database()
  const readTx = db.transaction(STORE_NAME)
  const readStore = readTx.objectStore(STORE_NAME)
  if (typeof readStore.getAllKeys !== 'function') {
    return 0
  }
  const keys = await settledRequest(readStore.getAllKeys())
  const expiredKeys: IDBValidKey[] = []
  for (const key of keys) {
    const record: unknown = await settledRequest(readStore.get(key))
    if (
      typeof record === 'object' &&
      record !== null &&
      'updatedAt' in record &&
      typeof record.updatedAt === 'number' &&
      now - record.updatedAt > DRAFT_TTL_MS
    ) {
      expiredKeys.push(key)
    }
  }
  if (expiredKeys.length === 0) {
    return 0
  }
  const writeTx = db.transaction(STORE_NAME, 'readwrite', { durability: 'strict' })
  const writeStore = writeTx.objectStore(STORE_NAME)
  for (const key of expiredKeys) {
    writeStore.delete(key)
  }
  const done = committedTransaction(writeTx)
  writeTx.commit?.()
  await done
  return expiredKeys.length
}

const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>()
const pendingEntries = new Map<
  string,
  { value: unknown; extraDeleteId?: string; broadcastMeta?: DraftBroadcastMeta }
>()
const lastWriteStartedAt = new Map<string, number>()
const writes = new Map<string, Promise<boolean>>()

export function hasPendingDraftWrite(id: string): boolean {
  return pendingTimers.has(id) || writes.has(id)
}

function deriveWriteBroadcastMeta(
  serialized: string | undefined,
  value: unknown,
  explicitMeta?: DraftBroadcastMeta
): DraftBroadcastMeta {
  if (serialized === undefined) {
    return {
      savedAt: explicitMeta?.savedAt ?? Date.now(),
      ...(explicitMeta?.payloadDigest !== undefined
        ? { payloadDigest: explicitMeta.payloadDigest }
        : {})
    }
  }
  const savedAt =
    explicitMeta?.savedAt ??
    (typeof value === 'object' &&
    value !== null &&
    'savedAt' in value &&
    typeof value.savedAt === 'number'
      ? value.savedAt
      : Date.now())
  return {
    savedAt,
    payloadDigest: explicitMeta?.payloadDigest ?? getDiskBaselineSignature(serialized)
  }
}

export function queueEncryptedWrite(
  id: string,
  value: unknown,
  extraDeleteId?: string,
  broadcastMeta?: DraftBroadcastMeta
): Promise<boolean> {
  const existingTimer = pendingTimers.get(id)
  if (existingTimer !== undefined) {
    clearTimeout(existingTimer)
    pendingTimers.delete(id)
    pendingEntries.delete(id)
  }
  lastWriteStartedAt.set(id, Date.now())
  const write: Promise<boolean> = (writes.get(id) ?? Promise.resolve(true))
    .then(async () => {
      if (writes.get(id) !== write) {
        return false
      }
      const mode = await getDraftProtectionMode()
      if (writes.get(id) !== write || mode !== 'os') {
        return false
      }
      const serialized = value === undefined ? undefined : JSON.stringify(value)
      const sealed =
        serialized === undefined ? undefined : await protectDraftBlob('seal', id, serialized)
      if (writes.get(id) !== write) {
        return false
      }
      await persistRecord(id, sealed, extraDeleteId)
      broadcastDraftChange(
        id,
        sealed === undefined ? 'delete' : 'set',
        deriveWriteBroadcastMeta(serialized, value, broadcastMeta)
      )
      return true
    })
    .catch(() => {
      warnDraftStorageFailure()
      return false
    })
    .finally(() => {
      if (writes.get(id) === write) {
        writes.delete(id)
      }
    })
  writes.set(id, write)
  return write
}

export function scheduleEncryptedWrite(
  id: string,
  value: unknown,
  extraDeleteId?: string,
  broadcastMeta?: DraftBroadcastMeta
): void {
  if (value === undefined) {
    void queueEncryptedWrite(id, undefined, extraDeleteId, broadcastMeta)
    return
  }
  const now = Date.now()
  const elapsed = now - (lastWriteStartedAt.get(id) ?? 0)
  if (elapsed >= WRITE_DEBOUNCE_MS && !pendingTimers.has(id)) {
    void queueEncryptedWrite(id, value, extraDeleteId, broadcastMeta)
    return
  }
  pendingEntries.set(id, { value, extraDeleteId, broadcastMeta })
  if (!pendingTimers.has(id)) {
    const delay = Math.max(20, WRITE_DEBOUNCE_MS - elapsed)
    pendingTimers.set(
      id,
      setTimeout(() => {
        const nextEntry = pendingEntries.get(id)
        pendingTimers.delete(id)
        pendingEntries.delete(id)
        void queueEncryptedWrite(
          id,
          nextEntry?.value,
          nextEntry?.extraDeleteId,
          nextEntry?.broadcastMeta
        )
      }, delay)
    )
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pagehide', () => {
    for (const [id, entry] of pendingEntries.entries()) {
      void queueEncryptedWrite(id, entry.value, entry.extraDeleteId, entry.broadcastMeta)
    }
  })
}

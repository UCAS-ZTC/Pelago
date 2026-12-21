import { toast } from 'sonner'
import { create } from 'zustand'
import { committedTransaction, indexedDbConnection, settledRequest } from '@/app-shell/storage/indexeddb-connection'
import { translate } from '@/i18n/i18n'

type SoulDraft = { text: string; soul: string; soulSignature: string }
export const draftKey = (target: string, folder?: string) => JSON.stringify([target, folder])

const storeName = 'drafts'
let open: (() => Promise<IDBDatabase>) | undefined
function database(): Promise<IDBDatabase> {
  open ??= indexedDbConnection(window.indexedDB, 'pelago-shared-hub-drafts', 1, (db) => {
    db.createObjectStore(storeName)
  })
  return open()
}

function warnStorageFailure(): void {
  toast.error(translate(
    'ztc.shared.draftStorageFailed',
    'Draft recovery storage is unavailable. Save your edits before closing.'
  ), { id: 'pelago-shared-draft-storage' })
}

async function protect(mode: 'seal' | 'open', id: string, value: string): Promise<string> {
  const result = await window.api.settings.protectSharedDraft?.(mode, id, value)
  if (!result) {
    throw new Error('Draft protection unavailable')
  }
  return result
}

// Serialize by scope and coalesce superseded edits. A delayed seal must never
// undo a subsequent save or discard. Deletion does not require a keychain.
const WRITE_DEBOUNCE_MS = 250
const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>()
const pendingValues = new Map<string, unknown>()
const lastWriteStartedAt = new Map<string, number>()
const writes = new Map<string, Promise<void>>()
function queueWrite(id: string, value: unknown): Promise<void> {
  const existingTimer = pendingTimers.get(id)
  if (existingTimer !== undefined) {
    clearTimeout(existingTimer)
    pendingTimers.delete(id)
    pendingValues.delete(id)
  }
  lastWriteStartedAt.set(id, Date.now())
  const write = (writes.get(id) ?? Promise.resolve()).then(async () => {
    if (writes.get(id) !== write) {
      return
    }
    const sealed = value === undefined ? undefined : await protect('seal', id, JSON.stringify(value))
    if (writes.get(id) === write) {
      await persist(id, sealed)
    }
  }).catch(warnStorageFailure).finally(() => {
    if (writes.get(id) === write) {
      writes.delete(id)
    }
  })
  writes.set(id, write)
  return write
}

function scheduleWrite(id: string, value: unknown): void {
  if (value === undefined) {
    void queueWrite(id, undefined)
    return
  }
  const now = Date.now()
  const elapsed = now - (lastWriteStartedAt.get(id) ?? 0)
  // Leading write preserves crash durability and avoids dropping single edits;
  // rapid subsequent keystrokes coalesce into one trailing IPC/encrypt/fsync.
  if (elapsed >= WRITE_DEBOUNCE_MS && !pendingTimers.has(id)) {
    void queueWrite(id, value)
    return
  }
  pendingValues.set(id, value)
  if (!pendingTimers.has(id)) {
    const delay = Math.max(20, WRITE_DEBOUNCE_MS - elapsed)
    pendingTimers.set(
      id,
      setTimeout(() => {
        const nextVal = pendingValues.get(id)
        pendingTimers.delete(id)
        pendingValues.delete(id)
        void queueWrite(id, nextVal)
      }, delay)
    )
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pagehide', () => {
    for (const [id, val] of pendingValues.entries()) {
      void queueWrite(id, val)
    }
  })
}

async function persist(id: string, sealed: string | undefined): Promise<void> {
  const db = await database()
  // Do not wait for an unload event. A killed renderer never gets one.
  const tx = db.transaction(storeName, 'readwrite', { durability: 'strict' })
  const store = tx.objectStore(storeName)
  if (sealed === undefined) {
    store.delete(id)
  } else {
    store.put({ version: 1, sealed }, id)
  }
  const done = committedTransaction(tx)
  tx.commit?.()
  await done
}

function draftCache<T>(prefix: string, valid: (value: unknown) => value is T) {
  const useDrafts = create<ReadonlyMap<string, T>>(() => new Map())
  const hydrated = new Set<string>()
  function update(key: string, value?: T): void {
    hydrated.add(key)
    const next = new Map(useDrafts.getState())
    if (value === undefined) {
      next.delete(key)
    } else {
      next.set(key, value)
    }
    useDrafts.setState(next, true)
  }
  function change(key: string, value?: T): void {
    update(key, value)
    scheduleWrite(prefix + key, value)
  }
  return {
    useDrafts,
    get: (key: string) => useDrafts.getState().get(key),
    set: change,
    delete: (key: string) => change(key),
    async restore(key: string): Promise<void> {
      if (hydrated.has(key)) {
        return
      }
      try {
        const db = await database()
        const id = prefix + key
        const found: unknown = await settledRequest(db.transaction(storeName).objectStore(storeName).get(id))
        if (hydrated.has(key)) {
          return
        }
        let value = found
        const legacy = valid(found)
        if (found !== undefined && !legacy) {
          if (!found || typeof found !== 'object' || !('version' in found) || found.version !== 1 ||
              !('sealed' in found) || typeof found.sealed !== 'string') {
            throw new Error('Invalid draft record')
          }
          value = JSON.parse(await protect('open', id, found.sealed))
          if (!valid(value)) {
            throw new Error('Invalid draft contents')
          }
        }
        // A slow read must never resurrect a concurrent edit or discard.
        if (!hydrated.has(key)) {
          update(key, valid(value) ? value : undefined)
          if (legacy) {
            await queueWrite(id, value)
          }
        }
      } catch {
        // Mark hydrated so repeated onBotsChanged refreshes don't re-toast or snap back drafts later.
        hydrated.add(key)
        warnStorageFailure()
      }
    }
  }
}

export const soulDrafts = draftCache('soul:', (value): value is SoulDraft =>
  typeof value === 'object' && value !== null &&
  'text' in value && typeof value.text === 'string' &&
  'soul' in value && typeof value.soul === 'string' &&
  'soulSignature' in value && typeof value.soulSignature === 'string'
)
export const memoryDrafts = draftCache('memory:', (value): value is string => typeof value === 'string')

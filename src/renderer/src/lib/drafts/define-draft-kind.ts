// Core defineDraftKind factory for encrypted v2 scoped drafts with legacy v1 migration and cross-window sync.
import { create, type StoreApi, type UseBoundStore } from 'zustand'
import {
  deleteRawDraftRecord,
  hasPendingDraftWrite,
  queueEncryptedWrite,
  readRawDraftRecord,
  scheduleEncryptedWrite
} from './draft-idb-transport'
import {
  getDraftProtectionMode,
  protectDraftBlob,
  subscribeDraftBroadcast,
  warnDraftStorageFailure
} from './draft-protection-and-broadcast'
import { buildDraftStorageId, type DraftKind } from './draft-scope-key'
import {
  buildDraftBroadcastMeta,
  createDraftScopeIndex,
  DEFAULT_MAX_DRAFT_INDEX_ENTRIES,
  isSealedDraftRecord,
  parseScopePartsFromKey,
  type DraftScopeIndexStats
} from './draft-scope-index'

export type DefineDraftKindOptions<T> = {
  legacyPrefix?: 'soul:' | 'memory:'
  migrateLegacy?: (legacyValue: unknown) => T | undefined
  maxEntries?: number
}

export type ScopedDraftStore<T> = {
  kind: DraftKind
  useDrafts: UseBoundStore<StoreApi<ReadonlyMap<string, T>>>
  get: (scopeKey: string) => T | undefined
  set: (scopeKey: string, value: T | undefined, scopeParts?: readonly string[]) => void
  delete: (scopeKey: string, scopeParts?: readonly string[]) => void
  restore: (
    scopeKey: string,
    options?: { scopeParts?: readonly string[]; legacyKey?: string }
  ) => Promise<T | undefined>
  getIndexStats: () => DraftScopeIndexStats
}

export function defineDraftKind<T>(
  kind: DraftKind,
  validator: (value: unknown) => value is T,
  options?: DefineDraftKindOptions<T>
): ScopedDraftStore<T> {
  const useDrafts = create<ReadonlyMap<string, T>>(() => new Map())
  const index = createDraftScopeIndex(options?.maxEntries ?? DEFAULT_MAX_DRAFT_INDEX_ENTRIES)

  function evictIfNeeded(): void {
    index.evictOverflow(
      (scopeKey) => useDrafts.getState().has(scopeKey),
      (storageId) => hasPendingDraftWrite(storageId)
    )
  }

  function update(scopeKey: string, value?: T, markHydrated = true): void {
    if (markHydrated) {
      index.markHydrated(scopeKey)
    }
    const next = new Map(useDrafts.getState())
    if (value === undefined) {
      next.delete(scopeKey)
    } else {
      next.set(scopeKey, value)
    }
    useDrafts.setState(next, true)
    evictIfNeeded()
  }

  async function resolveStorageId(
    scopeKey: string,
    scopeParts?: readonly string[]
  ): Promise<string> {
    const cached = index.getStorageId(scopeKey)
    if (cached) {
      return cached
    }
    const parts = scopeParts ?? parseScopePartsFromKey(scopeKey)
    const storageId = await buildDraftStorageId(kind, parts)
    index.setStorageMapping(scopeKey, storageId)
    evictIfNeeded()
    return storageId
  }

  async function readAndOpenV2(storageId: string): Promise<{ found: boolean; value?: T }> {
    const raw = await readRawDraftRecord(storageId)
    if (raw === undefined) {
      return { found: false }
    }
    if (!isSealedDraftRecord(raw, 2)) {
      throw new Error('Invalid v2 draft record')
    }
    const parsed: unknown = JSON.parse(await protectDraftBlob('open', storageId, raw.sealed))
    if (!validator(parsed)) {
      throw new Error('Invalid v2 draft contents')
    }
    return { found: true, value: parsed }
  }

  async function readAndMigrateLegacy(
    scopeKey: string,
    storageId: string,
    legacyKey: string
  ): Promise<{ migrated: boolean; value?: T }> {
    if (!options?.legacyPrefix) {
      return { migrated: false }
    }
    const legacyId = `${options.legacyPrefix}${legacyKey}`
    const raw = await readRawDraftRecord(legacyId)
    if (raw === undefined) {
      return { migrated: false }
    }
    let decoded: unknown = raw
    if (isSealedDraftRecord(raw, 1)) {
      decoded = JSON.parse(await protectDraftBlob('open', legacyId, raw.sealed))
    }
    const converted = validator(decoded)
      ? decoded
      : options.migrateLegacy
        ? options.migrateLegacy(decoded)
        : undefined
    if (converted === undefined || !validator(converted)) {
      throw new Error('Invalid legacy draft contents')
    }
    if (!index.isHydrated(scopeKey) && !useDrafts.getState().has(scopeKey)) {
      update(scopeKey, converted)
      const written = await queueEncryptedWrite(storageId, converted)
      if (written) {
        await deleteRawDraftRecord(legacyId).catch(() => undefined)
      }
    }
    return { migrated: true, value: converted }
  }

  function change(scopeKey: string, value?: T, scopeParts?: readonly string[]): void {
    const previous = useDrafts.getState().get(scopeKey)
    const cachedId = index.getStorageId(scopeKey)
    const legacyLookup = index.getLegacyKey(scopeKey) ?? scopeKey
    const gen = index.bumpOpGen(scopeKey)
    const legacyDeleteId =
      value === undefined && options?.legacyPrefix
        ? `${options.legacyPrefix}${legacyLookup}`
        : undefined
    const broadcastMeta =
      value === undefined ? buildDraftBroadcastMeta(previous) : buildDraftBroadcastMeta(value)

    if (value === undefined) {
      if (cachedId) {
        update(scopeKey, undefined, false)
        scheduleEncryptedWrite(cachedId, undefined, legacyDeleteId, broadcastMeta)
        index.purge(scopeKey)
        return
      }
      const parts = scopeParts ?? parseScopePartsFromKey(scopeKey)
      index.beginAsync(scopeKey)
      update(scopeKey, undefined, false)
      void buildDraftStorageId(kind, parts)
        .then((storageId) => {
          if (index.getOpGen(scopeKey) !== gen) {
            return
          }
          scheduleEncryptedWrite(storageId, undefined, legacyDeleteId, broadcastMeta)
        })
        .finally(() => {
          const remaining = index.endAsync(scopeKey)
          if (remaining === 0 && !useDrafts.getState().has(scopeKey) && !index.isHydrated(scopeKey)) {
            index.purge(scopeKey)
          }
        })
      return
    }

    if (cachedId) {
      update(scopeKey, value)
      scheduleEncryptedWrite(cachedId, value, legacyDeleteId, broadcastMeta)
      return
    }
    index.beginAsync(scopeKey)
    update(scopeKey, value)
    void resolveStorageId(scopeKey, scopeParts)
      .then((storageId) => {
        if (index.getOpGen(scopeKey) !== gen) {
          return
        }
        scheduleEncryptedWrite(storageId, value, legacyDeleteId, broadcastMeta)
      })
      .finally(() => {
        index.endAsync(scopeKey)
        evictIfNeeded()
      })
  }

  async function restoreFromDisk(
    scopeKey: string,
    restoreOpts?: { scopeParts?: readonly string[]; legacyKey?: string; force?: boolean }
  ): Promise<T | undefined> {
    // Capture op generation BEFORE any await so concurrent local edits/deletes are never clobbered.
    const startGen = index.getOpGen(scopeKey)
    if (!restoreOpts?.force && (index.isHydrated(scopeKey) || useDrafts.getState().has(scopeKey))) {
      return useDrafts.getState().get(scopeKey)
    }
    if (restoreOpts?.legacyKey) {
      index.setLegacyKey(scopeKey, restoreOpts.legacyKey)
    }
    index.beginAsync(scopeKey)
    try {
      const storageId = await resolveStorageId(scopeKey, restoreOpts?.scopeParts)
      if (index.getOpGen(scopeKey) !== startGen) {
        return useDrafts.getState().get(scopeKey)
      }
      const mode = await getDraftProtectionMode()
      if (index.getOpGen(scopeKey) !== startGen) {
        return useDrafts.getState().get(scopeKey)
      }
      if (mode !== 'os') {
        index.markHydrated(scopeKey)
        evictIfNeeded()
        return useDrafts.getState().get(scopeKey)
      }
      const v2 = await readAndOpenV2(storageId)
      if (index.getOpGen(scopeKey) !== startGen) {
        return useDrafts.getState().get(scopeKey)
      }
      if (!restoreOpts?.force && index.isHydrated(scopeKey)) {
        return useDrafts.getState().get(scopeKey)
      }
      if (v2.found) {
        update(scopeKey, v2.value)
        return v2.value
      }
      if (options?.legacyPrefix) {
        const legacyLookup = restoreOpts?.legacyKey ?? index.getLegacyKey(scopeKey) ?? scopeKey
        const legacy = await readAndMigrateLegacy(scopeKey, storageId, legacyLookup)
        if (legacy.migrated) {
          return useDrafts.getState().get(scopeKey)
        }
      }
      if (
        index.getOpGen(scopeKey) === startGen &&
        (restoreOpts?.force || !index.isHydrated(scopeKey))
      ) {
        update(scopeKey, undefined)
      }
      return useDrafts.getState().get(scopeKey)
    } catch {
      if (index.getOpGen(scopeKey) === startGen) {
        index.markHydrated(scopeKey)
      }
      warnDraftStorageFailure()
      return useDrafts.getState().get(scopeKey)
    } finally {
      const remaining = index.endAsync(scopeKey)
      if (remaining === 0 && !useDrafts.getState().has(scopeKey) && !index.isHydrated(scopeKey)) {
        index.purge(scopeKey)
      } else {
        evictIfNeeded()
      }
    }
  }

  subscribeDraftBroadcast((message) => {
    const scopeKey = index.getScopeForStorageId(message.key)
    if (!scopeKey || hasPendingDraftWrite(message.key)) {
      return
    }
    if (message.action === 'delete') {
      const local = useDrafts.getState().get(scopeKey)
      if (local === undefined) {
        return
      }
      const localMeta = buildDraftBroadcastMeta(local)
      const digestMatches =
        message.payloadDigest !== undefined && message.payloadDigest === localMeta?.payloadDigest
      const olderOrSameWithoutDivergentDigest =
        message.payloadDigest === undefined &&
        (localMeta?.savedAt === undefined ||
          message.savedAt === undefined ||
          localMeta.savedAt <= message.savedAt)
      if (digestMatches || olderOrSameWithoutDivergentDigest) {
        update(scopeKey, undefined)
      }
      return
    }
    void restoreFromDisk(scopeKey, { force: true })
  })

  return {
    kind,
    useDrafts,
    get: (scopeKey) => useDrafts.getState().get(scopeKey),
    set: change,
    delete: (scopeKey, scopeParts) => change(scopeKey, undefined, scopeParts),
    restore: (scopeKey, restoreOpts) => restoreFromDisk(scopeKey, restoreOpts),
    getIndexStats: () => index.getStats()
  }
}

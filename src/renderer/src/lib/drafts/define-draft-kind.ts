// Core defineDraftKind factory for encrypted v2 scoped drafts with legacy v1 migration and cross-window sync.
import { create, type StoreApi, type UseBoundStore } from 'zustand'
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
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
  warnDraftStorageFailure,
  type DraftBroadcastMeta
} from './draft-protection-and-broadcast'
import { buildDraftStorageId, type DraftKind } from './draft-scope-key'

export type DefineDraftKindOptions<T> = {
  legacyPrefix?: 'soul:' | 'memory:'
  migrateLegacy?: (legacyValue: unknown) => T | undefined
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
}

function parseScopePartsFromKey(scopeKey: string): readonly string[] {
  try {
    const parsed: unknown = JSON.parse(scopeKey)
    if (Array.isArray(parsed)) {
      return parsed.map((part) => (part === null || part === undefined ? '' : String(part)))
    }
  } catch {
    // Non-JSON single-segment keys hash as a one-element scope tuple.
  }
  return [scopeKey]
}

function isSealedRecord(value: unknown, version: 1 | 2): value is { version: number; sealed: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'version' in value &&
    value.version === version &&
    'sealed' in value &&
    typeof value.sealed === 'string'
  )
}

export function defineDraftKind<T>(
  kind: DraftKind,
  validator: (value: unknown) => value is T,
  options?: DefineDraftKindOptions<T>
): ScopedDraftStore<T> {
  const useDrafts = create<ReadonlyMap<string, T>>(() => new Map())
  const hydrated = new Set<string>()
  const scopeToStorageId = new Map<string, string>()
  const storageIdToScope = new Map<string, string>()
  const legacyKeyByScope = new Map<string, string>()
  const scopeOpGen = new Map<string, number>()

  function update(scopeKey: string, value?: T): void {
    hydrated.add(scopeKey)
    const next = new Map(useDrafts.getState())
    if (value === undefined) {
      next.delete(scopeKey)
    } else {
      next.set(scopeKey, value)
    }
    useDrafts.setState(next, true)
  }

  async function resolveStorageId(
    scopeKey: string,
    scopeParts?: readonly string[]
  ): Promise<string> {
    const cached = scopeToStorageId.get(scopeKey)
    if (cached) {
      return cached
    }
    const parts = scopeParts ?? parseScopePartsFromKey(scopeKey)
    const storageId = await buildDraftStorageId(kind, parts)
    scopeToStorageId.set(scopeKey, storageId)
    storageIdToScope.set(storageId, scopeKey)
    return storageId
  }

  async function readAndOpenV2(storageId: string): Promise<{ found: boolean; value?: T }> {
    const raw = await readRawDraftRecord(storageId)
    if (raw === undefined) {
      return { found: false }
    }
    if (!isSealedRecord(raw, 2)) {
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
    if (isSealedRecord(raw, 1)) {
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
    if (!hydrated.has(scopeKey)) {
      update(scopeKey, converted)
      const written = await queueEncryptedWrite(storageId, converted)
      if (written) {
        await deleteRawDraftRecord(legacyId).catch(() => undefined)
      }
    }
    return { migrated: true, value: converted }
  }

  function metaForValue(value: unknown): DraftBroadcastMeta | undefined {
    if (value === undefined) {
      return undefined
    }
    const serialized = JSON.stringify(value)
    const savedAt =
      typeof value === 'object' &&
      value !== null &&
      'savedAt' in value &&
      typeof value.savedAt === 'number'
        ? value.savedAt
        : undefined
    return {
      ...(savedAt !== undefined ? { savedAt } : {}),
      payloadDigest: getDiskBaselineSignature(serialized)
    }
  }

  function change(scopeKey: string, value?: T, scopeParts?: readonly string[]): void {
    const previous = useDrafts.getState().get(scopeKey)
    update(scopeKey, value)
    const gen = (scopeOpGen.get(scopeKey) ?? 0) + 1
    scopeOpGen.set(scopeKey, gen)
    const legacyDeleteId =
      value === undefined && options?.legacyPrefix
        ? `${options.legacyPrefix}${legacyKeyByScope.get(scopeKey) ?? scopeKey}`
        : undefined
    const broadcastMeta = value === undefined ? metaForValue(previous) : metaForValue(value)
    const cachedId = scopeToStorageId.get(scopeKey)
    if (cachedId) {
      scheduleEncryptedWrite(cachedId, value, legacyDeleteId, broadcastMeta)
      return
    }
    void resolveStorageId(scopeKey, scopeParts).then((storageId) => {
      if (scopeOpGen.get(scopeKey) !== gen) {
        return
      }
      scheduleEncryptedWrite(storageId, value, legacyDeleteId, broadcastMeta)
    })
  }

  async function restoreFromDisk(
    scopeKey: string,
    restoreOpts?: { scopeParts?: readonly string[]; legacyKey?: string; force?: boolean }
  ): Promise<T | undefined> {
    // Capture op generation BEFORE any await so concurrent local edits/deletes are never clobbered.
    const startGen = scopeOpGen.get(scopeKey) ?? 0
    if (!restoreOpts?.force && hydrated.has(scopeKey)) {
      return useDrafts.getState().get(scopeKey)
    }
    if (restoreOpts?.legacyKey) {
      legacyKeyByScope.set(scopeKey, restoreOpts.legacyKey)
    }
    const storageId = await resolveStorageId(scopeKey, restoreOpts?.scopeParts)
    if ((scopeOpGen.get(scopeKey) ?? 0) !== startGen) {
      return useDrafts.getState().get(scopeKey)
    }
    const mode = await getDraftProtectionMode()
    if ((scopeOpGen.get(scopeKey) ?? 0) !== startGen) {
      return useDrafts.getState().get(scopeKey)
    }
    if (mode !== 'os') {
      hydrated.add(scopeKey)
      return useDrafts.getState().get(scopeKey)
    }
    try {
      const v2 = await readAndOpenV2(storageId)
      if ((scopeOpGen.get(scopeKey) ?? 0) !== startGen) {
        return useDrafts.getState().get(scopeKey)
      }
      if (!restoreOpts?.force && hydrated.has(scopeKey)) {
        return useDrafts.getState().get(scopeKey)
      }
      if (v2.found) {
        update(scopeKey, v2.value)
        return v2.value
      }
      if (options?.legacyPrefix) {
        const legacyLookup = restoreOpts?.legacyKey ?? legacyKeyByScope.get(scopeKey) ?? scopeKey
        const legacy = await readAndMigrateLegacy(scopeKey, storageId, legacyLookup)
        if (legacy.migrated) {
          return useDrafts.getState().get(scopeKey)
        }
      }
      if ((scopeOpGen.get(scopeKey) ?? 0) === startGen && (restoreOpts?.force || !hydrated.has(scopeKey))) {
        update(scopeKey, undefined)
      }
      return useDrafts.getState().get(scopeKey)
    } catch {
      hydrated.add(scopeKey)
      warnDraftStorageFailure()
      return useDrafts.getState().get(scopeKey)
    }
  }

  subscribeDraftBroadcast((message) => {
    const scopeKey = storageIdToScope.get(message.key)
    if (!scopeKey || hasPendingDraftWrite(message.key)) {
      return
    }
    if (message.action === 'delete') {
      const local = useDrafts.getState().get(scopeKey)
      if (local === undefined) {
        return
      }
      const localMeta = metaForValue(local)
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
    restore: (scopeKey, restoreOpts) => restoreFromDisk(scopeKey, restoreOpts)
  }
}

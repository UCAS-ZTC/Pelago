// Bounded LRU metadata index for scoped drafts so delete() and long sessions never leak auxiliary Map/Set entries.

import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import type { DraftBroadcastMeta } from './draft-protection-and-broadcast'

export const DEFAULT_MAX_DRAFT_INDEX_ENTRIES = 256

export function parseScopePartsFromKey(scopeKey: string): readonly string[] {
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

export function isSealedDraftRecord(
  value: unknown,
  version: 1 | 2
): value is { version: number; sealed: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'version' in value &&
    value.version === version &&
    'sealed' in value &&
    typeof value.sealed === 'string'
  )
}

export function buildDraftBroadcastMeta(value: unknown): DraftBroadcastMeta | undefined {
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

export type DraftScopeIndexStats = {
  hydrated: number
  scopeToStorageId: number
  storageIdToScope: number
  legacyKeyByScope: number
  scopeOpGen: number
}

export type DraftScopeIndex = {
  isHydrated: (scopeKey: string) => boolean
  markHydrated: (scopeKey: string) => void
  getStorageId: (scopeKey: string) => string | undefined
  setStorageMapping: (scopeKey: string, storageId: string) => void
  getScopeForStorageId: (storageId: string) => string | undefined
  getLegacyKey: (scopeKey: string) => string | undefined
  setLegacyKey: (scopeKey: string, legacyKey: string) => void
  getOpGen: (scopeKey: string) => number
  bumpOpGen: (scopeKey: string) => number
  beginAsync: (scopeKey: string) => void
  endAsync: (scopeKey: string) => number
  purge: (scopeKey: string) => void
  evictOverflow: (
    isActiveScope: (scopeKey: string) => boolean,
    isPendingStorageId: (storageId: string) => boolean
  ) => void
  getStats: () => DraftScopeIndexStats
}

export function createDraftScopeIndex(maxEntries = DEFAULT_MAX_DRAFT_INDEX_ENTRIES): DraftScopeIndex {
  const limit = Math.max(1, Math.floor(maxEntries))
  const hydrated = new Set<string>()
  const scopeToStorageId = new Map<string, string>()
  const storageIdToScope = new Map<string, string>()
  const legacyKeyByScope = new Map<string, string>()
  const scopeOpGen = new Map<string, number>()
  const accessOrder = new Set<string>()
  const inFlightByScope = new Map<string, number>()
  let nextGen = 0

  function touch(scopeKey: string): void {
    accessOrder.delete(scopeKey)
    accessOrder.add(scopeKey)
  }

  function hasInFlight(scopeKey: string): boolean {
    return (inFlightByScope.get(scopeKey) ?? 0) > 0
  }

  function purge(scopeKey: string): void {
    hydrated.delete(scopeKey)
    legacyKeyByScope.delete(scopeKey)
    accessOrder.delete(scopeKey)
    const storageId = scopeToStorageId.get(scopeKey)
    if (storageId !== undefined) {
      scopeToStorageId.delete(scopeKey)
      if (storageIdToScope.get(storageId) === scopeKey) {
        storageIdToScope.delete(storageId)
      }
    }
    if (!hasInFlight(scopeKey)) {
      scopeOpGen.delete(scopeKey)
    }
  }

  function canEvict(
    scopeKey: string,
    isPendingStorageId: (storageId: string) => boolean
  ): boolean {
    if (hasInFlight(scopeKey)) {
      return false
    }
    const storageId = scopeToStorageId.get(scopeKey)
    return storageId === undefined || !isPendingStorageId(storageId)
  }

  function evictOverflow(
    isActiveScope: (scopeKey: string) => boolean,
    isPendingStorageId: (storageId: string) => boolean
  ): void {
    if (accessOrder.size <= limit) {
      return
    }
    // Pass 1: evict oldest inactive scopes first so open editors stay warm.
    for (const candidate of accessOrder) {
      if (accessOrder.size <= limit) {
        return
      }
      if (!isActiveScope(candidate) && canEvict(candidate, isPendingStorageId)) {
        purge(candidate)
      }
    }
    // Pass 2: if auxiliary indexes still exceed limit, evict oldest non-pending metadata (values remain in Zustand).
    for (const candidate of accessOrder) {
      if (accessOrder.size <= limit) {
        return
      }
      if (canEvict(candidate, isPendingStorageId)) {
        purge(candidate)
      }
    }
  }

  return {
    isHydrated: (scopeKey) => hydrated.has(scopeKey),
    markHydrated: (scopeKey) => {
      hydrated.add(scopeKey)
      touch(scopeKey)
    },
    getStorageId: (scopeKey) => {
      const storageId = scopeToStorageId.get(scopeKey)
      if (storageId !== undefined) {
        touch(scopeKey)
      }
      return storageId
    },
    setStorageMapping: (scopeKey, storageId) => {
      const previousId = scopeToStorageId.get(scopeKey)
      if (previousId !== undefined && previousId !== storageId) {
        if (storageIdToScope.get(previousId) === scopeKey) {
          storageIdToScope.delete(previousId)
        }
      }
      scopeToStorageId.set(scopeKey, storageId)
      storageIdToScope.set(storageId, scopeKey)
      touch(scopeKey)
    },
    getScopeForStorageId: (storageId) => storageIdToScope.get(storageId),
    getLegacyKey: (scopeKey) => legacyKeyByScope.get(scopeKey),
    setLegacyKey: (scopeKey, legacyKey) => {
      legacyKeyByScope.set(scopeKey, legacyKey)
      touch(scopeKey)
    },
    getOpGen: (scopeKey) => scopeOpGen.get(scopeKey) ?? 0,
    bumpOpGen: (scopeKey) => {
      nextGen += 1
      scopeOpGen.set(scopeKey, nextGen)
      touch(scopeKey)
      return nextGen
    },
    beginAsync: (scopeKey) => {
      inFlightByScope.set(scopeKey, (inFlightByScope.get(scopeKey) ?? 0) + 1)
    },
    endAsync: (scopeKey) => {
      const remaining = (inFlightByScope.get(scopeKey) ?? 0) - 1
      if (remaining <= 0) {
        inFlightByScope.delete(scopeKey)
        return 0
      }
      inFlightByScope.set(scopeKey, remaining)
      return remaining
    },
    purge,
    evictOverflow,
    getStats: () => ({
      hydrated: hydrated.size,
      scopeToStorageId: scopeToStorageId.size,
      storageIdToScope: storageIdToScope.size,
      legacyKeyByScope: legacyKeyByScope.size,
      scopeOpGen: scopeOpGen.size
    })
  }
}

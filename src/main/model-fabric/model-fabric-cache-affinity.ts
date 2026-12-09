// Bounded LRU + lazily debounced persistent prompt-cache affinity coordinator (zero timers).
import type { ModelFabricCacheAffinityMode } from '../../shared/model-fabric/model-fabric-routing-schemas'

export const CACHE_AFFINITY_MAX_ENTRIES = 2048
export const CACHE_AFFINITY_FLUSH_INTERVAL_MS = 15_000

export type CacheAffinityEntry = {
  scopeKey: string
  providerId: string
  modelId: string
  keyId: string
  ttlMs: number
  expiresAt: number
  lastHitAt: number
}

export type CacheAffinityPersistenceStore = {
  loadActive: (now: number, limit: number) => CacheAffinityEntry[]
  upsertBatch: (entries: readonly CacheAffinityEntry[]) => void
  deleteScopeKeys: (scopeKeys: readonly string[]) => void
  deleteByProvider: (providerId: string) => void
  deleteByKey: (providerId: string, keyId: string) => void
  deleteByScopePrefix: (prefix: string) => void
  deleteExpired: (now: number) => void
}

/** Formats a collision-free cache affinity scope key without embedding raw prompt text. */
export function buildCacheAffinityScopeKey(params: {
  mode: ModelFabricCacheAffinityMode
  scopeId: string
  sessionId: string
  prefixHash: string | null
}): string | null {
  if (params.mode === 'off') {
    return null
  }
  if (params.mode === 'prefix') {
    return params.prefixHash ? `p:${params.scopeId}:${params.prefixHash}` : null
  }
  return params.sessionId ? `s:${params.scopeId}:${params.sessionId}` : null
}

export class CacheAffinityCoordinator {
  private readonly entries = new Map<string, CacheAffinityEntry>()
  private readonly dirtyUpserts = new Map<string, CacheAffinityEntry>()
  private readonly dirtyDeletes = new Set<string>()
  private readonly maxEntries: number
  private readonly flushIntervalMs: number
  private lastFlushAt = 0
  private hydrated = false

  constructor(
    private readonly store: CacheAffinityPersistenceStore | null = null,
    options: { maxEntries?: number; flushIntervalMs?: number } = {}
  ) {
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries ?? CACHE_AFFINITY_MAX_ENTRIES))
    this.flushIntervalMs = Math.max(
      0,
      Math.floor(options.flushIntervalMs ?? CACHE_AFFINITY_FLUSH_INTERVAL_MS)
    )
  }

  private ensureHydrated(now: number): void {
    if (this.hydrated) {
      return
    }
    this.hydrated = true
    this.lastFlushAt = now
    if (!this.store) {
      return
    }
    try {
      for (const row of this.store.loadActive(now, this.maxEntries)) {
        if (row.expiresAt > now) {
          this.entries.set(row.scopeKey, row)
        }
      }
    } catch {
      // Cache affinity is purely advisory; storage read errors never block requests.
    }
  }

  lookup(scopeKey: string | null, now: number = Date.now()): CacheAffinityEntry | null {
    if (!scopeKey) {
      return null
    }
    this.ensureHydrated(now)
    const entry = this.entries.get(scopeKey)
    if (!entry) {
      return null
    }
    if (entry.expiresAt <= now) {
      this.entries.delete(scopeKey)
      this.dirtyUpserts.delete(scopeKey)
      this.dirtyDeletes.add(scopeKey)
      this.maybeFlush(now)
      return null
    }
    // Bump LRU recency.
    this.entries.delete(scopeKey)
    this.entries.set(scopeKey, entry)
    return entry
  }

  record(
    input: {
      scopeKey: string | null
      providerId: string
      modelId: string
      keyId: string
      ttlMs: number
    },
    now: number = Date.now()
  ): void {
    if (!input.scopeKey || !Number.isFinite(input.ttlMs) || input.ttlMs <= 0) {
      return
    }
    this.ensureHydrated(now)
    const entry: CacheAffinityEntry = {
      scopeKey: input.scopeKey,
      providerId: input.providerId,
      modelId: input.modelId,
      keyId: input.keyId,
      ttlMs: Math.round(input.ttlMs),
      expiresAt: now + Math.round(input.ttlMs),
      lastHitAt: now
    }
    if (this.entries.has(entry.scopeKey)) {
      this.entries.delete(entry.scopeKey)
    } else if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value
      if (oldest !== undefined) {
        this.entries.delete(oldest)
        this.dirtyUpserts.delete(oldest)
        this.dirtyDeletes.add(oldest)
      }
    }
    this.entries.set(entry.scopeKey, entry)
    this.dirtyDeletes.delete(entry.scopeKey)
    this.dirtyUpserts.set(entry.scopeKey, entry)
    this.maybeFlush(now)
  }

  private purgeMemoryMatching(predicate: (entry: CacheAffinityEntry) => boolean): void {
    for (const [k, v] of this.entries) {
      if (predicate(v)) {
        this.entries.delete(k)
        if (this.store) {
          this.dirtyDeletes.add(k)
        }
      }
    }
    for (const [k, v] of this.dirtyUpserts) {
      if (predicate(v)) {
        this.dirtyUpserts.delete(k)
        if (this.store) {
          this.dirtyDeletes.add(k)
        }
      }
    }
  }

  /** Invalidates a single key across memory and persistence (used on 401/403, key disable/remove). */
  invalidateKey(providerId: string, keyId: string): void {
    this.purgeMemoryMatching((v) => v.providerId === providerId && v.keyId === keyId)
    try {
      this.store?.deleteByKey(providerId, keyId)
    } catch {
      // Advisory state.
    }
  }

  /** Invalidates all entries bound to `providerId` (used on provider edit/disable/delete). */
  invalidateProvider(providerId: string): void {
    this.purgeMemoryMatching((v) => v.providerId === providerId)
    try {
      this.store?.deleteByProvider(providerId)
    } catch {
      // Advisory state.
    }
  }

  /** Invalidates all entries for a route group scope (`group:<groupId>`). */
  invalidateScopeId(scopeId: string): void {
    const prefixes = [`s:${scopeId}:`, `p:${scopeId}:`]
    for (const prefix of prefixes) {
      for (const key of this.entries.keys()) {
        if (key.startsWith(prefix)) {
          this.entries.delete(key)
        }
      }
      for (const key of this.dirtyUpserts.keys()) {
        if (key.startsWith(prefix)) {
          this.dirtyUpserts.delete(key)
        }
      }
      try {
        this.store?.deleteByScopePrefix(prefix)
      } catch {
        // Advisory state.
      }
    }
  }

  private maybeFlush(now: number): void {
    if (!this.store) {
      this.dirtyUpserts.clear()
      this.dirtyDeletes.clear()
      return
    }
    if (now - this.lastFlushAt < this.flushIntervalMs) {
      return
    }
    this.flush(now)
  }

  flush(now: number = Date.now()): void {
    this.lastFlushAt = now
    if (!this.store || (this.dirtyUpserts.size === 0 && this.dirtyDeletes.size === 0)) {
      return
    }
    const upserts = [...this.dirtyUpserts.values()]
    const deletes = [...this.dirtyDeletes]
    this.dirtyUpserts.clear()
    this.dirtyDeletes.clear()
    try {
      if (deletes.length > 0) {
        this.store.deleteScopeKeys(deletes)
      }
      if (upserts.length > 0) {
        this.store.upsertBatch(upserts)
      }
    } catch {
      // Advisory state.
    }
  }

  size(): number {
    return this.entries.size
  }
}

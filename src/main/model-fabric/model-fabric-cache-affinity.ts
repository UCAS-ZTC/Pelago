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
  /** Optional non-blocking async loader backed by the off-main-thread bots DB worker. */
  loadActiveAsync?: (now: number, limit: number) => Promise<CacheAffinityEntry[]>
  /** Optional gate controlling eager startup hydration (defaults to true when `loadActiveAsync` is provided). */
  shouldEagerHydrate?: () => boolean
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
  if (params.mode === 'off') { return null }
  if (params.mode === 'prefix') {
    return params.prefixHash ? `p:${params.scopeId}:${params.prefixHash}` : null
  }
  return params.sessionId ? `s:${params.scopeId}:${params.sessionId}` : null
}

export class CacheAffinityCoordinator {
  private readonly entries = new Map<string, CacheAffinityEntry>()
  private readonly dirtyUpserts = new Map<string, CacheAffinityEntry>()
  private readonly dirtyDeletes = new Set<string>()
  private readonly preHydration = {
    touchedKeys: new Set<string>(),
    providers: new Set<string>(),
    keys: new Set<string>(),
    prefixes: new Set<string>()
  }
  private readonly maxEntries: number
  private readonly flushIntervalMs: number
  private lastFlushAt = 0
  private hydrated = false
  private asyncHydrated = false
  private hydrationPromise: Promise<void> | null = null

  constructor(
    private readonly store: CacheAffinityPersistenceStore | null = null,
    options: { maxEntries?: number; flushIntervalMs?: number } = {}
  ) {
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries ?? CACHE_AFFINITY_MAX_ENTRIES))
    this.flushIntervalMs = Math.max(0, Math.floor(options.flushIntervalMs ?? CACHE_AFFINITY_FLUSH_INTERVAL_MS))
  }

  /** Non-blocking async hydration merging persisted pins beneath live in-memory writes/invalidations. */
  hydrateAsync(now: number = Date.now()): Promise<void> {
    if (!this.store) {
      this.hydrated = true
      this.asyncHydrated = true
      return Promise.resolve()
    }
    if (this.asyncHydrated) { return Promise.resolve() }
    if (this.hydrationPromise) { return this.hydrationPromise }
    const loader = this.store.loadActiveAsync
    if (!loader) {
      this.ensureHydrated(now)
      this.asyncHydrated = true
      return Promise.resolve()
    }
    this.hydrated = true
    if (this.lastFlushAt === 0) { this.lastFlushAt = now }
    let task!: Promise<void>
    task = (async () => {
      try {
        const rows = await Promise.resolve().then(() => loader(now, this.maxEntries))
        this.mergeHydratedRows(rows, now)
      } catch {
        // Advisory cache: read failures never block requests.
      } finally {
        this.asyncHydrated = true
        this.preHydration.touchedKeys.clear()
        this.preHydration.providers.clear()
        this.preHydration.keys.clear()
        this.preHydration.prefixes.clear()
        if (this.hydrationPromise === task) { this.hydrationPromise = null }
      }
    })()
    this.hydrationPromise = task
    return task
  }

  private mergeHydratedRows(rows: readonly CacheAffinityEntry[], now: number): void {
    const newerInMemory = [...this.entries.entries()]
    const newerKeys = new Set(newerInMemory.map(([k]) => k))
    this.entries.clear()
    for (const row of rows) {
      if (
        row.expiresAt <= now ||
        newerKeys.has(row.scopeKey) ||
        this.preHydration.touchedKeys.has(row.scopeKey) ||
        this.preHydration.providers.has(row.providerId) ||
        this.preHydration.keys.has(`${row.providerId}\0${row.keyId}`) ||
        [...this.preHydration.prefixes].some((prefix) => row.scopeKey.startsWith(prefix))
      ) {
        continue
      }
      this.entries.set(row.scopeKey, row)
    }
    for (const [k, v] of newerInMemory) { this.entries.set(k, v) }
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) { break }
      this.entries.delete(oldest)
    }
  }

  private ensureHydrated(now: number): void {
    if (this.hydrated) { return }
    this.hydrated = true
    this.lastFlushAt = now
    if (!this.store) { this.asyncHydrated = true; return }
    if (this.store.loadActiveAsync) { void this.hydrateAsync(now); return }
    try {
      for (const row of this.store.loadActive(now, this.maxEntries)) {
        if (row.expiresAt > now) { this.entries.set(row.scopeKey, row) }
      }
    } catch {
      // Advisory cache.
    } finally {
      this.asyncHydrated = true
    }
  }

  lookup(scopeKey: string | null, now: number = Date.now()): CacheAffinityEntry | null {
    if (!scopeKey) { return null }
    this.ensureHydrated(now)
    const entry = this.entries.get(scopeKey)
    if (!entry) { return null }
    if (entry.expiresAt <= now) {
      this.entries.delete(scopeKey)
      this.dirtyUpserts.delete(scopeKey)
      this.dirtyDeletes.add(scopeKey)
      if (!this.asyncHydrated) { this.preHydration.touchedKeys.add(scopeKey) }
      this.maybeFlush(now)
      return null
    }
    this.entries.delete(scopeKey)
    this.entries.set(scopeKey, entry)
    return entry
  }

  record(
    input: { scopeKey: string | null; providerId: string; modelId: string; keyId: string; ttlMs: number },
    now: number = Date.now()
  ): void {
    if (!input.scopeKey || !Number.isFinite(input.ttlMs) || input.ttlMs <= 0) { return }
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
        if (!this.asyncHydrated) { this.preHydration.touchedKeys.add(oldest) }
      }
    }
    this.entries.set(entry.scopeKey, entry)
    this.dirtyDeletes.delete(entry.scopeKey)
    this.dirtyUpserts.set(entry.scopeKey, entry)
    if (!this.asyncHydrated) { this.preHydration.touchedKeys.add(entry.scopeKey) }
    this.maybeFlush(now)
  }

  private purgeMemoryMatching(predicate: (entry: CacheAffinityEntry) => boolean): void {
    for (const [k, v] of this.entries) {
      if (predicate(v)) {
        this.entries.delete(k)
        if (this.store) { this.dirtyDeletes.add(k) }
        if (!this.asyncHydrated) { this.preHydration.touchedKeys.add(k) }
      }
    }
    for (const [k, v] of this.dirtyUpserts) {
      if (predicate(v)) {
        this.dirtyUpserts.delete(k)
        if (this.store) { this.dirtyDeletes.add(k) }
      }
    }
  }

  /** Invalidates a single key across memory and persistence (used on 401/403, key disable/remove). */
  invalidateKey(providerId: string, keyId: string): void {
    if (!this.asyncHydrated) { this.preHydration.keys.add(`${providerId}\0${keyId}`) }
    this.purgeMemoryMatching((v) => v.providerId === providerId && v.keyId === keyId)
    try { this.store?.deleteByKey(providerId, keyId) } catch { /* Advisory state. */ }
  }

  /** Invalidates all entries bound to `providerId` (used on provider edit/disable/delete). */
  invalidateProvider(providerId: string): void {
    if (!this.asyncHydrated) { this.preHydration.providers.add(providerId) }
    this.purgeMemoryMatching((v) => v.providerId === providerId)
    try { this.store?.deleteByProvider(providerId) } catch { /* Advisory state. */ }
  }

  /** Invalidates all entries for a route group scope (`group:<groupId>`). */
  invalidateScopeId(scopeId: string): void {
    for (const prefix of [`s:${scopeId}:`, `p:${scopeId}:`]) {
      if (!this.asyncHydrated) { this.preHydration.prefixes.add(prefix) }
      for (const key of this.entries.keys()) {
        if (key.startsWith(prefix)) { this.entries.delete(key) }
      }
      for (const key of this.dirtyUpserts.keys()) {
        if (key.startsWith(prefix)) { this.dirtyUpserts.delete(key) }
      }
      try { this.store?.deleteByScopePrefix(prefix) } catch { /* Advisory state. */ }
    }
  }

  private maybeFlush(now: number): void {
    if (!this.store) {
      this.dirtyUpserts.clear()
      this.dirtyDeletes.clear()
      return
    }
    if (now - this.lastFlushAt >= this.flushIntervalMs) { this.flush(now) }
  }

  flush(now: number = Date.now()): void {
    this.lastFlushAt = now
    if (!this.store || (this.dirtyUpserts.size === 0 && this.dirtyDeletes.size === 0)) { return }
    const upserts = [...this.dirtyUpserts.values()]
    const deletes = [...this.dirtyDeletes]
    this.dirtyUpserts.clear()
    this.dirtyDeletes.clear()
    try {
      if (deletes.length > 0) { this.store.deleteScopeKeys(deletes) }
      if (upserts.length > 0) { this.store.upsertBatch(upserts) }
    } catch { /* Advisory state. */ }
  }

  size(): number {
    return this.entries.size
  }
}

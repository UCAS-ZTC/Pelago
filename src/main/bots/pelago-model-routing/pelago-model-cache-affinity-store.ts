// SQLite persistence adapter for Model Fabric prompt-cache affinity in `pelago-model-ledger.sqlite`.
import type {
  CacheAffinityEntry,
  CacheAffinityPersistenceStore
} from '../../model-fabric/model-fabric-cache-affinity'
import { isJsonRecord } from '../../model-fabric/model-fabric-ir-types'
import type SyncDatabase from '../../sqlite/sync-database'

function escapeLikePrefix(prefix: string): string {
  return prefix.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

function isRawAffinityRow(raw: unknown): raw is {
  scope_key: string
  provider_id: string
  model_id: string
  key_id: string
  ttl_ms: number
  expires_at: number
  last_hit_at: number
} {
  if (!isJsonRecord(raw)) {
    return false
  }
  return (
    typeof raw.scope_key === 'string' &&
    typeof raw.provider_id === 'string' &&
    typeof raw.model_id === 'string' &&
    typeof raw.key_id === 'string' &&
    typeof raw.ttl_ms === 'number' &&
    typeof raw.expires_at === 'number' &&
    typeof raw.last_hit_at === 'number'
  )
}

function runInTransaction(db: SyncDatabase, fn: () => void): void {
  if (db.isTransaction) {
    fn()
    return
  }
  db.exec('BEGIN')
  try {
    fn()
    db.exec('COMMIT')
  } catch (err) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // Ignore secondary rollback failure.
    }
    throw err
  }
}

export function createSqliteCacheAffinityStore(
  getDb: () => SyncDatabase | null
): CacheAffinityPersistenceStore {
  return {
    loadActive(now, limit) {
      const db = getDb()
      if (!db) {
        return []
      }
      const rows = db
        .prepare(
          `SELECT scope_key, provider_id, model_id, key_id, ttl_ms, expires_at, last_hit_at
           FROM pelago_cache_affinity
           WHERE expires_at > ?
           ORDER BY last_hit_at DESC
           LIMIT ?`
        )
        .all(now, Math.max(1, Math.floor(limit)))
      const out: CacheAffinityEntry[] = []
      // Iterate oldest-to-newest so Map insertion order matches LRU eviction order.
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        const row = rows[i]
        if (!isRawAffinityRow(row)) {
          continue
        }
        out.push({
          scopeKey: row.scope_key,
          providerId: row.provider_id,
          modelId: row.model_id,
          keyId: row.key_id,
          ttlMs: row.ttl_ms,
          expiresAt: row.expires_at,
          lastHitAt: row.last_hit_at
        })
      }
      return out
    },

    upsertBatch(entries) {
      const db = getDb()
      if (!db || entries.length === 0) {
        return
      }
      const stmt = db.prepare(
        `INSERT INTO pelago_cache_affinity
           (scope_key, provider_id, model_id, key_id, ttl_ms, expires_at, last_hit_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(scope_key) DO UPDATE SET
           provider_id = excluded.provider_id,
           model_id = excluded.model_id,
           key_id = excluded.key_id,
           ttl_ms = excluded.ttl_ms,
           expires_at = excluded.expires_at,
           last_hit_at = excluded.last_hit_at`
      )
      runInTransaction(db, () => {
        for (const e of entries) {
          stmt.run(e.scopeKey, e.providerId, e.modelId, e.keyId, e.ttlMs, e.expiresAt, e.lastHitAt)
        }
      })
    },

    deleteScopeKeys(scopeKeys) {
      const db = getDb()
      if (!db || scopeKeys.length === 0) {
        return
      }
      const stmt = db.prepare('DELETE FROM pelago_cache_affinity WHERE scope_key = ?')
      runInTransaction(db, () => {
        for (const k of scopeKeys) {
          stmt.run(k)
        }
      })
    },

    deleteByProvider(providerId) {
      const db = getDb()
      db?.prepare('DELETE FROM pelago_cache_affinity WHERE provider_id = ?').run(providerId)
    },

    deleteByKey(providerId, keyId) {
      const db = getDb()
      db?.prepare('DELETE FROM pelago_cache_affinity WHERE provider_id = ? AND key_id = ?').run(
        providerId,
        keyId
      )
    },

    deleteByScopePrefix(prefix) {
      const db = getDb()
      if (!db) {
        return
      }
      db.prepare("DELETE FROM pelago_cache_affinity WHERE scope_key LIKE ? ESCAPE '\\'").run(
        `${escapeLikePrefix(prefix)}%`
      )
    },

    deleteExpired(now) {
      const db = getDb()
      db?.prepare('DELETE FROM pelago_cache_affinity WHERE expires_at <= ?').run(now)
    }
  }
}

export function createLazyCacheAffinityStore(
  resolveStore: () => CacheAffinityPersistenceStore
): CacheAffinityPersistenceStore {
  return {
    loadActive: (now, limit) => resolveStore().loadActive(now, limit),
    upsertBatch: (entries) => resolveStore().upsertBatch(entries),
    deleteScopeKeys: (keys) => resolveStore().deleteScopeKeys(keys),
    deleteByProvider: (pid) => resolveStore().deleteByProvider(pid),
    deleteByKey: (pid, kid) => resolveStore().deleteByKey(pid, kid),
    deleteByScopePrefix: (prefix) => resolveStore().deleteByScopePrefix(prefix),
    deleteExpired: (now) => resolveStore().deleteExpired(now)
  }
}

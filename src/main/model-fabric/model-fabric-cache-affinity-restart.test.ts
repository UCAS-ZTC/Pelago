// R2-14 cache affinity restart verification:
// Prompt-cache affinity pins survive simulated ModelFabricRuntimeService restart via bots-db-worker
// async loadCacheAffinityActive hydration with 0 main-thread SQLite opens and live-write precedence.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { closeBotsDbStores, handleBotsDbRequest } from '../bots/db-worker/bots-db-worker-entry'
import * as ledgerSingleton from '../bots/pelago-model-routing/pelago-model-ledger-singleton'
import {
  bindHostModelLedgerWorker,
  closeHostModelLedgerStore
} from '../bots/pelago-model-routing/pelago-model-ledger-store'
import {
  CacheAffinityCoordinator,
  type CacheAffinityEntry,
  type CacheAffinityPersistenceStore
} from './model-fabric-cache-affinity'
import { createHostCacheAffinityStore } from './model-fabric-host-singleton'
import { createModelFabricProviderStore } from './model-fabric-provider-store'
import { ModelFabricRuntimeService } from './model-fabric-runtime-service'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  bindHostModelLedgerWorker(null)
  closeHostModelLedgerStore()
  closeBotsDbStores()
  _resetSecretStoreForTests()
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('R2-14 prompt-cache affinity async hydration across restarts', () => {
  it('hydrates persisted cache affinity pins across ModelFabricRuntimeService restarts via bots-db-worker with 0 main-thread opens', async () => {
    setSecretStore({
      isEncryptionAvailable: () => true,
      encryptString: (plain) => Buffer.from(plain, 'utf8'),
      decryptString: (cipher) => cipher.toString('utf8'),
      describeProtectionGap: () => null
    })
    const dir = makeTempDir('pelago-r2-14-affinity-')
    const dbPath = join(dir, 'pelago-model-ledger.sqlite')
    const ops: string[] = []
    const pendingWorkerCalls: Promise<unknown>[] = []
    let nextId = 1

    bindHostModelLedgerWorker({
      call: (store, _path, op, args) => {
        ops.push(`${store}.${op}`)
        const p = Promise.resolve().then(() => {
          const res = handleBotsDbRequest({ id: nextId++, store, path: dbPath, op, args })
          if (!res.ok) {
            throw new Error(res.error)
          }
          return res.value
        })
        pendingWorkerCalls.push(p)
        return p
      }
    })

    const mainThreadSpy = vi.spyOn(ledgerSingleton, 'getHostModelLedgerStore')
    const providerStore = createModelFabricProviderStore({ dataDir: dir })

    // Instance 1: record an affinity pin and flush via bots-db-worker.
    const svc1 = new ModelFabricRuntimeService(providerStore, {
      affinityStore: createHostCacheAffinityStore()
    })
    await svc1.hydrateCacheAffinity()
    const now = Date.now()
    svc1.gateway.inProcessDeps().affinity.record(
      {
        scopeKey: 's:group:gm:sess-42',
        providerId: 'prov-primary',
        modelId: 'gm-fast',
        keyId: 'key-primary-1',
        ttlMs: 300_000
      },
      now
    )
    svc1.gateway.flushAffinity()
    svc1.close()
    await Promise.all(pendingWorkerCalls)
    expect(ops).toContain('modelLedger.upsertCacheAffinityBatch')

    // Simulate process restart by closing worker DB handles and creating a brand-new ModelFabricRuntimeService.
    closeBotsDbStores()
    ops.length = 0

    const svc2 = new ModelFabricRuntimeService(providerStore, {
      affinityStore: createHostCacheAffinityStore()
    })
    try {
      await svc2.hydrateCacheAffinity(now + 1_000)
      expect(ops).toContain('modelLedger.loadCacheAffinityActive')

      const hit = svc2.gateway.inProcessDeps().affinity.lookup('s:group:gm:sess-42', now + 1_000)
      expect(hit).not.toBeNull()
      expect(hit?.providerId).toBe('prov-primary')
      expect(hit?.modelId).toBe('gm-fast')
      expect(hit?.keyId).toBe('key-primary-1')

      // Strictly ZERO main-thread SQLite opens across both instances.
      expect(mainThreadSpy).toHaveBeenCalledTimes(0)
    } finally {
      svc2.close()
    }
  })

  it('merges hydrated entries without overwriting newer in-memory pins or reviving invalidated providers', async () => {
    const now = 1_750_000_000_000
    let resolveLoad!: (rows: CacheAffinityEntry[]) => void
    const deferredLoad = new Promise<CacheAffinityEntry[]>((resolve) => {
      resolveLoad = resolve
    })

    const store: CacheAffinityPersistenceStore = {
      loadActive: () => [],
      loadActiveAsync: () => deferredLoad,
      upsertBatch: vi.fn(),
      deleteScopeKeys: vi.fn(),
      deleteByProvider: vi.fn(),
      deleteByKey: vi.fn(),
      deleteByScopePrefix: vi.fn(),
      deleteExpired: vi.fn()
    }

    const coord = new CacheAffinityCoordinator(store)
    const hydration = coord.hydrateAsync(now)

    // Before hydration resolves: overwrite one key in memory and invalidate another provider.
    coord.record(
      {
        scopeKey: 's:group:g1:sess-override',
        providerId: 'prov-new',
        modelId: 'm-new',
        keyId: 'k-new',
        ttlMs: 60_000
      },
      now + 10
    )
    coord.invalidateProvider('prov-dead')

    resolveLoad([
      {
        scopeKey: 's:group:g1:sess-override',
        providerId: 'prov-stale',
        modelId: 'm-stale',
        keyId: 'k-stale',
        ttlMs: 60_000,
        expiresAt: now + 50_000,
        lastHitAt: now - 5_000
      },
      {
        scopeKey: 's:group:g1:sess-dead',
        providerId: 'prov-dead',
        modelId: 'm-dead',
        keyId: 'k-dead',
        ttlMs: 60_000,
        expiresAt: now + 50_000,
        lastHitAt: now - 4_000
      },
      {
        scopeKey: 's:group:g1:sess-survive',
        providerId: 'prov-good',
        modelId: 'm-good',
        keyId: 'k-good',
        ttlMs: 60_000,
        expiresAt: now + 50_000,
        lastHitAt: now - 3_000
      }
    ])
    await hydration

    expect(coord.lookup('s:group:g1:sess-override', now + 20)?.providerId).toBe('prov-new')
    expect(coord.lookup('s:group:g1:sess-dead', now + 20)).toBeNull()
    expect(coord.lookup('s:group:g1:sess-survive', now + 20)?.providerId).toBe('prov-good')
  })
})

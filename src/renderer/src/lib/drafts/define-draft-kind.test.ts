// R1-45 regression tests: delete() metadata cleanup and bounded LRU index eviction in defineDraftKind.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const harness = vi.hoisted(() => ({
  values: new Map<string, unknown>(),
  toastError: vi.fn(),
  protect: vi.fn(),
  getStatus: vi.fn<() => Promise<'os' | 'session-only'>>(),
  commit: vi.fn(),
  transaction: vi.fn()
}))

vi.mock('sonner', () => ({ toast: { error: harness.toastError } }))
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, message: string) => message }))
vi.mock('@/app-shell/storage/indexeddb-connection', () => ({
  indexedDbConnection: () => async () => ({ transaction: harness.transaction }),
  committedTransaction: async () => {},
  settledRequest: async (request: unknown) => request
}))

function installMockWindow(status: 'os' | 'session-only' = 'os'): void {
  harness.getStatus.mockResolvedValue(status)
  harness.protect.mockImplementation(async (mode: string, _id: string, value: string) =>
    mode === 'seal'
      ? Buffer.from(value, 'utf8').toString('base64')
      : Buffer.from(value, 'base64').toString('utf8')
  )
  harness.transaction.mockImplementation(() => ({
    objectStore: () => ({
      get: (key: string) => harness.values.get(key),
      getAllKeys: () => [...harness.values.keys()],
      put: (value: unknown, key: string) => harness.values.set(key, value),
      delete: (key: string) => harness.values.delete(key)
    }),
    commit: harness.commit
  }))
  vi.stubGlobal('window', {
    indexedDB: {},
    addEventListener: vi.fn(),
    api: {
      settings: {
        protectSharedDraft: harness.protect,
        getDraftProtectionStatus: harness.getStatus
      }
    }
  })
}

type TestDraft = { text: string; savedAt: number }

function isTestDraft(value: unknown): value is TestDraft {
  return (
    typeof value === 'object' &&
    value !== null &&
    'text' in value &&
    typeof value.text === 'string' &&
    'savedAt' in value &&
    typeof value.savedAt === 'number'
  )
}

beforeEach(() => {
  harness.values.clear()
  vi.clearAllMocks()
  installMockWindow('os')
})

afterEach(() => {
  harness.values.clear()
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('R1-45 defineDraftKind bounded auxiliary index & delete cleanup', () => {
  it('clears all 5 auxiliary index structures when writing and deleting 500 distinct scopeKeys', async () => {
    const { defineDraftKind } = await import('./define-draft-kind')
    const store = defineDraftKind<TestDraft>('topic', isTestDraft)

    for (let i = 0; i < 500; i += 1) {
      const scopeKey = JSON.stringify(['local', `/workspace/dept-${i}`, `topic-${i}.md`])
      await store.restore(scopeKey, { legacyKey: `legacy-${i}` })
      store.set(scopeKey, { text: `draft-${i}`, savedAt: 1000 + i })
      store.delete(scopeKey)
    }

    await vi.waitFor(() => {
      const stats = store.getIndexStats()
      expect(stats.hydrated).toBe(0)
      expect(stats.scopeToStorageId).toBe(0)
      expect(stats.storageIdToScope).toBe(0)
      expect(stats.legacyKeyByScope).toBe(0)
      expect(stats.scopeOpGen).toBe(0)
    })
    expect(store.useDrafts.getState().size).toBe(0)
  })

  it('enforces LRU maxEntries cap across 400 restores without delete()', async () => {
    const { defineDraftKind } = await import('./define-draft-kind')
    const store = defineDraftKind<TestDraft>('dept-memory', isTestDraft)

    for (let i = 0; i < 400; i += 1) {
      const scopeKey = JSON.stringify(['local', `dept-${i}`])
      await store.restore(scopeKey, { legacyKey: `dept-${i}` })
    }

    const stats = store.getIndexStats()
    expect(stats.hydrated).toBeLessThanOrEqual(256)
    expect(stats.scopeToStorageId).toBeLessThanOrEqual(256)
    expect(stats.storageIdToScope).toBeLessThanOrEqual(256)
    expect(stats.legacyKeyByScope).toBeLessThanOrEqual(256)
    expect(stats.scopeOpGen).toBeLessThanOrEqual(256)
  })

  it('bounds auxiliary index maps under custom maxEntries while keeping active drafts readable and deletable', async () => {
    const { defineDraftKind } = await import('./define-draft-kind')
    const store = defineDraftKind<TestDraft>('channel-purpose', isTestDraft, { maxEntries: 64 })

    for (let i = 0; i < 150; i += 1) {
      const scopeKey = JSON.stringify(['local', `chan-${i}`])
      store.set(scopeKey, { text: `purpose-${i}`, savedAt: 2000 + i })
    }

    await vi.waitFor(() => expect(harness.values.size).toBe(150))
    // Flush microtasks so write promises clear `writes` map, then trigger one more set for LRU eviction.
    await new Promise((resolve) => setTimeout(resolve, 0))
    const latestKey = JSON.stringify(['local', 'chan-final'])
    store.set(latestKey, { text: 'final', savedAt: 5000 })

    await vi.waitFor(() => {
      const stats = store.getIndexStats()
      expect(stats.hydrated).toBeLessThanOrEqual(64)
      expect(stats.scopeToStorageId).toBeLessThanOrEqual(64)
      expect(stats.storageIdToScope).toBeLessThanOrEqual(64)
      expect(stats.scopeOpGen).toBeLessThanOrEqual(64)
    })

    // Evicted scope still preserves its active draft value in Zustand and deletes cleanly via on-demand hash.
    const oldestKey = JSON.stringify(['local', 'chan-0'])
    expect(store.get(oldestKey)?.text).toBe('purpose-0')
    store.delete(oldestKey)
    expect(store.get(oldestKey)).toBeUndefined()
  })
})

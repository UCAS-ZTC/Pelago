import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const harness = vi.hoisted(() => ({
  values: new Map<string, unknown>(),
  toastError: vi.fn(),
  protect: vi.fn(),
  getStatus: vi.fn<() => Promise<'os' | 'session-only'>>(),
  commit: vi.fn(),
  transaction: vi.fn(),
  channels: [] as FakeBroadcastChannel[]
}))

class FakeBroadcastChannel {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null
  constructor(readonly name: string) {
    harness.channels.push(this)
  }
  postMessage(data: unknown): void {
    for (const peer of harness.channels) {
      if (peer !== this && peer.name === this.name) {
        peer.onmessage?.({ data } as MessageEvent<unknown>)
      }
    }
  }
  close(): void {
    const idx = harness.channels.indexOf(this)
    if (idx !== -1) {
      harness.channels.splice(idx, 1)
    }
  }
}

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
  vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel)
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

beforeEach(() => {
  harness.values.clear()
  harness.channels.length = 0
  vi.clearAllMocks()
  installMockWindow('os')
})

afterEach(() => {
  harness.values.clear()
  harness.channels.length = 0
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('encrypted-scoped-drafts v2 engine', () => {
  it('produces opaque SHA-256 base64url IDB keys leaking zero paths, topic names, or fact text', async () => {
    const mod = await import('./encrypted-scoped-drafts')
    const secretPath = 'C:\\Users\\Alice\\SecretCompany\\_shared'
    const secretTopic = 'q4-merger-plan.md'
    const secretFact = 'Revenue target is $42M confidential'

    const storageId = await mod.buildDraftStorageId('topic', ['local', secretPath, secretTopic])
    expect(storageId).toMatch(/^pelago-draft:v2:topic:[A-Za-z0-9_-]{43}$/)
    expect(storageId).not.toContain('Alice')
    expect(storageId).not.toContain('merger')

    // Verify pure-JS SHA-256 sync matches Node's native SHA-256 identically.
    const expectedHash = createHash('sha256').update(secretFact, 'utf8').digest('base64url')
    expect(mod.sha256Base64UrlSync(secretFact)).toBe(expectedHash)

    // Verify fallback when crypto.subtle is absent produces the exact same hash.
    const origCrypto = globalThis.crypto
    vi.stubGlobal('crypto', {})
    try {
      const fallbackId = await mod.buildDraftStorageId('topic', ['local', secretPath, secretTopic])
      expect(fallbackId).toBe(storageId)
    } finally {
      vi.stubGlobal('crypto', origCrypto)
    }

    const parts = ['local', secretPath, secretTopic]
    const key = mod.draftScopeKey(parts)
    mod.topicScopedDrafts.set(
      key,
      {
        text: secretFact,
        baselineSignature: 'sig-1',
        baselineText: 'old',
        savedAt: 1_700_000_000_000,
        entityLabel: secretTopic
      },
      parts
    )
    await vi.waitFor(() => expect(harness.values.has(storageId)).toBe(true))
    const serializedStore = JSON.stringify([...harness.values.entries()])
    expect(serializedStore).not.toContain(secretPath)
    expect(serializedStore).not.toContain(secretTopic)
    expect(serializedStore).not.toContain(secretFact)
  })

  it('migrates legacy v1 soul and memory-add records into v2 hashed keys and deletes v1', async () => {
    const soulLegacyKey = '["local","/vault/_shared"]'
    const memLegacyKey = '["local","/vault/_shared"]'
    const legacySoulRecord = {
      version: 1,
      sealed: Buffer.from(
        JSON.stringify({ text: 'New Charter', soul: 'Old Charter', soulSignature: 'sig-old' })
      ).toString('base64')
    }
    const legacyMemRecord = {
      version: 1,
      sealed: Buffer.from(JSON.stringify('Remember to verify links')).toString('base64')
    }
    harness.values.set(`soul:${soulLegacyKey}`, legacySoulRecord)
    harness.values.set(`memory:${memLegacyKey}`, legacyMemRecord)

    const mod = await import('./encrypted-scoped-drafts')
    const restoredSoul = await mod.soulScopedDrafts.restore(soulLegacyKey, {
      legacyKey: soulLegacyKey
    })
    const restoredMem = await mod.memoryAddScopedDrafts.restore(memLegacyKey, {
      legacyKey: memLegacyKey
    })

    expect(restoredSoul).toMatchObject({
      text: 'New Charter',
      baselineText: 'Old Charter',
      baselineSignature: 'sig-old'
    })
    expect(restoredMem).toMatchObject({ text: 'Remember to verify links' })

    expect(harness.values.has(`soul:${soulLegacyKey}`)).toBe(false)
    expect(harness.values.has(`memory:${memLegacyKey}`)).toBe(false)
    const keys = [...harness.values.keys()]
    expect(keys.some((k) => k.startsWith('pelago-draft:v2:soul:'))).toBe(true)
    expect(keys.some((k) => k.startsWith('pelago-draft:v2:memory-add:'))).toBe(true)
  })

  it('stays strictly in session memory without touching IndexedDB or toasting when protection is session-only', async () => {
    installMockWindow('session-only')
    const mod = await import('./encrypted-scoped-drafts')
    expect(await mod.getDraftProtectionMode()).toBe('session-only')

    const parts = ['local', 'dept-eng']
    const key = mod.draftScopeKey(parts)
    mod.deptMemoryScopedDrafts.set(
      key,
      { text: 'In-memory only draft', baselineSignature: 's1', savedAt: Date.now() },
      parts
    )
    await new Promise((resolve) => setTimeout(resolve, 30))

    expect(mod.deptMemoryScopedDrafts.get(key)?.text).toBe('In-memory only draft')
    expect(harness.values.size).toBe(0)
    expect(harness.protect).not.toHaveBeenCalled()
    expect(harness.toastError).not.toHaveBeenCalled()
    expect(harness.transaction).not.toHaveBeenCalled()
  })

  it('synchronizes writes and deletes across windows via BroadcastChannel', async () => {
    const mod = await import('./encrypted-scoped-drafts')
    const parts = ['local', 'dept-sync']
    const key = mod.draftScopeKey(parts)
    const storageId = await mod.buildDraftStorageId('dept-memory', parts)

    // Hydrate scope in window A so it registers storageId <-> scopeKey mapping.
    await mod.deptMemoryScopedDrafts.restore(key, { scopeParts: parts })
    expect(mod.deptMemoryScopedDrafts.get(key)).toBeUndefined()

    // Simulate window B writing to IDB and posting a BroadcastChannel message.
    const payload = { text: 'Edited in Window B', baselineSignature: 'sig-b', savedAt: 1234 }
    const sealed = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')
    harness.values.set(storageId, { version: 2, sealed, updatedAt: Date.now() })
    const peerChannel = new FakeBroadcastChannel('pelago-drafts')
    peerChannel.postMessage({ key: storageId, action: 'set', rev: 1, senderId: 'window-b' })

    await vi.waitFor(() =>
      expect(mod.deptMemoryScopedDrafts.get(key)?.text).toBe('Edited in Window B')
    )

    // Simulate window B deleting the draft.
    harness.values.delete(storageId)
    peerChannel.postMessage({ key: storageId, action: 'delete', rev: 2, senderId: 'window-b' })

    await vi.waitFor(() => expect(mod.deptMemoryScopedDrafts.get(key)).toBeUndefined())
  })

  it('prunes expired draft records older than 30 days while retaining fresh ones', async () => {
    const now = 1_800_000_000_000
    const mod = await import('./encrypted-scoped-drafts')
    harness.values.set('pelago-draft:v2:topic:expired00000000000000000', {
      version: 2,
      sealed: 'old',
      updatedAt: now - mod.DRAFT_TTL_MS - 1_000
    })
    harness.values.set('pelago-draft:v2:topic:fresh0000000000000000000', {
      version: 2,
      sealed: 'fresh',
      updatedAt: now - 60_000
    })

    const removed = await mod.pruneExpiredDrafts(now)
    expect(removed).toBe(1)
    expect(harness.values.has('pelago-draft:v2:topic:expired00000000000000000')).toBe(false)
    expect(harness.values.has('pelago-draft:v2:topic:fresh0000000000000000000')).toBe(true)
  })

  it('prevents a delayed seal from resurrecting a deleted draft (supersede guard)', async () => {
    const mod = await import('./encrypted-scoped-drafts')
    const parts = ['local', 'grp-1']
    const key = mod.draftScopeKey(parts)
    const storageId = await mod.buildDraftStorageId('channel-purpose', parts)
    await mod.channelPurposeScopedDrafts.restore(key, { scopeParts: parts })

    const slowSeal = Promise.withResolvers<string>()
    harness.protect.mockReturnValueOnce(slowSeal.promise)
    mod.channelPurposeScopedDrafts.set(
      key,
      { text: 'stale draft', baselineSignature: 's1', savedAt: 1 },
      parts
    )
    await vi.waitFor(() => expect(harness.protect).toHaveBeenCalledTimes(1))

    mod.channelPurposeScopedDrafts.delete(key, parts)
    slowSeal.resolve('delayed-ciphertext')

    await vi.waitFor(() => expect(harness.values.has(storageId)).toBe(false))
    expect(mod.channelPurposeScopedDrafts.get(key)).toBeUndefined()
  })

  it('[P1-7] captures startGen before awaits so concurrent local edits win over stale restoreFromDisk', async () => {
    const statusGate = Promise.withResolvers<'os' | 'session-only'>()
    harness.getStatus.mockReturnValueOnce(statusGate.promise)
    const mod = await import('./encrypted-scoped-drafts')
    const parts = ['local', 'dept-race']
    const key = mod.draftScopeKey(parts)
    const storageId = await mod.buildDraftStorageId('dept-memory', parts)

    const stalePayload = { text: 'Stale IDB draft', baselineSignature: 's1', savedAt: 100 }
    harness.values.set(storageId, {
      version: 2,
      sealed: Buffer.from(JSON.stringify(stalePayload), 'utf8').toString('base64'),
      updatedAt: Date.now()
    })

    const restoring = mod.deptMemoryScopedDrafts.restore(key, { scopeParts: parts })
    // Synchronous edit arrives BEFORE getDraftProtectionMode resolves!
    mod.deptMemoryScopedDrafts.set(
      key,
      { text: 'Fresh local edit', baselineSignature: 's1', savedAt: 200 },
      parts
    )
    statusGate.resolve('os')
    await restoring

    expect(mod.deptMemoryScopedDrafts.get(key)?.text).toBe('Fresh local edit')
  })

  it('[P1-7] ignores out-of-order broadcast revs and refuses remote delete of a newer divergent draft', async () => {
    const { getDiskBaselineSignature } = await import('../../../../shared/file-write/disk-baseline-signature')
    const mod = await import('./encrypted-scoped-drafts')
    const parts = ['local', 'dept-bcast']
    const key = mod.draftScopeKey(parts)
    const storageId = await mod.buildDraftStorageId('dept-memory', parts)
    await mod.deptMemoryScopedDrafts.restore(key, { scopeParts: parts })

    const peer = new FakeBroadcastChannel('pelago-drafts')
    const v2Payload = { text: 'Window B newer edit', baselineSignature: 's1', savedAt: 2000 }
    const v2Serialized = JSON.stringify(v2Payload)
    harness.values.set(storageId, {
      version: 2,
      sealed: Buffer.from(v2Serialized, 'utf8').toString('base64'),
      updatedAt: Date.now()
    })
    peer.postMessage({ key: storageId, action: 'set', rev: 5, senderId: 'win-peer', savedAt: 2000 })
    await vi.waitFor(() =>
      expect(mod.deptMemoryScopedDrafts.get(key)?.text).toBe('Window B newer edit')
    )

    // Out-of-order lower rev (rev 3 <= 5) MUST be ignored.
    const olderPayload = { text: 'Stale rev 3', baselineSignature: 's1', savedAt: 1500 }
    harness.values.set(storageId, {
      version: 2,
      sealed: Buffer.from(JSON.stringify(olderPayload), 'utf8').toString('base64'),
      updatedAt: Date.now()
    })
    peer.postMessage({ key: storageId, action: 'set', rev: 3, senderId: 'win-peer', savedAt: 1500 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mod.deptMemoryScopedDrafts.get(key)?.text).toBe('Window B newer edit')

    // Remote delete from another sender with a divergent digest (Window A discarding its older draft) MUST NOT wipe Window B!
    peer.postMessage({
      key: storageId,
      action: 'delete',
      rev: 1,
      senderId: 'win-other',
      savedAt: 2500,
      payloadDigest: getDiskBaselineSignature(JSON.stringify({ text: 'Older A draft', savedAt: 1000 }))
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mod.deptMemoryScopedDrafts.get(key)?.text).toBe('Window B newer edit')

    // Remote delete with matching payloadDigest DOES clear Window B cleanly!
    peer.postMessage({
      key: storageId,
      action: 'delete',
      rev: 2,
      senderId: 'win-other',
      savedAt: 2000,
      payloadDigest: getDiskBaselineSignature(v2Serialized)
    })
    await vi.waitFor(() => expect(mod.deptMemoryScopedDrafts.get(key)).toBeUndefined())
  })

  it('[P2-4] normalizes Windows CRLF line endings for equality without altering raw signatures', async () => {
    const mod = await import('./encrypted-scoped-drafts')
    expect(mod.isLineEndingNormalizedEqual('a\r\nb\r\n', 'a\nb\n')).toBe(true)
    expect(mod.isLineEndingNormalizedEqual('a\r\nb', 'a\nc')).toBe(false)
  })
})

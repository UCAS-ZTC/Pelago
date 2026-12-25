import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const disk = vi.hoisted(() => ({
  values: new Map<string, unknown>(),
  error: vi.fn(),
  read: vi.fn(),
  protect: vi.fn(),
  commit: vi.fn(),
  transaction: vi.fn()
}))

vi.mock('sonner', () => ({ toast: { error: disk.error } }))
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, message: string) => message }))
vi.mock('@/app-shell/storage/indexeddb-connection', () => ({
  indexedDbConnection: () => async () => ({ transaction: disk.transaction }),
  committedTransaction: async () => {},
  settledRequest: async (request: unknown) => request
}))

beforeEach(() => {
  vi.stubGlobal('window', { indexedDB: {}, api: { settings: { protectSharedDraft: disk.protect } } })
  disk.protect.mockImplementation(async (mode: string, _id: string, value: string) =>
    mode === 'seal' ? Buffer.from(value).toString('base64') : Buffer.from(value, 'base64').toString()
  )
  disk.read.mockImplementation((key: string) => disk.values.get(key))
  disk.transaction.mockImplementation(() => ({
    objectStore: () => ({
      get: disk.read,
      put: (value: unknown, key: string) => disk.values.set(key, value),
      delete: (key: string) => disk.values.delete(key)
    }),
    commit: disk.commit
  }))
})

afterEach(() => {
  disk.values.clear()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('restores each scope into a fresh renderer, preserving the original revision and explicit clears', async () => {
  const first = await import('./shared-hub-drafts')
  const key = first.draftKey('local', '/one')
  const soul = { text: '', soul: 'old text', soulSignature: 'v1' }
  first.soulDrafts.set(key, soul)
  first.memoryDrafts.set(key, '中文草稿')
  await vi.waitFor(() => expect(disk.commit).toHaveBeenCalledTimes(2))
  expect(JSON.stringify([...disk.values.values()])).not.toMatch(/中文草稿|old text/)
  expect(disk.transaction).toHaveBeenCalledWith('drafts', 'readwrite', { durability: 'strict' })
  vi.resetModules()
  const next = await import('./shared-hub-drafts')
  await next.soulDrafts.restore(key)
  await next.memoryDrafts.restore(key)
  expect(next.soulDrafts.get(key)).toEqual(soul)
  expect(next.memoryDrafts.get(key)).toBe('中文草稿')
  for (const other of [next.draftKey('local', '/two'), next.draftKey('env:other', '/one')]) {
    await next.memoryDrafts.restore(other)
    expect(next.memoryDrafts.get(other)).toBeUndefined()
  }
  next.soulDrafts.delete(key)
  next.memoryDrafts.delete(key)
  await vi.waitFor(() => expect(disk.values.size).toBe(0))
})

it('ignores a late restore after a new edit and keeps memory available if a write fails', async () => {
  const { memoryDrafts } = await import('./shared-hub-drafts')
  const slow = Promise.withResolvers<string>()
  disk.read.mockReturnValueOnce(slow.promise)
  const loading = memoryDrafts.restore('same')
  await vi.waitFor(() => expect(disk.read).toHaveBeenCalled())
  disk.transaction.mockImplementationOnce(() => { throw new Error('quota') })
  memoryDrafts.set('same', 'latest')
  slow.resolve('old')
  await loading
  expect(memoryDrafts.get('same')).toBe('latest')
  await vi.waitFor(() => expect(disk.error).toHaveBeenCalledOnce())
})

it('migrates legacy text to v2 hashed keys and never falls back to plaintext when protection is unavailable', async () => {
  const { memoryDrafts } = await import('./shared-hub-drafts')
  disk.values.set('memory:one', 'legacy')
  await memoryDrafts.restore('one')
  expect(memoryDrafts.get('one')).toBe('legacy')
  expect(disk.values.has('memory:one')).toBe(false)
  const v2Entries = [...disk.values.entries()].filter(([k]) =>
    k.startsWith('pelago-draft:v2:memory-add:')
  )
  expect(v2Entries).toHaveLength(1)
  expect(v2Entries[0][1]).toEqual({
    version: 2,
    sealed: expect.any(String),
    updatedAt: expect.any(Number)
  })
  disk.protect.mockResolvedValueOnce(null)
  memoryDrafts.set('two', 'private')
  await vi.waitFor(() => expect(disk.error).toHaveBeenCalledOnce())
  expect(memoryDrafts.get('two')).toBe('private')
  expect(disk.values.size).toBe(1)
})

it('keeps unreadable drafts intact and never restores a stale write after discard', async () => {
  const { memoryDrafts } = await import('./shared-hub-drafts')
  const record = { version: 1, sealed: 'unavailable' }
  disk.values.set('memory:one', record)
  disk.protect.mockResolvedValueOnce(null)
  await memoryDrafts.restore('one')
  expect(memoryDrafts.get('one')).toBeUndefined()
  expect(disk.values.get('memory:one')).toEqual(record)
  expect(disk.error).toHaveBeenCalledOnce()
  const slow = Promise.withResolvers<string>()
  disk.protect.mockReturnValueOnce(slow.promise)
  memoryDrafts.set('one', 'first')
  await vi.waitFor(() => expect(disk.protect).toHaveBeenCalledTimes(2))
  memoryDrafts.set('one', 'later')
  memoryDrafts.delete('one')
  slow.resolve('delayed')
  await vi.waitFor(() => expect(disk.values.size).toBe(0))
  expect(disk.commit).toHaveBeenCalledOnce()
})

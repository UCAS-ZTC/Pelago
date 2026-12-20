import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ probe: vi.fn(), legacy: vi.fn() }))
vi.mock('electron', () => ({
  app: { isReady: () => true },
  safeStorage: { isAsyncEncryptionAvailable: mocks.probe, isEncryptionAvailable: mocks.legacy }
}))

afterEach(() => {
  vi.clearAllMocks()
  vi.resetModules()
  vi.unstubAllGlobals()
})

it('uses the ready Windows provider without bypassing a subsequent keychain hold', async () => {
  const api = await import('./safe-storage-availability')
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'win32' } }))
  mocks.probe.mockResolvedValue(true)
  await api.prepareWindowsSafeStorage()
  expect(api.guardedSafeStorage.isEncryptionAvailable()).toBe(true)
  api.withholdSafeStorage('blocked')
  expect(api.guardedSafeStorage.isEncryptionAvailable()).toBe(false)
  expect(mocks.legacy).not.toHaveBeenCalled()
})

it('keeps the synchronous vault available if the Windows async probe fails', async () => {
  const api = await import('./safe-storage-availability')
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'win32' } }))
  mocks.probe.mockRejectedValue(new Error('not supported'))
  mocks.legacy.mockReturnValue(true)
  await api.prepareWindowsSafeStorage()
  expect(api.guardedSafeStorage.isEncryptionAvailable()).toBe(true)
  expect(mocks.legacy).toHaveBeenCalledOnce()
})

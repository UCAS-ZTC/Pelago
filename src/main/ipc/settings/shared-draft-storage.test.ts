import type { IpcMainInvokeEvent } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import { protectSharedDraft } from './shared-draft-storage'

const state = vi.hoisted(() => ({ trusted: true, level: 'os', profile: 'a', mock: false }))
vi.mock('electron', () => ({ app: { commandLine: { hasSwitch: () => state.mock } } }))
vi.mock('../ui', () => ({ isTrustedUIRenderer: () => state.trusted }))
vi.mock('../../orca-profiles/profile-storage-paths', () => ({ getProfileUserDataPath: () => state.profile }))
vi.mock('../../host/electron-secret-store', () => ({ assessSecretProtection: () => ({ level: state.level }) }))
vi.mock('../../host/safe-storage-availability', () => ({
  guardedSafeStorage: {
    encryptStringAsync: async (value: string) => Buffer.from(value),
    decryptStringAsync: async (value: Buffer) => value.toString()
  }
}))

const frame = {}
const event = { senderFrame: frame, sender: { mainFrame: frame } } as IpcMainInvokeEvent
const key = 'memory:["local","test"]'
beforeEach(() => {
  Object.assign(state, { trusted: true, level: 'os', profile: 'a', mock: false })
})

it('binds drafts to their original profile, scope and purpose', async () => {
  const sealed = await protectSharedDraft(event, 'seal', key, 'value')
  expect(await protectSharedDraft(event, 'open', key, sealed)).toBe('value')
  expect(await protectSharedDraft(event, 'open', `${key}other`, sealed)).toBeNull()
  const secret = Buffer.from('{"data":"unrelated"}').toString('base64')
  expect(await protectSharedDraft(event, 'open', key, secret)).toBeNull()
  state.profile = 'b'
  expect(await protectSharedDraft(event, 'open', key, sealed)).toBeNull()
})

it('refuses subframes, other renderers, mock backends and unprotected keychains', async () => {
  const child = { ...event, senderFrame: {} } as IpcMainInvokeEvent
  expect(await protectSharedDraft(child, 'seal', key, 'value')).toBeNull()
  for (const patch of [{ trusted: false }, { mock: true }, { level: 'obfuscated' }, { level: 'unavailable' }]) {
    Object.assign(state, { trusted: true, mock: false, level: 'os' }, patch)
    expect(await protectSharedDraft(event, 'seal', key, 'value')).toBeNull()
  }
})

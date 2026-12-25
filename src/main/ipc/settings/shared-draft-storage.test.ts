import type { IpcMainInvokeEvent } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import { getDraftProtectionStatus, protectSharedDraft } from './shared-draft-storage'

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
const legacyMemoryKey = 'memory:["local","test"]'
const legacySoulKey = 'soul:["local","/tmp/_shared"]'
const v2Tail = 'aB3dE6fG9hI2jK5lM8nO1pQ4rS7tU0vW-xY_z'
const v2Kinds = [
  'soul',
  'memory-add',
  'topic',
  'dept-memory',
  'channel-purpose',
  'fact-edit'
] as const

beforeEach(() => {
  Object.assign(state, { trusted: true, level: 'os', profile: 'a', mock: false })
})

it('allows opening legacy v1 drafts for migration while refusing sealing new legacy keys', async () => {
  for (const key of [legacyMemoryKey, legacySoulKey]) {
    // New legacy seals MUST be rejected so plaintext scope paths are never written again.
    expect(await protectSharedDraft(event, 'seal', key, 'value')).toBeNull()

    // Existing sealed v1 envelopes still open when domain, profile, and key all match.
    const legacySealed = Buffer.from(
      JSON.stringify({ domain: 'pelago.shared-draft.v1', profile: 'a', key, data: 'value' })
    ).toString('base64')
    expect(await protectSharedDraft(event, 'open', key, legacySealed)).toBe('value')
    expect(await protectSharedDraft(event, 'open', `${key}other`, legacySealed)).toBeNull()
    const secret = Buffer.from('{"data":"unrelated"}').toString('base64')
    expect(await protectSharedDraft(event, 'open', key, secret)).toBeNull()
    state.profile = 'b'
    expect(await protectSharedDraft(event, 'open', key, legacySealed)).toBeNull()
    state.profile = 'a'
  }
})

it('accepts all 6 v2 hashed scope kinds and isolates them across kinds, tails, and profiles', async () => {
  for (const kind of v2Kinds) {
    const key = `pelago-draft:v2:${kind}:${v2Tail}`
    const sealed = await protectSharedDraft(event, 'seal', key, `payload:${kind}`)
    expect(sealed).not.toBeNull()
    expect(await protectSharedDraft(event, 'open', key, sealed)).toBe(`payload:${kind}`)
    const otherKind = kind === 'soul' ? 'topic' : 'soul'
    expect(
      await protectSharedDraft(event, 'open', `pelago-draft:v2:${otherKind}:${v2Tail}`, sealed)
    ).toBeNull()
    state.profile = 'b'
    expect(await protectSharedDraft(event, 'open', key, sealed)).toBeNull()
    state.profile = 'a'
  }
  const minTailKey = `pelago-draft:v2:topic:${'A'.repeat(16)}`
  const maxTailKey = `pelago-draft:v2:topic:${'z'.repeat(128)}`
  expect(await protectSharedDraft(event, 'seal', minTailKey, 'min')).not.toBeNull()
  expect(await protectSharedDraft(event, 'seal', maxTailKey, 'max')).not.toBeNull()
})

it('rejects unknown v2 kinds, bad tails, and arbitrary keys', async () => {
  const rejectedKeys = [
    `pelago-draft:v2:unknown:${v2Tail}`,
    `pelago-draft:v1:soul:${v2Tail}`,
    `pelago-draft:v2:soul:${'a'.repeat(15)}`,
    `pelago-draft:v2:soul:${'a'.repeat(129)}`,
    'pelago-draft:v2:soul:contains+slash/and=padding==',
    'pelago-draft:v2:topic:has space in tail 123456',
    'pelago-draft:v2:topic:has:colon:in:tail:123456',
    'other:["local","test"]',
    'memory:plain-without-bracket'
  ]
  for (const badKey of rejectedKeys) {
    expect(await protectSharedDraft(event, 'seal', badKey, 'value')).toBeNull()
  }
})

it('refuses null frames, subframes, other renderers, mock backends and unprotected keychains', async () => {
  const v2Key = `pelago-draft:v2:soul:${v2Tail}`
  const child = { ...event, senderFrame: {} } as IpcMainInvokeEvent
  const nullFrame = { senderFrame: null, sender: { mainFrame: null } } as unknown as IpcMainInvokeEvent
  expect(await protectSharedDraft(child, 'seal', v2Key, 'value')).toBeNull()
  expect(await protectSharedDraft(nullFrame, 'seal', v2Key, 'value')).toBeNull()
  for (const patch of [{ trusted: false }, { mock: true }, { level: 'obfuscated' }, { level: 'unavailable' }]) {
    Object.assign(state, { trusted: true, mock: false, level: 'os' }, patch)
    expect(await protectSharedDraft(event, 'seal', v2Key, 'value')).toBeNull()
  }
})

it('reports draft protection status matching trusted non-null main-frame OS keychain availability', () => {
  expect(getDraftProtectionStatus(event)).toBe('os')
  const child = { ...event, senderFrame: {} } as IpcMainInvokeEvent
  const nullFrame = { senderFrame: null, sender: { mainFrame: null } } as unknown as IpcMainInvokeEvent
  expect(getDraftProtectionStatus(child)).toBe('session-only')
  expect(getDraftProtectionStatus(nullFrame)).toBe('session-only')
  for (const patch of [{ trusted: false }, { mock: true }, { level: 'obfuscated' }, { level: 'unavailable' }]) {
    Object.assign(state, { trusted: true, mock: false, level: 'os' }, patch)
    expect(getDraftProtectionStatus(event)).toBe('session-only')
  }
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const isExternalAutomationCommandOnPath = vi.hoisted(() => vi.fn(async () => true))

vi.mock('./external-manager-local-command', () => ({
  isExternalAutomationCommandOnPath
}))

import {
  isLocalExternalAutomationManagerEnabled,
  listLocalManager,
  setExternalAutomationManagerPolicyReader
} from './external-manager-discovery'

const originalEnv = process.env.PELAGO_ENABLE_EXTERNAL_AUTOMATION_MANAGERS

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env.PELAGO_ENABLE_EXTERNAL_AUTOMATION_MANAGERS
  setExternalAutomationManagerPolicyReader(null)
})

afterEach(() => {
  setExternalAutomationManagerPolicyReader(null)
  if (originalEnv === undefined) {
    delete process.env.PELAGO_ENABLE_EXTERNAL_AUTOMATION_MANAGERS
  } else {
    process.env.PELAGO_ENABLE_EXTERNAL_AUTOMATION_MANAGERS = originalEnv
  }
})

describe('external-manager-discovery OpenClaw opt-in gate', () => {
  it('skips ~/.openclaw and PATH probing by default in standalone Pelago', async () => {
    expect(isLocalExternalAutomationManagerEnabled('openclaw')).toBe(false)
    expect(await listLocalManager('openclaw')).toBeNull()
    expect(isExternalAutomationCommandOnPath).not.toHaveBeenCalled()

    setExternalAutomationManagerPolicyReader(() => ({ pelagoEnabledExternalAgents: [] }))
    expect(await listLocalManager('openclaw')).toBeNull()
    expect(isExternalAutomationCommandOnPath).not.toHaveBeenCalled()
  })

  it('allows OpenClaw discovery only when openclaw is opted into pelagoEnabledExternalAgents', async () => {
    setExternalAutomationManagerPolicyReader(() => ({ pelagoEnabledExternalAgents: ['openclaw'] }))
    expect(isLocalExternalAutomationManagerEnabled('openclaw')).toBe(true)

    const manager = await listLocalManager('openclaw')
    expect(isExternalAutomationCommandOnPath).toHaveBeenCalledWith('openclaw')
    expect(manager?.provider).toBe('openclaw')
  })
})

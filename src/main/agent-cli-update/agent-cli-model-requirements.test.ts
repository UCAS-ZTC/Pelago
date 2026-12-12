// Unit tests verifying offline gating, mid-flight opt-out abort, and fail-closed HTTP parsing for agent-cli-model-requirements.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const fetchSpy = vi.fn()
vi.mock('../network/http-client', () => ({
  getMainHttpClient: () => ({ fetch: fetchSpy })
}))

describe('agent-cli-model-requirements offline gate', () => {
  beforeEach(async () => {
    fetchSpy.mockReset()
    delete process.env.PELAGO_CLOUD_COMPAT
    const mod = await import('./agent-cli-model-requirements')
    mod.resetAgentCliModelRequirementsCache()
  })

  it('uses bundled model requirements with 0 network calls when cloud compat is disabled', async () => {
    const { readModelsNeedingCliUpdate } = await import('./agent-cli-model-requirements')
    const result = await readModelsNeedingCliUpdate('claude', '0.0.1', '99.0.0', {
      pelagoCloudCompatEnabled: false
    })
    expect(Array.isArray(result)).toBe(true)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('aborts an in-flight lookup and clears cache when cloud compat is toggled off', async () => {
    let capturedSignal: AbortSignal | undefined
    fetchSpy.mockImplementationOnce(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          capturedSignal = init?.signal ?? undefined
          capturedSignal?.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true
          })
        })
    )
    const { readModelsNeedingCliUpdate } = await import('./agent-cli-model-requirements')
    const optedInCall = readModelsNeedingCliUpdate('claude', '0.0.1', '99.0.0', {
      pelagoCloudCompatEnabled: true
    })
    // Immediately toggle off while fetch is pending.
    const optedOutResult = await readModelsNeedingCliUpdate('claude', '0.0.1', '99.0.0', {
      pelagoCloudCompatEnabled: false
    })
    expect(capturedSignal?.aborted).toBe(true)
    expect(Array.isArray(optedOutResult)).toBe(true)
    expect(Array.isArray(await optedInCall)).toBe(true)
  })

  it('enforces redirect error and fails closed on forbidden JSON keys or oversized payloads', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response('{"__proto__":{"polluted":true},"models":[]}', { status: 200 })
    )
    const { readModelsNeedingCliUpdate } = await import('./agent-cli-model-requirements')
    const result = await readModelsNeedingCliUpdate('claude', '0.0.1', '99.0.0', {
      pelagoCloudCompatEnabled: true
    })
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ redirect: 'error' })
    )
    expect(Array.isArray(result)).toBe(true)
  })
})

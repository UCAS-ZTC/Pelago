// Regression tests for D124:
// Explicit single-provider cycles (Cursor, OpenCode Go, ZCode, DeepSeek, Copilot) must return
// silently when signal.aborted is already true instead of overwriting state with a disabled snapshot.
import { describe, expect, it, vi } from 'vitest'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { RateLimitService } from './rate-limit-service'
import { runCopilotOnlyUsageCycle, type CopilotUsageHost } from './service-copilot-usage-fetch'

function okReading(provider: ProviderRateLimits['provider']): ProviderRateLimits {
  return {
    provider,
    session: { usedPercent: 10, windowMinutes: 300, resetsAt: null, resetDescription: null },
    weekly: null,
    updatedAt: 1_000,
    error: null,
    status: 'ok'
  }
}

describe('aborted explicit provider cycles do not mutate state when policy-blocked (D124)', () => {
  it('leaves state untouched when runFetch*OnlyCycle receives an already-aborted signal under policy block', async () => {
    const service = new RateLimitService()
    service.setProviderUsagePolicyResolver(() => 'disabled-by-pelago-policy')

    const internal = service as unknown as {
      state: Record<string, ProviderRateLimits | null>
      updateState: (next: unknown) => void
      runFetchCursorOnlyCycle: (signal: AbortSignal, options?: { force?: boolean }) => Promise<void>
      runFetchOpenCodeGoOnlyCycle: (signal: AbortSignal, options?: { force?: boolean }) => Promise<void>
      runFetchZcodeOnlyCycle: (signal: AbortSignal, options?: { force?: boolean }) => Promise<void>
      runFetchDeepSeekOnlyCycle: (signal: AbortSignal, options?: { force?: boolean }) => Promise<void>
    }
    internal.state = {
      ...internal.state,
      cursor: okReading('cursor'),
      opencodeGo: okReading('opencode-go'),
      zcode: okReading('zcode'),
      deepseek: okReading('deepseek')
    }

    const updateStateSpy = vi.spyOn(internal, 'updateState')

    const aborted = AbortSignal.abort()
    await internal.runFetchCursorOnlyCycle(aborted, { force: true })
    await internal.runFetchOpenCodeGoOnlyCycle(aborted, { force: true })
    await internal.runFetchZcodeOnlyCycle(aborted, { force: true })
    await internal.runFetchDeepSeekOnlyCycle(aborted, { force: true })

    expect(updateStateSpy).not.toHaveBeenCalled()
    expect(internal.state.cursor?.status).toBe('ok')
    expect(internal.state.opencodeGo?.status).toBe('ok')
    expect(internal.state.zcode?.status).toBe('ok')
    expect(internal.state.deepseek?.status).toBe('ok')
  })

  it('leaves Copilot state untouched when runCopilotOnlyUsageCycle receives an already-aborted signal under policy block', async () => {
    const current = okReading('copilot')
    const setCurrent = vi.fn()
    const host: CopilotUsageHost = {
      isEnabled: () => false,
      isBlockedByPelagoPolicy: () => true,
      providerSignal: () => new AbortController().signal,
      getCurrent: () => current,
      setCurrent,
      getConfigured: () => true,
      setConfigured: vi.fn(),
      withFetchingStatus: () => current,
      applyStalePolicy: (fresh) => fresh,
      trackFailureStreak: vi.fn()
    }

    await runCopilotOnlyUsageCycle(host, AbortSignal.abort(), { force: true })
    expect(setCurrent).not.toHaveBeenCalled()
  })
})

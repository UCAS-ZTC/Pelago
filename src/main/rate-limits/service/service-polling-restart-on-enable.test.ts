// Regression tests for D024:
// When polling started with 0 active providers (so no interval timer was running), enabling
// claudeOAuthUsageEnabled or saving credentials for OpenCode Go / ZCode / MiniMax / DeepSeek
// must restart the polling timer instead of staying stopped forever.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RateLimitService } from './rate-limit-service'

describe('RateLimitService polling timer restarts when providers become active (D024)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('restarts background polling when claudeOAuthUsageEnabled turns on after starting with 0 active providers', async () => {
    vi.useFakeTimers()
    const service = new RateLimitService()
    let claudeOAuthEnabled = false
    service.setProviderUsagePolicyResolver((provider) =>
      provider === 'claude' ? 'enabled' : 'disabled'
    )
    service.setClaudeOAuthUsageEnabledResolver(() => claudeOAuthEnabled)
    service.setPollingInterval(60_000)
    service.addUsageViewer()
    service.start({ fetchImmediately: false })

    // No active providers yet, so timer did not start.
    const fetchAllSpy = vi
      .spyOn(service as unknown as { fetchAll: () => Promise<void> }, 'fetchAll')
      .mockResolvedValue()
    const fetchClaudeOnlySpy = vi
      .spyOn(service as unknown as { fetchClaudeOnly: () => Promise<void> }, 'fetchClaudeOnly')
      .mockResolvedValue()

    await vi.advanceTimersByTimeAsync(120_000)
    expect(fetchAllSpy).not.toHaveBeenCalled()

    // User turns Claude OAuth usage polling back on -> provider-account-services calls refreshClaudeForTarget.
    claudeOAuthEnabled = true
    await service.refreshClaudeForTarget()
    expect(fetchClaudeOnlySpy).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetchAllSpy).toHaveBeenCalledTimes(1)

    service.stop()
  })

  it('restarts background polling when OpenCode Go / ZCode / MiniMax / DeepSeek credential state is invalidated', async () => {
    vi.useFakeTimers()
    const providers = [
      {
        provider: 'opencode-go' as const,
        invalidate: (s: RateLimitService) => s.invalidateOpenCodeGoCredentialState()
      },
      {
        provider: 'zcode' as const,
        invalidate: (s: RateLimitService) => s.invalidateZcodeCredentialState()
      },
      {
        provider: 'minimax' as const,
        invalidate: (s: RateLimitService) => s.invalidateMiniMaxCredentialState()
      },
      {
        provider: 'deepseek' as const,
        invalidate: (s: RateLimitService) => s.invalidateDeepSeekCredentialState()
      }
    ]

    for (const entry of providers) {
      const service = new RateLimitService()
      let active = false
      service.setProviderUsagePolicyResolver((p) =>
        p === entry.provider ? (active ? 'enabled' : 'disabled') : 'disabled'
      )
      service.setPollingInterval(60_000)
      service.addUsageViewer()
      service.start({ fetchImmediately: false })

      const fetchAllSpy = vi
        .spyOn(service as unknown as { fetchAll: () => Promise<void> }, 'fetchAll')
        .mockResolvedValue()

      // Drain the 1s deferred startup refresh timer while 0 providers are active.
      await vi.advanceTimersByTimeAsync(2_000)
      fetchAllSpy.mockClear()

      active = true
      entry.invalidate(service)

      await vi.advanceTimersByTimeAsync(60_000)
      expect(fetchAllSpy, `timer should restart for ${entry.provider}`).toHaveBeenCalledTimes(1)

      service.stop()
    }
  })
})

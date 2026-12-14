import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EXTERNAL_STATUS_BAR_USAGE_PROVIDERS } from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { DEFAULT_STATUS_BAR_ITEMS } from '../../../shared/status-bar/status-bar-defaults'
import { ClaudeAgentViewService } from '../../claude/agent-view/agent-view-service'
import { hasDeepSeekApiKey } from '../../deepseek/deepseek-api-key-store'
import { hasMiniMaxApiKey } from '../../minimax/minimax-api-key-store'
import { hasMiniMaxSessionCookie } from '../../minimax/minimax-cookie-store'
import { resolveProviderUsagePolicy } from '../../providers/accounts/provider-usage-policy'
import { hasZcodePlanApiKey } from '../../zcode/zcode-plan-api-key-store'
import { fetchAntigravityRateLimits } from '../providers/antigravity/antigravity-usage-fetcher'
import { fetchActiveClaudeRateLimits } from '../providers/claude/claude-active-usage-fetch'
import { fetchCodexRateLimits } from '../providers/codex/codex-fetcher'
import { fetchCopilotRateLimits } from '../providers/copilot/copilot-fetcher'
import { readCursorAuthSession } from '../providers/cursor/cursor-auth'
import { fetchCursorRateLimits } from '../providers/cursor/cursor-fetcher'
import { fetchDeepSeekUsage } from '../providers/deepseek/deepseek-fetcher'
import { readGrokAuthSession } from '../providers/grok/grok-auth'
import { fetchGrokRateLimits } from '../providers/grok/grok-fetcher'
import { fetchKimiRateLimits } from '../providers/kimi/kimi-fetcher'
import { fetchMiniMaxRateLimits } from '../providers/minimax/minimax-fetcher'
import { fetchMuseRateLimits } from '../providers/muse/muse-usage-fetcher'
import { fetchOpenCodeGoUsage } from '../providers/opencode-go/opencode-go-usage-source-selection'
import { fetchZcodeRateLimits } from '../providers/zcode/zcode-usage-fetcher'
import { RateLimitService } from './rate-limit-service'
import { DEFAULT_POLL_MS } from './service-types'

const { okReading } = vi.hoisted(() => ({
  okReading: (provider: ProviderRateLimits['provider'], usedPercent = 25): ProviderRateLimits => ({
    provider,
    session: { usedPercent, windowMinutes: 300, resetsAt: null, resetDescription: null },
    weekly: null,
    updatedAt: Date.now(),
    error: null,
    status: 'ok'
  })
}))

vi.mock('../providers/claude/claude-active-usage-fetch', () => ({
  fetchActiveClaudeRateLimits: vi.fn()
}))
vi.mock('../providers/antigravity/antigravity-usage-fetcher', () => ({
  fetchAntigravityRateLimits: vi.fn()
}))
vi.mock('../providers/codex/codex-fetcher', () => ({ fetchCodexRateLimits: vi.fn() }))
vi.mock('../providers/opencode-go/opencode-go-usage-source-selection', () => ({
  fetchOpenCodeGoUsage: vi.fn()
}))
vi.mock('../providers/kimi/kimi-fetcher', () => ({ fetchKimiRateLimits: vi.fn() }))
vi.mock('../providers/minimax/minimax-fetcher', () => ({ fetchMiniMaxRateLimits: vi.fn() }))
vi.mock('../providers/grok/grok-fetcher', () => ({ fetchGrokRateLimits: vi.fn() }))
vi.mock('../providers/grok/grok-auth', () => ({
  readGrokAuthSession: vi.fn(() => ({ status: 'missing' as const }))
}))
vi.mock('../providers/cursor/cursor-fetcher', () => ({ fetchCursorRateLimits: vi.fn() }))
vi.mock('../providers/cursor/cursor-auth', () => ({
  readCursorAuthSession: vi.fn(async () => ({ status: 'missing' as const }))
}))
vi.mock('../providers/zcode/zcode-usage-fetcher', () => ({ fetchZcodeRateLimits: vi.fn() }))
vi.mock('../providers/muse/muse-usage-fetcher', () => ({ fetchMuseRateLimits: vi.fn() }))
vi.mock('../providers/copilot/copilot-fetcher', () => ({ fetchCopilotRateLimits: vi.fn() }))
vi.mock('../providers/deepseek/deepseek-fetcher', () => ({ fetchDeepSeekUsage: vi.fn() }))
vi.mock('../../minimax/minimax-cookie-store', () => ({
  hasMiniMaxSessionCookie: vi.fn(async () => false)
}))
vi.mock('../../minimax/minimax-api-key-store', () => ({
  hasMiniMaxApiKey: vi.fn(async () => false)
}))
vi.mock('../../zcode/zcode-plan-api-key-store', () => ({
  hasZcodePlanApiKey: vi.fn(async () => false)
}))
vi.mock('../../deepseek/deepseek-api-key-store', () => ({
  hasDeepSeekApiKey: vi.fn(async () => false)
}))

function createMockWindow() {
  return Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    isFocused: () => true,
    webContents: { send: vi.fn() }
  })
}

describe('RateLimitService Pelago Plan A enforcement', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.parse('2026-12-13T12:00:00Z'))
    vi.mocked(fetchActiveClaudeRateLimits).mockReset().mockResolvedValue(okReading('claude', 11))
    vi.mocked(fetchCodexRateLimits).mockReset().mockResolvedValue(okReading('codex', 22))
    vi.mocked(fetchAntigravityRateLimits)
      .mockReset()
      .mockResolvedValue(okReading('antigravity', 15))
    vi.mocked(fetchOpenCodeGoUsage).mockReset().mockResolvedValue(okReading('opencode-go', 33))
    vi.mocked(fetchKimiRateLimits).mockReset().mockResolvedValue(okReading('kimi', 44))
    vi.mocked(fetchMiniMaxRateLimits).mockReset().mockResolvedValue(okReading('minimax', 55))
    vi.mocked(fetchGrokRateLimits).mockReset().mockResolvedValue(okReading('grok', 66))
    vi.mocked(readGrokAuthSession).mockReset().mockReturnValue({ status: 'missing' })
    vi.mocked(fetchCursorRateLimits).mockReset().mockResolvedValue(okReading('cursor', 77))
    vi.mocked(readCursorAuthSession).mockReset().mockResolvedValue({ status: 'missing' })
    vi.mocked(fetchZcodeRateLimits).mockReset().mockResolvedValue(okReading('zcode', 88))
    vi.mocked(fetchMuseRateLimits).mockReset().mockResolvedValue(okReading('muse', 99))
    vi.mocked(fetchCopilotRateLimits)
      .mockReset()
      .mockResolvedValue({ configured: true, rateLimits: okReading('copilot', 10) })
    vi.mocked(fetchDeepSeekUsage).mockReset().mockResolvedValue(okReading('deepseek', 19))
    vi.mocked(hasMiniMaxSessionCookie).mockClear()
    vi.mocked(hasMiniMaxApiKey).mockClear()
    vi.mocked(hasZcodePlanApiKey).mockClear()
    vi.mocked(hasDeepSeekApiKey).mockClear()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('[M-1] fails closed when pelagoEnabledExternalAgents is undefined or no policy resolver is wired', async () => {
    for (const provider of EXTERNAL_STATUS_BAR_USAGE_PROVIDERS) {
      expect(
        resolveProviderUsagePolicy(
          provider,
          {
            disabledTuiAgents: [],
            claudeManagedAccounts: [{ id: 'c1' }],
            codexManagedAccounts: [{ id: 'x1' }]
          },
          { statusBarVisible: true, statusBarItems: [...DEFAULT_STATUS_BAR_ITEMS] },
          { hasPairedViewer: true }
        )
      ).toBe('disabled-by-pelago-policy')
    }

    const unwired = new RateLimitService()
    try {
      await unwired.refresh()
      expect(fetchActiveClaudeRateLimits).not.toHaveBeenCalled()
      expect(fetchCodexRateLimits).not.toHaveBeenCalled()
      expect(fetchCursorRateLimits).not.toHaveBeenCalled()
      expect(fetchCopilotRateLimits).not.toHaveBeenCalled()
      expect(fetchKimiRateLimits).not.toHaveBeenCalled()
    } finally {
      unwired.stop()
    }
  })

  it('[H-3] blocks all 12 scrapers, force/allowDisabled IPC refreshes, Antigravity boot vault reads, credential probes, and idle timers under Plan A []', async () => {
    const service = new RateLimitService()
    const claudeAuth = vi.fn(async () => ({
      envPatch: {},
      provenance: 'system',
      configDir: '/claude'
    }))
    const codexHome = vi.fn(async () => ({ kind: 'ready' as const, codexHomePath: '/codex' }))
    const kimiHome = vi.fn(async () => ({
      runtime: 'host' as const,
      wslDistro: null,
      path: '/kimi'
    }))
    const openCodeConfig = vi.fn(() => ({ sessionCookie: 's=1', workspaceIdOverride: '' }))
    const miniMaxConfig = vi.fn(async () => ({
      sessionCookie: 'm=1',
      groupId: 'g1',
      models: 'general',
      endpoint: 'overseas' as const,
      apiKey: 'k1'
    }))
    const zcodeConfig = vi.fn(async () => ({ site: 'zai' as const, apiKey: 'z1' }))
    const deepSeekConfig = vi.fn(async () => ({ apiKey: 'ds1', source: 'saved' as const }))
    const antigravityReadSnapshot = vi.fn(async () => ({ accounts: [], login: null }))

    let enabledExternalAgents: TuiAgent[] = []
    service.setProviderUsagePolicyResolver((provider, context) =>
      resolveProviderUsagePolicy(
        provider,
        {
          disabledTuiAgents: [],
          pelagoEnabledExternalAgents: enabledExternalAgents,
          claudeManagedAccounts: [{ id: 'c1' }],
          codexManagedAccounts: [{ id: 'x1' }]
        },
        { statusBarVisible: true, statusBarItems: [...DEFAULT_STATUS_BAR_ITEMS] },
        context
      )
    )
    service.setClaudeAuthPreparationResolver(claudeAuth)
    service.setCodexHomePathResolver(codexHome)
    service.setKimiHomeResolver(kimiHome)
    service.setOpenCodeGoConfigResolver(openCodeConfig, async () => 'oc1')
    service.setMiniMaxConfigResolver(miniMaxConfig)
    service.setZcodePlanConfigResolver(zcodeConfig)
    service.setDeepSeekConfigResolver(deepSeekConfig)
    service.setAntigravityAccountUsageRecorder({
      readSnapshot: antigravityReadSnapshot,
      finish: async () => ({ switched: false, account: null, accounts: [] }),
      seedCachedUsage: async () => []
    })

    const win = createMockWindow()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub implements BrowserWindow surface attach() uses.
    service.attach(win as unknown as BrowserWindow)
    service.start({ fetchImmediately: false })

    try {
      // Bug #16: zero-idle timer hygiene — no setInterval while all 12 providers are disabled.
      expect(vi.getTimerCount()).toBe(1) // only the deferred startup one-shot timer
      await vi.advanceTimersByTimeAsync(DEFAULT_POLL_MS)
      expect(vi.getTimerCount()).toBe(0)

      const releaseViewer = service.addUsageViewer()
      try {
        // Every forced / allowDisabled / explicit refresh MUST remain blocked under Plan A [].
        await service.refresh(['claude', 'codex'])
        await service.refreshCursor()
        await service.refreshCopilot()
        await service.refreshGrok()
        await service.refreshOpenCodeGo()
        await service.refreshZcode()
        await service.refreshDeepSeek()
        await service.refreshAntigravity()
        await service.refreshClaudeForTarget({ runtime: 'host', wslDistro: null }, true)
        await service.refreshCodexForTarget({ runtime: 'host', wslDistro: null }, true)
        expect(service.requestUsageReading('claude')).toBe(false)
        expect(service.requestUsageReading('codex')).toBe(false)
        expect(
          await service.readUsageForRuntimeTarget(
            { runtime: 'host', wslDistro: null },
            ['claude', 'codex'],
            () => ({ claude: null, codex: null }),
            true
          )
        ).toEqual({
          claude: { accountId: null, reading: null },
          codex: { accountId: null, reading: null }
        })
        await service.syncAntigravityAccountsSnapshot()
        await service.getState()

        expect(antigravityReadSnapshot).not.toHaveBeenCalled()
        expect(hasMiniMaxSessionCookie).not.toHaveBeenCalled()
        expect(hasMiniMaxApiKey).not.toHaveBeenCalled()
        expect(hasZcodePlanApiKey).not.toHaveBeenCalled()
        expect(hasDeepSeekApiKey).not.toHaveBeenCalled()
        expect(claudeAuth).not.toHaveBeenCalled()
        expect(codexHome).not.toHaveBeenCalled()
        expect(kimiHome).not.toHaveBeenCalled()
        expect(openCodeConfig).not.toHaveBeenCalled()
        expect(miniMaxConfig).not.toHaveBeenCalled()
        expect(zcodeConfig).not.toHaveBeenCalled()
        expect(deepSeekConfig).not.toHaveBeenCalled()
        expect(readGrokAuthSession).not.toHaveBeenCalled()
        expect(readCursorAuthSession).not.toHaveBeenCalled()
        expect(fetchActiveClaudeRateLimits).not.toHaveBeenCalled()
        expect(fetchCodexRateLimits).not.toHaveBeenCalled()
        expect(fetchAntigravityRateLimits).not.toHaveBeenCalled()
        expect(fetchOpenCodeGoUsage).not.toHaveBeenCalled()
        expect(fetchKimiRateLimits).not.toHaveBeenCalled()
        expect(fetchMiniMaxRateLimits).not.toHaveBeenCalled()
        expect(fetchGrokRateLimits).not.toHaveBeenCalled()
        expect(fetchCursorRateLimits).not.toHaveBeenCalled()
        expect(fetchCopilotRateLimits).not.toHaveBeenCalled()
        expect(fetchZcodeRateLimits).not.toHaveBeenCalled()
        expect(fetchMuseRateLimits).not.toHaveBeenCalled()
        expect(fetchDeepSeekUsage).not.toHaveBeenCalled()

        // Opting in ONLY to ['claude'] restarts the polling timer and polls ONLY Claude.
        enabledExternalAgents = ['claude']
        service.reconcileProviderUsage({ triggerRefresh: false })
        expect(vi.getTimerCount()).toBe(1)
        const claudeOnly = await service.refresh()
        expect(claudeOnly.claude?.status).toBe('ok')
        expect(claudeOnly.claude?.session?.usedPercent).toBe(11)
        expect(fetchActiveClaudeRateLimits).toHaveBeenCalledTimes(1)
        expect(readCursorAuthSession).not.toHaveBeenCalled()
        expect(fetchCursorRateLimits).not.toHaveBeenCalled()
        expect(fetchCopilotRateLimits).not.toHaveBeenCalled()

        // Turning off all external agents again stops the periodic timer cleanly.
        enabledExternalAgents = []
        service.reconcileProviderUsage({ triggerRefresh: false })
        expect(vi.getTimerCount()).toBe(0)
      } finally {
        releaseViewer()
      }
    } finally {
      service.stop()
    }
  })

  it('[H-3] skips ClaudeAgentViewService PATH probes and ~/.claude/settings.json writes when Claude is disabled under Plan A', async () => {
    const reconcileConfig = vi.fn(async () => {})
    const ensurePlugin = vi.fn(async () => '/plugin')
    const listProfiles = vi.fn(async () => [])
    const loginEnv = vi.fn(async () => ({}))
    const claudeOnPath = vi.fn(async () => true)
    const agentView = new ClaudeAgentViewService('/tmp/pelago-test', {
      reconcileConfig,
      ensurePlugin,
      listProfiles,
      loginEnv,
      claudeOnPath
    })

    await agentView.reconcile({ pelagoEnabledExternalAgents: [] })
    await agentView.reconcile({})
    expect(claudeOnPath).not.toHaveBeenCalled()
    expect(loginEnv).not.toHaveBeenCalled()
    expect(listProfiles).not.toHaveBeenCalled()
    expect(reconcileConfig).not.toHaveBeenCalled()
    expect(ensurePlugin).not.toHaveBeenCalled()
  })
})

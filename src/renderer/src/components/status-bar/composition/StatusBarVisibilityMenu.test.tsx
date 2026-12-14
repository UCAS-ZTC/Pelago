// @vitest-environment happy-dom
import { cleanup, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createEmptyRateLimitState } from '../../../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type {
  ProviderRateLimits,
  RateLimitState
} from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { DEFAULT_STATUS_BAR_ITEMS } from '../../../../../shared/status-bar/status-bar-defaults'
import { StatusBarVisibilityMenu } from './StatusBarVisibilityMenu'
import { useAvailableStatusBarToggles } from './use-available-status-bar-toggles'
import { useStatusBarController } from './use-status-bar-controller'

const mocks = vi.hoisted(() => {
  const hoisted: { state: Record<string, unknown>; rateLimits: RateLimitState | null } = {
    state: {},
    rateLimits: null
  }
  return hoisted
})

vi.mock('../../../store/index', () => ({
  useAppStore: (selector: (state: Record<string, unknown>) => unknown) => selector(mocks.state)
}))
vi.mock('../../../store/workspaces/floating/floating-workspace-unread-selector', () => ({
  selectFloatingWorkspaceHasUnread: () => false
}))
vi.mock('@/lib/keyboard/with-shortcut-hint', () => ({
  useFloatingWorkspaceShortcutLabel: () => null
}))
vi.mock('@/lib/keyboard/useShortcutLabel', () => ({
  useShortcutKeyComboDetails: () => []
}))
vi.mock('../usage/use-owner-usage-rate-limits', () => ({
  getUsageOwnerHostScope: () => null,
  useOwnerUsageRateLimits: () => ({
    owner: null,
    rateLimits: mocks.rateLimits,
    accounts: null,
    remoteOwner: null,
    refreshRemote: null
  })
}))

function Menu(): React.JSX.Element | null {
  const controller = useStatusBarController(false)
  return controller ? (
    <StatusBarVisibilityMenu controller={{ ...controller, menuOpen: true }} />
  ) : null
}

function renderMenu(zcodePlanApiKeyConfigured: boolean): void {
  mocks.rateLimits = createEmptyRateLimitState({ zcodePlanApiKeyConfigured })
  render(<Menu />)
}

beforeEach(() => {
  mocks.state = {
    statusBarVisible: true,
    statusBarItems: ['zcode'],
    // Detection ran and found no ZCode CLI on PATH.
    detectedAgentIds: ['claude'],
    ensureDetectedAgents: vi.fn().mockResolvedValue(undefined),
    settings: { experimentalAppRail: true, pelagoEnabledExternalAgents: ['zcode', 'claude'] }
  }
})
afterEach(cleanup)

it('keeps the ZCode Usage toggle for a GLM plan key saved without the ZCode CLI', () => {
  renderMenu(true)
  expect(screen.getByRole('menuitemcheckbox', { name: 'ZCode Usage' })).toBeTruthy()
})

it('hides the ZCode Usage toggle without the CLI or a saved plan key', () => {
  renderMenu(false)
  expect(screen.queryByRole('menuitemcheckbox', { name: 'ZCode Usage' })).toBeNull()
  expect(screen.getByRole('menuitemcheckbox', { name: 'Claude Usage' })).toBeTruthy()
})

it('keeps the Settings ZCode Usage toggle for a GLM plan key saved without the ZCode CLI', () => {
  const toggles = [{ id: 'zcode' as const }, { id: 'kimi' as const }]
  mocks.state.rateLimits = createEmptyRateLimitState({ zcodePlanApiKeyConfigured: true })
  expect(renderHook(() => useAvailableStatusBarToggles(toggles)).result.current).toEqual([
    { id: 'zcode' }
  ])
  mocks.state.rateLimits = createEmptyRateLimitState({ zcodePlanApiKeyConfigured: false })
  expect(renderHook(() => useAvailableStatusBarToggles(toggles)).result.current).toEqual([])
})

it('[M-1] fails closed when pelagoEnabledExternalAgents is undefined', () => {
  mocks.state = {
    statusBarVisible: true,
    statusBarItems: [...DEFAULT_STATUS_BAR_ITEMS],
    detectedAgentIds: ['claude', 'zcode', 'cursor'],
    ensureDetectedAgents: vi.fn().mockResolvedValue(undefined),
    settings: { experimentalAppRail: true },
    rateLimits: createEmptyRateLimitState({ zcodePlanApiKeyConfigured: true })
  }
  mocks.rateLimits = createEmptyRateLimitState({
    claude: okLimit('claude'),
    cursor: okLimit('cursor'),
    zcode: okLimit('zcode'),
    zcodePlanApiKeyConfigured: true
  })

  const { result } = renderHook(() => useStatusBarController(false))
  expect(result.current?.rosterProviders).toEqual([])
  expect(result.current?.hasEnabledExternalUsageProviders).toBe(false)
  const toggles = DEFAULT_STATUS_BAR_ITEMS.map((id) => ({ id }))
  expect(
    renderHook(() => useAvailableStatusBarToggles(toggles)).result.current.map((t) => t.id)
  ).toEqual(['ssh', 'resource-usage', 'ports', 'git-blame'])
})

function okLimit(provider: ProviderRateLimits['provider']): ProviderRateLimits {
  return {
    provider,
    session: { usedPercent: 42, windowMinutes: 300, resetsAt: null, resetDescription: null },
    weekly: null,
    updatedAt: Date.now(),
    error: null,
    status: 'ok'
  }
}

it('hides all 12 external quota providers (including Cursor and Copilot) when pelagoEnabledExternalAgents is empty', () => {
  mocks.state = {
    statusBarVisible: true,
    statusBarItems: [...DEFAULT_STATUS_BAR_ITEMS],
    detectedAgentIds: [
      'claude',
      'codex',
      'antigravity',
      'kimi',
      'grok',
      'zcode',
      'muse',
      'cursor',
      'copilot'
    ],
    ensureDetectedAgents: vi.fn().mockResolvedValue(undefined),
    settings: { experimentalAppRail: true, pelagoEnabledExternalAgents: [] }
  }
  mocks.rateLimits = createEmptyRateLimitState({
    claude: okLimit('claude'),
    codex: okLimit('codex'),
    antigravity: okLimit('antigravity'),
    opencodeGo: okLimit('opencode-go'),
    kimi: okLimit('kimi'),
    minimax: okLimit('minimax'),
    grok: okLimit('grok'),
    cursor: okLimit('cursor'),
    copilot: okLimit('copilot'),
    zcode: okLimit('zcode'),
    muse: okLimit('muse'),
    deepseek: okLimit('deepseek'),
    cursorAuthConfigured: true,
    copilotAuthConfigured: true,
    zcodePlanApiKeyConfigured: true,
    minimaxApiKeyConfigured: true,
    deepseekApiKeyConfigured: true
  })

  const { result } = renderHook(() => useStatusBarController(false))
  expect(result.current?.rosterProviders).toEqual([])
  expect(result.current?.hasVisibleUsageMeters).toBe(false)
  expect(result.current?.showEmptyUsageCta).toBe(false)
  expect(result.current?.hasEnabledExternalUsageProviders).toBe(false)
  expect(mocks.state.ensureDetectedAgents).not.toHaveBeenCalled()

  render(<Menu />)
  expect(screen.queryByRole('menuitemcheckbox', { name: 'Cursor Usage' })).toBeNull()
  expect(screen.queryByRole('menuitemcheckbox', { name: 'Copilot Usage' })).toBeNull()
  expect(screen.queryByRole('menuitemcheckbox', { name: 'Claude Usage' })).toBeNull()
  expect(screen.queryByRole('menuitemcheckbox', { name: 'MiniMax Usage' })).toBeNull()
  expect(screen.queryByRole('menuitemcheckbox', { name: 'DeepSeek Balance' })).toBeNull()
  expect(screen.getByRole('menuitemcheckbox', { name: 'Remote Hosts' })).toBeTruthy()
})

it('shows only Claude quota meters and toggles when pelagoEnabledExternalAgents is ["claude"]', () => {
  mocks.state = {
    statusBarVisible: true,
    statusBarItems: [...DEFAULT_STATUS_BAR_ITEMS],
    detectedAgentIds: ['claude', 'codex', 'cursor', 'copilot'],
    ensureDetectedAgents: vi.fn().mockResolvedValue(undefined),
    settings: { experimentalAppRail: true, pelagoEnabledExternalAgents: ['claude'] },
    rateLimits: createEmptyRateLimitState({ zcodePlanApiKeyConfigured: true })
  }
  mocks.rateLimits = createEmptyRateLimitState({
    claude: okLimit('claude'),
    codex: okLimit('codex'),
    cursor: okLimit('cursor'),
    copilot: okLimit('copilot'),
    cursorAuthConfigured: true,
    copilotAuthConfigured: true
  })

  const { result } = renderHook(() => useStatusBarController(false))
  expect(result.current?.rosterProviders.map((p) => p.provider)).toEqual(['claude'])
  expect(result.current?.hasEnabledExternalUsageProviders).toBe(true)

  const toggles = DEFAULT_STATUS_BAR_ITEMS.map((id) => ({ id }))
  expect(
    renderHook(() => useAvailableStatusBarToggles(toggles)).result.current.map((t) => t.id)
  ).toEqual(['claude', 'ssh', 'resource-usage', 'ports', 'git-blame'])
})

// @vitest-environment happy-dom
// Targeted unit tests for Domain A fixes: A-04, A-05, A-06, A-07, A-08, A-09b, A-11, A-12.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricProvider } from '../../../../../../shared/model-fabric/model-fabric-schemas'
import type { Bot } from '../../../../../../shared/bot-types'
import { chatPaneKey } from '../../../../../../shared/agent-session/view/structured-agent-session-projection'
import { normalizeBotOrg } from '../../../../../../shared/ztc-bots/pelago-org-tree'

const mocks = vi.hoisted(() => ({
  fetchPelagoModelCatalog: vi.fn(),
  fetchPelagoModelFinopsSummary: vi.fn(),
  resetPelagoModelOverrides: vi.fn(),
  savePelagoModelPolicy: vi.fn(),
  upsertModelFabricProvider: vi.fn(),
  replaceModelFabricModels: vi.fn(),
  openSettingsTarget: vi.fn(),
  openSettingsPage: vi.fn(),
  updateSettings: vi.fn(),
  agentStatuses: new Map<string, { state: string; turnEndedAt?: number | null }>()
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))
vi.mock('@/store/index', () => {
  const getState = () => ({
    settings: { pelagoDefaultModelFabric: null, pelagoEnabledExternalAgents: [] },
    agentStatusByPaneKey: mocks.agentStatuses,
    unifiedTabsByWorktree: {},
    activeView: 'settings',
    openSettingsTarget: mocks.openSettingsTarget,
    openSettingsPage: mocks.openSettingsPage,
    closeSettingsPage: vi.fn(),
    openZtcDashboardPage: vi.fn(),
    updateSettings: mocks.updateSettings
  })
  const useAppStore = Object.assign(
    (selector: (s: ReturnType<typeof getState>) => unknown) => selector(getState()),
    { getState }
  )
  return { useAppStore }
})
vi.mock('./pelago-model-registry-client', () => ({
  autoRecommendPelagoModels: vi.fn(),
  deletePelagoModelOverride: vi.fn(),
  fetchPelagoModelCatalog: (...args: unknown[]) => mocks.fetchPelagoModelCatalog(...args),
  fetchPelagoModelFinopsSummary: (...args: unknown[]) =>
    mocks.fetchPelagoModelFinopsSummary(...args),
  importPelagoModelOverrides: vi.fn(),
  parsePelagoModelImportJson: vi.fn(),
  resetPelagoModelOverrides: (...args: unknown[]) => mocks.resetPelagoModelOverrides(...args),
  savePelagoModelPolicy: (...args: unknown[]) => mocks.savePelagoModelPolicy(...args),
  setPelagoModelOverride: vi.fn()
}))
vi.mock('./pelago-model-fabric-client', () => ({
  addModelFabricKey: vi.fn(),
  detectLocalMagpieProvider: vi.fn(),
  probeModelFabricEndpoint: vi.fn(async () => ({ ok: true })),
  removeModelFabricKey: vi.fn(),
  replaceModelFabricModels: (...args: unknown[]) => mocks.replaceModelFabricModels(...args),
  syncModelFabricModels: vi.fn(),
  upsertModelFabricProvider: (...args: unknown[]) => mocks.upsertModelFabricProvider(...args)
}))
vi.mock('./PelagoModelFabricSection', () => ({
  PelagoModelFabricSection: () => <div data-testid="fabric-section" />
}))
vi.mock('@/components/pelago-org/PelagoModelRoutingRoiStrip', () => ({
  PelagoModelRoutingRoiStrip: () => null
}))
vi.mock('./PelagoModelCatalogTable', () => ({
  PelagoModelCatalogTable: () => <div data-testid="catalog-table" />
}))
vi.mock('./PelagoModelCustomRuleDialog', () => ({
  PelagoModelCustomRuleDialog: () => null
}))
vi.mock('./PelagoCompanyBudgetCard', () => ({
  PelagoCompanyBudgetCard: () => null
}))
vi.mock('@/components/bots/BotAvatar', () => ({
  BotAvatar: () => <span data-testid="avatar" />
}))
vi.mock('@/components/pelago-org/pelago-org-display', () => ({
  useRawPelagoOrgTerminology: () => undefined
}))
vi.mock('@/components/pelago-org/use-pelago-founder-label', () => ({
  usePelagoFounderLabel: () => ({ label: 'Founder' })
}))

import { resolveModelFabricDefaultCopy } from '@/components/bots/pelago-bot-model-fabric-helpers'
import { ModelsSettingsPane } from '@/components/settings/models/ModelsSettingsPane'
import { PelagoEmployeeOverviewTab } from '@/pelago-shell/PelagoEmployeeOverviewTab'
import { isPrivateLanBaseUrl } from './pelago-model-fabric-add-submit'
import { buildUniqueRouteGroupId } from './pelago-model-fabric-labels'
import { PelagoModelFabricAddDialog } from './PelagoModelFabricAddDialog'
import { PelagoModelFabricModelList } from './PelagoModelFabricModelList'
import { PelagoModelPolicyDefaultsBar } from './PelagoModelRegistryDialogs'
import { PelagoModelRegistryHubTab } from './PelagoModelRegistryHubTab'

const identityT = ((_k: string, fallback?: string) => fallback ?? _k) as never

function sampleProvider(overrides: Partial<ModelFabricProvider> = {}): ModelFabricProvider {
  return {
    id: 'prov-1',
    label: 'Local Provider',
    presetId: 'custom',
    protocol: 'openai-chat',
    baseUrl: 'http://127.0.0.1:4100/v1',
    authHeaderMode: 'none',
    enabled: true,
    keys: [],
    models: [{ id: 'gpt-4o', enabled: true }],
    failover: { cooldownMs: 60_000, maxAttempts: 2 },
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.agentStatuses = new Map()
  mocks.resetPelagoModelOverrides.mockResolvedValue({ ok: true, overrides: [] })
  mocks.savePelagoModelPolicy.mockResolvedValue({ ok: true, policy: {} })
  mocks.fetchPelagoModelFinopsSummary.mockResolvedValue({
    windowDays: 7,
    generatedAt: 1,
    totalCalls: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    measuredCostUsd: 0,
    estimatedCostUsd: 0,
    totalQuotaUnits: 0,
    frontierBaselineUsd: 0,
    estimatedSavingsUsd: 0,
    estimatedSavingsPercent: 0,
    frontierBaselineQuotaUnits: 0,
    savedQuotaUnits: 0,
    failoverCalls: 0,
    byTier: [],
    byAgent: [],
    byBot: [],
    budgetAlerts: []
  })
})

afterEach(() => {
  cleanup()
})

describe('Domain A renderer fixes (A-04..A-12)', () => {
  it('[P1 A-04] refreshes Employee Desk 7-Day Spend live when chat turn transitions from working to done', async () => {
    const bot = {
      id: 'bot-live',
      name: 'Analyst',
      hostId: 'local',
      agent: 'pelago-direct',
      folderWorkspaceId: 'ws-1',
      chatSessionId: 'sess-live'
    } as unknown as Bot
    mocks.agentStatuses.set(chatPaneKey('sess-live'), { state: 'working', turnEndedAt: null })

    const props = {
      bot,
      org: normalizeBotOrg(bot),
      meta: { roleBadge: null, subtitle: '' },
      departmentName: null,
      managerBot: null,
      directReports: [],
      target: { kind: 'local' as const },
      offline: false,
      onJump: vi.fn()
    }
    const { rerender } = render(<PelagoEmployeeOverviewTab {...props} />)
    await waitFor(() => expect(mocks.fetchPelagoModelFinopsSummary).toHaveBeenCalledTimes(1))

    mocks.fetchPelagoModelFinopsSummary.mockResolvedValueOnce({
      windowDays: 7,
      generatedAt: 2,
      totalCalls: 1,
      totalInputTokens: 1000,
      totalOutputTokens: 500,
      measuredCostUsd: 0.42,
      estimatedCostUsd: 0,
      totalQuotaUnits: 1,
      frontierBaselineUsd: 1,
      estimatedSavingsUsd: 0.58,
      estimatedSavingsPercent: 58,
      frontierBaselineQuotaUnits: 2,
      savedQuotaUnits: 1,
      failoverCalls: 0,
      byTier: [{ tier: 'balanced', calls: 1, measuredCostUsd: 0.42, estimatedCostUsd: 0, quotaUnits: 1 }],
      byAgent: [],
      byBot: [],
      budgetAlerts: []
    })

    act(() => {
      mocks.agentStatuses.set(chatPaneKey('sess-live'), { state: 'done', turnEndedAt: 999 })
    })
    rerender(<PelagoEmployeeOverviewTab {...props} />)

    await waitFor(() => expect(screen.getByText('$0.42')).toBeTruthy())
    expect(mocks.fetchPelagoModelFinopsSummary.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('[P1 A-05] enables Reset defaults after auto-recommend mutates chains and clears tier/specialty chains on confirm', async () => {
    mocks.fetchPelagoModelCatalog.mockResolvedValue({
      entries: [],
      overrides: [],
      companyPolicy: {
        routingMode: 'autonomous',
        tierChains: { balanced: [{ agent: 'pelago-direct', providerId: 'p1', model: 'gpt-4o' }] },
        specialtyChains: { coding: [{ agent: 'pelago-direct', providerId: 'p1', model: 'gpt-4o' }] }
      },
      newDiscoveryCount: 0
    })

    render(<PelagoModelRegistryHubTab target={{ kind: 'local' }} />)
    const resetBtn = await screen.findByRole('button', { name: /Reset defaults/i })
    expect((resetBtn as HTMLButtonElement).disabled).toBe(false)

    fireEvent.click(resetBtn)
    const confirmBtns = await screen.findAllByRole('button', { name: /Reset defaults/i })
    fireEvent.click(confirmBtns.at(-1)!)

    await waitFor(() => expect(mocks.resetPelagoModelOverrides).toHaveBeenCalledTimes(1))
    expect(mocks.savePelagoModelPolicy).toHaveBeenCalledWith(
      { scope: 'company', policy: { routingMode: 'autonomous' } },
      { kind: 'local' }
    )
  })

  it('[P1 A-06] exposes Allow private LAN addresses toggle in Add Provider dialog and forwards allowPrivateNetwork', async () => {
    expect(isPrivateLanBaseUrl('http://192.168.1.25:8080/v1')).toBe(true)
    expect(isPrivateLanBaseUrl('http://10.0.0.5:11434/v1')).toBe(true)
    expect(isPrivateLanBaseUrl('http://100.80.1.2:8080/v1')).toBe(true)
    expect(isPrivateLanBaseUrl('http://127.0.0.1:4100/v1')).toBe(false)
    expect(isPrivateLanBaseUrl('https://api.openai.com/v1')).toBe(false)

    mocks.upsertModelFabricProvider.mockResolvedValue({
      provider: sampleProvider({ id: 'lan-gw', allowPrivateNetwork: true })
    })

    render(
      <PelagoModelFabricAddDialog
        open
        initialPresetId="custom"
        existingIds={new Set()}
        target={{ kind: 'local' }}
        onOpenChange={vi.fn()}
        onPartialSave={vi.fn()}
        onCreated={vi.fn()}
      />
    )

    fireEvent.change(screen.getByLabelText('Address (Base URL)'), {
      target: { value: 'http://192.168.1.50:8080/v1' }
    })
    const toggle = screen.getByRole('switch', { name: /Allow addresses on the local network/i })
    fireEvent.click(toggle)
    fireEvent.click(screen.getByRole('combobox', { name: 'How the key is sent' }))
    fireEvent.click(await screen.findByRole('option', { name: 'No key needed' }))
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))

    await waitFor(() =>
      expect(mocks.upsertModelFabricProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          baseUrl: 'http://192.168.1.50:8080/v1',
          allowPrivateNetwork: true
        }),
        { kind: 'local' }
      )
    )
  })

  it('[P1 A-07] persists added and removed models immediately and keeps default-model pin stars visible', async () => {
    const initial = sampleProvider()
    const withAdded = sampleProvider({
      models: [{ id: 'gpt-4.1', discovered: false, isRouteGroup: false }, ...initial.models]
    })
    mocks.replaceModelFabricModels.mockResolvedValueOnce({ provider: withAdded })
    const onUpdated = vi.fn()

    const { rerender } = render(
      <PelagoModelFabricModelList
        provider={initial}
        target={{ kind: 'local' }}
        onUpdated={onUpdated}
      />
    )

    expect(screen.getAllByRole('button', { name: /global default/i }).length).toBe(1)

    fireEvent.change(screen.getByLabelText('New model ID'), { target: { value: 'gpt-4.1' } })
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }))

    await waitFor(() =>
      expect(mocks.replaceModelFabricModels).toHaveBeenCalledWith(
        'prov-1',
        [
          { id: 'gpt-4.1', discovered: false, isRouteGroup: false },
          { id: 'gpt-4o', enabled: true }
        ],
        { kind: 'local' }
      )
    )
    expect(onUpdated).toHaveBeenCalledWith(withAdded)

    rerender(
      <PelagoModelFabricModelList
        provider={withAdded}
        target={{ kind: 'local' }}
        onUpdated={onUpdated}
      />
    )
    expect(screen.getAllByRole('button', { name: /global default/i }).length).toBe(2)

    mocks.replaceModelFabricModels.mockResolvedValueOnce({ provider: initial })
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove model' })[0]!)
    await waitFor(() =>
      expect(mocks.replaceModelFabricModels).toHaveBeenLastCalledWith(
        'prov-1',
        [{ id: 'gpt-4o', enabled: true }],
        { kind: 'local' }
      )
    )
  })

  it('[P1 A-08] provides a direct Stats & Usage navigation shortcut in ModelsSettingsPane', () => {
    render(
      <ModelsSettingsPane
        settings={{ pelagoEnabledExternalAgents: [] } as never}
        hostScope={{ target: { kind: 'local' }, available: true } as never}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Stats & Usage/i }))
    expect(mocks.openSettingsTarget).toHaveBeenCalledWith({
      pane: 'stats',
      repoId: null,
      hostScope: { kind: 'local' }
    })
    expect(mocks.openSettingsPage).toHaveBeenCalled()
  })

  it('[P1 A-09b] uses Pelago Direct / Model Fabric copy instead of Native CLI when engine is pelago-direct', () => {
    const directCopy = resolveModelFabricDefaultCopy('pelago-direct', identityT)
    expect(directCopy.badge).toBe('Pelago Direct')
    expect(directCopy.option).not.toMatch(/native CLI/i)
    expect(directCopy.option).toMatch(/default model/i)

    const cliCopy = resolveModelFabricDefaultCopy('codex', identityT)
    expect(cliCopy.badge).toBe('Native CLI')
    expect(cliCopy.option).toMatch(/native CLI/i)
  })

  it('[P2 A-11 & A-12] uses group slug for pure-Chinese route groups and widens the trigger of the models for sub-agents', () => {
    expect(buildUniqueRouteGroupId('便宜路由组', new Set())).toBe('group')
    expect(buildUniqueRouteGroupId('主备路由组', new Set(['group']))).toBe('group-2')
    expect(buildUniqueRouteGroupId('Fast Pool', new Set())).toBe('fast-pool')

    render(
      <PelagoModelPolicyDefaultsBar
        policy={{ routingMode: 'autonomous' }}
        readOnly={false}
        onUpdate={vi.fn()}
      />
    )
    const trigger = screen.getByLabelText(/Models for sub-agents/i)
    expect(trigger.className).toContain('min-w-36')
    expect(trigger.className).not.toContain('w-32')
  })
})

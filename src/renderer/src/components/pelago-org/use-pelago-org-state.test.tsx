// @vitest-environment happy-dom
// R1-17 + R1-45 + R1-41 renderer tests:
// - Per-host Single-Flight deduplication for usePelagoOrgState (5 simultaneous mounts -> 1 RPC)
// - BoundedMap(16) snapshot cache cap & disconnect eviction
// - Reactive botsChanged push for PelagoModelFinopsCard, PelagoModelFabricSection (including local_desktop_only notice),
//   and PelagoEmployeeOverviewTab (tierShareLabel + zero 15s polling / zero 600ms magic timer)
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import type { PelagoOrgStateSnapshot } from './pelago-org-client'

const mocks = vi.hoisted(() => ({
  fetchPelagoOrgState: vi.fn(),
  fetchPelagoModelFinopsSummary: vi.fn(),
  fetchPelagoModelPolicy: vi.fn(),
  clearPelagoModelFinopsLedger: vi.fn(),
  listModelFabricProviders: vi.fn(),
  agentStatuses: new Map<string, { state: string; turnEndedAt?: number | null }>()
}))

vi.mock('./pelago-org-client', () => ({
  fetchPelagoOrgState: (...args: unknown[]) => mocks.fetchPelagoOrgState(...args)
}))
vi.mock('@/components/settings/bots/ztc-shared/pelago-model-registry-client', () => ({
  fetchPelagoModelFinopsSummary: (...args: unknown[]) => mocks.fetchPelagoModelFinopsSummary(...args),
  fetchPelagoModelPolicy: (...args: unknown[]) => mocks.fetchPelagoModelPolicy(...args),
  clearPelagoModelFinopsLedger: (...args: unknown[]) => mocks.clearPelagoModelFinopsLedger(...args)
}))
vi.mock('@/components/settings/bots/ztc-shared/pelago-model-fabric-client', () => ({
  listModelFabricProviders: (...args: unknown[]) => mocks.listModelFabricProviders(...args)
}))
vi.mock('./PelagoModelFinopsCharts', () => ({
  PelagoModelFinopsBody: () => <div data-testid="finops-body" />
}))
vi.mock('./PelagoFinopsRoiCard', () => ({
  PelagoFinopsRoiCard: () => <div data-testid="finops-roi" />
}))
vi.mock('@/components/settings/bots/ztc-shared/PelagoModelFabricAddDialog', () => ({
  PelagoModelFabricAddDialog: () => null
}))
vi.mock('@/components/settings/bots/ztc-shared/PelagoModelFabricDefaultStrip', () => ({
  PelagoModelFabricDefaultStrip: () => null
}))
vi.mock('@/components/settings/bots/ztc-shared/PelagoModelFabricProviderRow', () => ({
  PelagoModelFabricProviderRow: () => null,
  PelagoModelFabricStatusStrip: () => null
}))
vi.mock('@/components/settings/bots/ztc-shared/PelagoModelFabricProviderSheet', () => ({
  PelagoModelFabricProviderSheet: () => null
}))
vi.mock('@/components/settings/bots/ztc-shared/PelagoModelFabricRouteGroupsBlock', () => ({
  PelagoModelFabricRouteGroupsBlock: () => null
}))
vi.mock('@/components/settings/bots/ztc-shared/use-model-fabric-row-actions', () => ({
  useModelFabricRowActions: () => ({
    syncingIds: new Set(),
    probingIds: new Set(),
    togglingIds: new Set(),
    probeResults: {},
    clearProbeStatus: vi.fn(),
    handleToggleEnabled: vi.fn(),
    handleQuickProbe: vi.fn(),
    handleQuickSync: vi.fn()
  })
}))
vi.mock('@/components/bots/BotAvatar', () => ({
  BotAvatar: () => <span data-testid="avatar" />
}))
vi.mock('./pelago-org-display', () => ({
  useRawPelagoOrgTerminology: () => undefined,
  publishPelagoOrgTerminology: vi.fn()
}))
vi.mock('./use-pelago-founder-label', () => ({
  usePelagoFounderLabel: () => ({ label: 'Founder' })
}))
vi.mock('@/store/index', () => {
  const getState = () => ({
    agentStatusByPaneKey: mocks.agentStatuses,
    unifiedTabsByWorktree: {},
    settings: { pelagoDefaultModelFabric: null, pelagoEnabledExternalAgents: [] }
  })
  const useAppStore = Object.assign(
    (selector: (s: ReturnType<typeof getState>) => unknown) => selector(getState()),
    { getState }
  )
  return { useAppStore }
})

import { PelagoModelFabricSection } from '@/components/settings/bots/ztc-shared/PelagoModelFabricSection'
import { PelagoEmployeeOverviewTab } from '@/pelago-shell/PelagoEmployeeOverviewTab'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { PelagoModelFinopsCard } from './PelagoModelFinopsCard'
import {
  evictPelagoOrgHostState,
  getPelagoOrgSnapshotCacheSize,
  resetPelagoOrgStateForTests,
  usePelagoOrgState
} from './use-pelago-org-state'

function makeOrgState(tag: string): PelagoOrgStateSnapshot {
  return {
    departments: [],
    groupMeta: [],
    audits: [],
    pendingProposals: [],
    activeDelegations: [],
    orgTerminology: { companyName: tag }
  } as unknown as PelagoOrgStateSnapshot
}

function makeSummary(calls = 2): PelagoModelFinopsSummary {
  return {
    windowDays: 7,
    generatedAt: 1000,
    totalCalls: calls,
    totalInputTokens: 1000,
    totalOutputTokens: 500,
    totalCacheReadTokens: 0,
    measuredCostUsd: 0.2,
    estimatedCostUsd: 0,
    frontierBaselineUsd: 0.5,
    estimatedSavingsUsd: 0.3,
    estimatedSavingsPercent: 60,
    totalQuotaUnits: 2,
    frontierBaselineQuotaUnits: 6,
    savedQuotaUnits: 4,
    failoverCalls: 0,
    byTier: [
      {
        tier: 'economy',
        calls: 1,
        inputTokens: 500,
        outputTokens: 250,
        cacheReadTokens: 0,
        measuredCostUsd: 0.05,
        estimatedCostUsd: 0,
        quotaUnits: 0.3
      },
      {
        tier: 'balanced',
        calls: 1,
        inputTokens: 500,
        outputTokens: 250,
        cacheReadTokens: 0,
        measuredCostUsd: 0.15,
        estimatedCostUsd: 0,
        quotaUnits: 1
      }
    ],
    byAgent: [],
    byBot: [],
    budgetAlerts: []
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  resetPelagoOrgStateForTests()
  mocks.agentStatuses = new Map()
  mocks.fetchPelagoOrgState.mockResolvedValue(makeOrgState('Acme'))
  mocks.fetchPelagoModelFinopsSummary.mockResolvedValue(makeSummary())
  mocks.fetchPelagoModelPolicy.mockResolvedValue({ policy: null })
  mocks.listModelFabricProviders.mockResolvedValue({
    providers: [],
    routeGroups: [],
    status: { listening: false, port: 0, inUseByProvider: {} }
  })
})

afterEach(() => {
  cleanup()
  resetPelagoOrgStateForTests()
})

describe('R1-17 + R1-45 reactive push, Single-Flight deduplication & bounded org cache', () => {
  it('deduplicates 5 simultaneously mounted usePelagoOrgState consumers into 1 mount RPC and 1 botsChanged refresh RPC', async () => {
    function Consumer({ id }: { id: number }) {
      const { state } = usePelagoOrgState({ target: { kind: 'local' } })
      return <div data-testid={`c-${id}`}>{state?.orgTerminology?.companyName ?? 'loading'}</div>
    }

    render(
      <div>
        {[1, 2, 3, 4, 5].map((id) => (
          <Consumer key={id} id={id} />
        ))}
      </div>
    )

    await waitFor(() => {
      expect(screen.getByTestId('c-1').textContent).toBe('Acme')
      expect(screen.getByTestId('c-5').textContent).toBe('Acme')
    })
    expect(mocks.fetchPelagoOrgState).toHaveBeenCalledTimes(1)

    mocks.fetchPelagoOrgState.mockResolvedValueOnce(makeOrgState('Acme-Updated'))
    act(() => {
      emitBotsChangedWindowEvent('local', { kinds: ['settings'] })
    })

    await waitFor(() => {
      expect(screen.getByTestId('c-1').textContent).toBe('Acme-Updated')
      expect(screen.getByTestId('c-5').textContent).toBe('Acme-Updated')
    })
    // Strictly 1 additional RPC across all 5 subscribers!
    expect(mocks.fetchPelagoOrgState).toHaveBeenCalledTimes(2)
  })

  it('bounds snapshot cache to <= 16 entries across 20 distinct hosts and supports explicit disconnect eviction', async () => {
    function HostReader({ envId }: { envId: string }) {
      const { state } = usePelagoOrgState({
        target: { kind: 'environment', environmentId: envId }
      })
      return <div data-testid={`h-${envId}`}>{state ? 'ready' : 'pending'}</div>
    }

    for (let i = 0; i < 20; i += 1) {
      const envId = `env-${i}`
      const { unmount } = render(<HostReader envId={envId} />)
      await waitFor(() => {
        expect(screen.getByTestId(`h-${envId}`).textContent).toBe('ready')
      })
      unmount()
    }

    expect(getPelagoOrgSnapshotCacheSize()).toBeLessThanOrEqual(16)
    const sizeBeforeEvict = getPelagoOrgSnapshotCacheSize()
    evictPelagoOrgHostState(getRuntimeTargetHostId({ kind: 'environment', environmentId: 'env-19' }))
    expect(getPelagoOrgSnapshotCacheSize()).toBeLessThan(sizeBeforeEvict)
  })

  it('refreshes PelagoModelFinopsCard on botsChanged(finops) and ignores unrelated chats notices', async () => {
    render(
      <PelagoModelFinopsCard
        target={{ kind: 'local' }}
        botNameById={new Map()}
        companyPolicy={null}
        departments={[]}
      />
    )
    await waitFor(() => expect(mocks.fetchPelagoModelFinopsSummary).toHaveBeenCalledTimes(1))

    // Unrelated chat notice must NOT trigger FinOps refetch.
    act(() => {
      emitBotsChangedWindowEvent('local', { kinds: ['chats'] })
    })
    expect(mocks.fetchPelagoModelFinopsSummary).toHaveBeenCalledTimes(1)

    // FinOps notice MUST trigger reactive refresh.
    act(() => {
      emitBotsChangedWindowEvent('local', { kinds: ['finops'] })
    })
    await waitFor(() => expect(mocks.fetchPelagoModelFinopsSummary).toHaveBeenCalledTimes(2))
  })

  it('refreshes PelagoModelFabricSection on botsChanged(settings) and renders calm local_desktop_only notice', async () => {
    const { unmount } = render(<PelagoModelFabricSection />)
    await waitFor(() => expect(mocks.listModelFabricProviders).toHaveBeenCalledTimes(1))

    act(() => {
      emitBotsChangedWindowEvent('local', { kinds: ['settings'] })
    })
    await waitFor(() => expect(mocks.listModelFabricProviders).toHaveBeenCalledTimes(2))
    unmount()

    // Simulate desktop host refusing paired remote device with stable token `local_desktop_only`.
    mocks.listModelFabricProviders.mockRejectedValueOnce(
      new Error('local_desktop_only: desktop host settings are local only')
    )
    render(<PelagoModelFabricSection target={{ kind: 'environment', environmentId: 'remote-1' }} />)
    await waitFor(() => {
      expect(
        screen.getByText(/can only be managed directly on that desktop machine/i)
      ).toBeTruthy()
    })
  })

  it('renders PelagoEmployeeOverviewTab with tierShareLabel (no double %%), refreshes on botsChanged(finops), and schedules zero 15s polling intervals', async () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')
    const bot = {
      id: 'bot-emp',
      name: 'Analyst',
      hostId: 'local',
      agent: 'pelago-direct',
      folderWorkspaceId: 'ws-1',
      chatSessionId: 'sess-emp'
    } as unknown as Bot

    render(
      <PelagoEmployeeOverviewTab
        bot={bot}
        org={normalizeBotOrg(bot)}
        meta={{ roleBadge: null, subtitle: '' }}
        departmentName={null}
        managerBot={null}
        directReports={[]}
        target={{ kind: 'local' }}
        offline={false}
        onJump={vi.fn()}
      />
    )

    await waitFor(() => expect(mocks.fetchPelagoModelFinopsSummary).toHaveBeenCalledTimes(1))
    // Verify tierShareLabel formatting has single '%' (no '%%').
    await waitFor(() => {
      expect(screen.getByText('Economy share 50%')).toBeTruthy()
      expect(screen.getByText('Balanced share 50%')).toBeTruthy()
    })
    expect(screen.queryByText(/%%/)).toBeNull()

    // Zero 15_000ms polling intervals scheduled.
    const pollingCalls = setIntervalSpy.mock.calls.filter(([, delay]) => delay === 15_000)
    expect(pollingCalls).toHaveLength(0)

    // Reactive refresh on botsChanged('finops') works without polling.
    act(() => {
      emitBotsChangedWindowEvent('local', { kinds: ['finops'] })
    })
    await waitFor(() => expect(mocks.fetchPelagoModelFinopsSummary).toHaveBeenCalledTimes(2))
    setIntervalSpy.mockRestore()
  })
})

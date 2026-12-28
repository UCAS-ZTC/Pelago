// @vitest-environment happy-dom
// The status strip never calls employees ready while they have no AI model to work with.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  bots: [] as { id: string; hostId: string; agent: string; paused: boolean }[],
  listProviders: vi.fn(),
  openModels: vi.fn()
}))

vi.mock('@/store/index', () => {
  const state = { repos: [], activeView: 'ztc-dashboard' }
  return {
    useAppStore: Object.assign((selector: (s: typeof state) => unknown) => selector(state), {
      getState: () => state
    })
  }
})
vi.mock('@/lib/bot-catalog-snapshot', () => ({
  readBots: () => mocks.bots,
  readBotHostState: () => 'live',
  subscribeToBotChanges: () => () => undefined
}))
vi.mock('@/components/app-rail/app-rail-navigation', () => ({ navigateFromRail: vi.fn() }))
vi.mock('@/components/app-rail/pelago-code-workspace-switch', () => ({
  openCodeWorkspaceFromRail: vi.fn()
}))
vi.mock('@/components/app-rail/use-pelago-rail-attention', () => ({
  usePelagoPublishedAttention: () => ({ homeNeedsYou: 0, workingAgents: 0, activeDelegations: 0 })
}))
vi.mock('@/components/ztc-dashboard/use-pelago-host-selection', () => ({
  useSelectedPelagoHostId: () => 'local'
}))
vi.mock('@/components/settings/bots/ztc-shared/pelago-model-fabric-client', () => ({
  listModelFabricProviders: mocks.listProviders
}))
vi.mock('@/components/settings/navigation/open-model-routing-center', () => ({
  openModelRoutingCenter: mocks.openModels
}))
vi.mock('./PelagoQuotaDockPills', () => ({ openQuotaSettingsPane: vi.fn() }))

import { PelagoBottomBarPulse } from './PelagoBottomBarPulse'

const bot = (id: string, agent: string) => ({ id, hostId: 'local', agent, paused: false })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listProviders.mockResolvedValue({ providers: [], routeGroups: [] })
})
afterEach(cleanup)

describe('employees in the status strip', () => {
  it('asks for a model instead of calling the only employee ready', async () => {
    mocks.bots = [bot('a', 'pelago-direct')]
    render(<PelagoBottomBarPulse />)
    fireEvent.click(await screen.findByRole('button', { name: 'Connect a model first' }))
    expect(mocks.openModels).toHaveBeenCalled()
    expect(screen.queryByText('All clear')).toBeNull()
  })

  it('counts an employee with its own sign-in as ready', async () => {
    mocks.bots = [bot('a', 'pelago-direct'), bot('b', 'claude')]
    render(<PelagoBottomBarPulse />)
    expect(await screen.findByRole('button', { name: '1 ready · 1 need a model' })).toBeTruthy()

    cleanup()
    mocks.bots = [bot('b', 'claude')]
    render(<PelagoBottomBarPulse />)
    expect(screen.getByRole('button', { name: '1 ready' })).toBeTruthy()
  })
})

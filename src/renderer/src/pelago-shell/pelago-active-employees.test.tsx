// @vitest-environment happy-dom
// The sidebar Employees header never calls employees ready while they have no AI model to work with.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { makeTestBot } from '../../../shared/bots/bot.test-fixture'
import { resolvePelagoOrgTerminology } from '../../../shared/ztc-bots/pelago-org-terminology'

const mocks = vi.hoisted(() => ({
  bots: [] as Bot[],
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
vi.mock('@/components/ztc-dashboard/use-pelago-host-selection', () => ({
  useSelectedPelagoHostId: () => 'local'
}))
vi.mock('@/components/settings/bots/ztc-shared/pelago-model-fabric-client', () => ({
  listModelFabricProviders: mocks.listProviders
}))
vi.mock('@/components/settings/navigation/open-model-connect-dialog', () => ({
  openPelagoModelConnectDialog: mocks.openModels
}))
vi.mock('@/components/bots/bot-settings-open', () => ({ openBotSettings: vi.fn() }))
vi.mock('@/components/bots/bot-update-reporting', () => ({ updateBotReporting: vi.fn() }))
vi.mock('@/components/bots/use-delete-bot', () => ({ useDeleteBot: () => vi.fn() }))
vi.mock('./PelagoSidebarRosterRows', () => ({
  PelagoSidebarBotRow: ({ bot }: { bot: Bot }) => <div data-testid={`bot-row-${bot.id}`} />
}))

import { PelagoCompanySidebarRoster } from './PelagoCompanySidebarRoster'

function renderRoster(bots: readonly Bot[]) {
  const terms = resolvePelagoOrgTerminology(undefined, 'en')
  return render(
    <PelagoCompanySidebarRoster
      hostId="local"
      bots={bots}
      rosterGroups={[{ id: 'all', label: null, bots: [...bots] }]}
      terms={terms}
      activeView="ztc-dashboard"
      activeBotId={null}
      needsYouByBotId={new Map()}
      unreadByBotKey={new Map()}
      collapsedGroupIds={new Set()}
      isSearching={false}
      onToggleCollapseGroup={vi.fn()}
      onOpenBot={vi.fn()}
      onHireClick={vi.fn()}
    />
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listProviders.mockResolvedValue({ providers: [], routeGroups: [] })
})
afterEach(cleanup)

describe('employees header in PelagoCompanySidebarRoster', () => {
  it('shows Connect a model first CTA instead of online count when the only employee has no model', async () => {
    mocks.bots = [makeTestBot({ id: 'a', agent: 'pelago-direct' })]
    renderRoster(mocks.bots)
    fireEvent.click(await screen.findByRole('button', { name: 'Connect a model first' }))
    expect(mocks.openModels).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[data-pelago-sidebar-online-count]')).toBeNull()
  })

  it('shows ready + need-model CTA when mixed, and shows online count once all employees have a model', async () => {
    mocks.bots = [
      makeTestBot({ id: 'a', agent: 'pelago-direct' }),
      makeTestBot({ id: 'b', agent: 'claude' })
    ]
    renderRoster(mocks.bots)
    const mixedBtn = await screen.findByRole('button', { name: '1 ready · 1 need a model' })
    expect(mixedBtn).toBeTruthy()
    fireEvent.click(mixedBtn)
    expect(mocks.openModels).toHaveBeenCalledTimes(1)

    cleanup()
    mocks.bots = [makeTestBot({ id: 'b', agent: 'claude' })]
    renderRoster(mocks.bots)
    expect(document.querySelector('[data-pelago-sidebar-connect-model]')).toBeNull()
    expect(document.querySelector('[data-pelago-sidebar-online-count]')?.textContent).toContain(
      '1 online'
    )
  })
})

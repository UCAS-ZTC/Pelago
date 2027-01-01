// @vitest-environment happy-dom
// "View in Chats" shows the employee's chats inside the drawer that is there anyway, not in a second side panel.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'

const mocks = vi.hoisted(() => ({
  openBotHome: vi.fn(() => true),
  state: {
    activeWorktreeId: 'folder:mei',
    rightSidebarOpen: false,
    rightSidebarTab: 'explorer',
    setRightSidebarTab: vi.fn(),
    setRightSidebarOpen: vi.fn()
  }
}))
const useAppStore = vi.hoisted(() =>
  Object.assign((selector: (state: unknown) => unknown) => selector(mocks.state), {
    getState: () => mocks.state
  })
)
vi.mock('@/store', () => ({ useAppStore }))
vi.mock('@/store/index', () => ({ useAppStore }))
vi.mock('@/lib/bot-catalog', () => ({ openBotHome: mocks.openBotHome, readBots: () => [] }))
vi.mock('@/lib/bot-host-views', () => ({ useBotHostOffline: () => false }))
vi.mock('@/components/app-rail/app-rail-navigation', () => ({ navigateFromRail: vi.fn() }))
vi.mock('@/components/bots/items/bot-item-open', () => ({ useBotItemOpenRequest: () => {} }))
vi.mock('@/components/bots/bot-connector-page', () => ({
  botConnectorRowKey: vi.fn(),
  openBotConnectorPage: vi.fn()
}))
vi.mock('@/components/pelago-org/pelago-org-display', () => ({
  deduplicatedBotMeta: () => '',
  usePelagoOrgTerminology: () => ({})
}))
vi.mock('@/components/ztc-dashboard/use-pelago-host-selection', () => ({
  setSharedPelagoHostId: vi.fn()
}))
vi.mock('./PelagoDrawerItemsViews', () => ({ PelagoEmployeeItemDetailView: () => null }))
vi.mock('./PelagoEmployeeOverviewTab', () => ({
  PelagoEmployeeOverviewTab: () => <div>profile page</div>
}))
vi.mock('./PelagoEmployeeSecondaryTabs', () => ({
  PelagoEmployeeMemoryTab: () => null,
  PelagoEmployeeWorkspaceTab: () => null
}))
vi.mock('@/components/bots/BotChatsPanel', () => ({
  BotChatsTab: ({ bot }: { bot: Bot }) => <div>chats of {bot.name}</div>
}))

import { openBotChatsTab } from '@/components/bots/bot-settings-open'
import { subscribePelagoContextDrawerOpen } from './pelago-context-drawer-events'
import { PelagoEmployeeContextDrawer } from './PelagoEmployeeContextDrawer'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the drawer reads only these fields here.
const employee = (id: string, name: string): Bot =>
  ({ id, name, agent: 'codex', hostId: 'local', folderWorkspaceId: id, org: { role: 'member' } }) as unknown as Bot
const MEI = employee('mei', 'Mei')
const BO = employee('bo', 'Bo')

const drawer = (bot: Bot): React.JSX.Element => (
  <PelagoEmployeeContextDrawer
    bot={bot}
    sameHostBots={[bot]}
    departments={[]}
    hostLabel={null}
    worktreeId={null}
    target={{ kind: 'local' }}
    onClose={() => {}}
  />
)

describe('the chats page of the employee drawer', () => {
  let shellGone: () => void
  beforeEach(() => {
    vi.clearAllMocks()
    // The shell itself always listens, to open a closed drawer.
    shellGone = subscribePelagoContextDrawerOpen(() => {})
  })
  afterEach(() => {
    cleanup()
    shellGone()
  })

  it('turns an open drawer to the chats and opens no second panel', async () => {
    render(drawer(MEI))
    expect(screen.getByText('profile page')).toBeTruthy()
    act(() => {
      expect(openBotChatsTab(MEI)).toBe(true)
    })
    expect(await screen.findByText('chats of Mei')).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Chats' }).getAttribute('aria-selected')).toBe('true')
    expect(mocks.state.setRightSidebarOpen).not.toHaveBeenCalled()
  })

  it('shows them in a drawer that was closed when they were asked for', async () => {
    expect(openBotChatsTab(MEI)).toBe(true)
    render(drawer(MEI))
    expect(await screen.findByText('chats of Mei')).toBeTruthy()
  })

  it('waits for the right employee, and only once', async () => {
    const { rerender } = render(drawer(BO))
    act(() => {
      openBotChatsTab(MEI)
    })
    expect(screen.getByText('profile page')).toBeTruthy()
    rerender(drawer(MEI))
    expect(await screen.findByText('chats of Mei')).toBeTruthy()
    cleanup()
    render(drawer(MEI))
    expect(screen.getByText('profile page')).toBeTruthy()
  })

  it('falls back to the side panel where there is no drawer', () => {
    shellGone()
    expect(openBotChatsTab(MEI)).toBe(true)
    expect(mocks.state.setRightSidebarTab).toHaveBeenCalledWith('bot-chats')
    expect(mocks.state.setRightSidebarOpen).toHaveBeenCalledWith(true)
  })
})

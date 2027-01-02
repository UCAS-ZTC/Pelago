// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { chatPaneKey } from '../../../shared/agent-session/view/structured-agent-session-projection'
import type { Bot } from '../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { useAppStore } from '@/store/index'

const mocks = vi.hoisted(() => ({
  openBotChatTab: vi.fn(),
  openBotHomeTab: vi.fn(),
  openBotGroup: vi.fn()
}))

vi.mock('@/components/app-rail/app-rail-navigation', () => ({
  navigateFromRail: (fn: () => void) => fn()
}))
vi.mock('@/components/app-rail/use-pelago-rail-attention', () => ({
  usePelagoPublishedAttention: () => ({ homeNeedsYou: 0 })
}))
vi.mock('@/components/bots/bot-session-open', () => ({
  openBotChatTab: (...args: unknown[]) => mocks.openBotChatTab(...args)
}))
vi.mock('@/lib/bot-catalog', () => ({
  openBotHomeTab: (...args: unknown[]) => mocks.openBotHomeTab(...args),
  useBotHomeWorkspaces: () => []
}))
vi.mock('@/lib/bot-group-catalog', () => ({
  openBotGroup: (...args: unknown[]) => mocks.openBotGroup(...args),
  selectActiveBotGroupRoomId: () => null
}))
vi.mock('@/components/pelago-org/pelago-team-sidebar-sorting', () => ({
  useHostBotNeedsYouMap: () => new Map()
}))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => vi.fn(async () => false)
}))
vi.mock('./PelagoSidebarFooter', () => ({
  PelagoSidebarFooter: () => null
}))

import { PelagoCompanySidebar } from './PelagoCompanySidebar'

const HOME_SESSION = '00000000-0000-4000-8000-000000000010'
const BUSY_SESSION = '00000000-0000-4000-8000-000000000020'

const BOT: Bot = {
  id: 'bot-analyst',
  name: 'Analyst',
  hostId: 'local',
  agent: 'pelago-direct',
  folderWorkspaceId: 'fw-analyst',
  chatSessionId: HOME_SESSION,
  paused: false
} as unknown as Bot

const initialStoreState = useAppStore.getState()

beforeEach(() => {
  vi.clearAllMocks()
  const now = Date.now()
  useAppStore.setState((state) => ({
    activeView: 'ztc-dashboard',
    ztcDashboardSection: 'cards',
    ztcSharedHubTab: 'memory',
    repos: [],
    agentStatusByPaneKey: state.agentStatusByPaneKey.replace([
      [
        chatPaneKey(BUSY_SESSION),
        {
          paneKey: chatPaneKey(BUSY_SESSION),
          worktreeId: folderWorkspaceKey('fw-analyst'),
          agent: 'pelago-direct',
          state: 'working',
          stateStartedAt: now,
          firstStateStartedAt: now,
          updatedAt: now,
          stateHistory: [{ state: 'working', startedAt: now }]
        } as unknown as NonNullable<ReturnType<typeof state.agentStatusByPaneKey.get>>
      ]
    ])
  }))
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStoreState, true)
})

function renderSidebar() {
  return render(
    <TooltipProvider>
      <PelagoCompanySidebar
        hostId="local"
        bots={[BOT]}
        groups={[]}
        activeBotId={null}
        appVersion="0.1.39"
        onOpenWhatsNew={vi.fn()}
        onOpenFeedback={vi.fn()}
      />
    </TooltipProvider>
  )
}

describe('Working sidebar keyboard shortcut parity', () => {
  it('opens the employee busy chat for both mouse click and Ctrl+6 shortcut, while roster Ctrl+7 opens the main chat', () => {
    const { container } = renderSidebar()
    const workingRow = container.querySelector('[data-pelago-working-row="bot-analyst"]')
    expect(workingRow).toBeTruthy()

    // Mouse click on Working row opens the busy chat.
    fireEvent.click(workingRow!)
    expect(mocks.openBotChatTab).toHaveBeenCalledTimes(1)
    expect(mocks.openBotChatTab).toHaveBeenCalledWith(BOT, BUSY_SESSION)
    expect(mocks.openBotHomeTab).not.toHaveBeenCalled()

    vi.clearAllMocks()

    // Keyboard shortcut Ctrl+6 targets the same Working row (right after the five entrances).
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '6', ctrlKey: true }))
    })
    expect(mocks.openBotChatTab).toHaveBeenCalledTimes(1)
    expect(mocks.openBotChatTab).toHaveBeenCalledWith(BOT, BUSY_SESSION)
    expect(mocks.openBotHomeTab).not.toHaveBeenCalled()

    vi.clearAllMocks()

    // Keyboard shortcut Ctrl+7 targets the regular roster row for the same employee -> main chat.
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '7', ctrlKey: true }))
    })
    expect(mocks.openBotHomeTab).toHaveBeenCalledTimes(1)
    expect(mocks.openBotHomeTab).toHaveBeenCalledWith(BOT)
    expect(mocks.openBotChatTab).not.toHaveBeenCalled()
  })

  it('opens the main chat for both mouse click and Ctrl+6 when the main chat itself is working', () => {
    const now = Date.now()
    useAppStore.setState((state) => ({
      agentStatusByPaneKey: state.agentStatusByPaneKey.replace([
        [chatPaneKey(BUSY_SESSION), null],
        [
          chatPaneKey(HOME_SESSION),
          {
            paneKey: chatPaneKey(HOME_SESSION),
            worktreeId: folderWorkspaceKey('fw-analyst'),
            agent: 'pelago-direct',
            state: 'working',
            stateStartedAt: now,
            firstStateStartedAt: now,
            updatedAt: now,
            stateHistory: [{ state: 'working', startedAt: now }]
          } as unknown as NonNullable<ReturnType<typeof state.agentStatusByPaneKey.get>>
        ]
      ])
    }))

    const { container } = renderSidebar()
    const workingRow = container.querySelector('[data-pelago-working-row="bot-analyst"]')
    expect(workingRow).toBeTruthy()

    fireEvent.click(workingRow!)
    expect(mocks.openBotChatTab).toHaveBeenCalledWith(BOT, HOME_SESSION)

    vi.clearAllMocks()
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '6', ctrlKey: true }))
    })
    expect(mocks.openBotChatTab).toHaveBeenCalledWith(BOT, HOME_SESSION)
  })
})

describe('the entrances of the left rail', () => {
  const entrances = (): string[] =>
    [...document.querySelectorAll<HTMLElement>('[data-pelago-nav]')].map(
      (button) => button.querySelector('span')!.textContent!
    )
  const where = () => {
    const { activeView, ztcDashboardSection, ztcSharedHubTab } = useAppStore.getState()
    return [activeView, ztcDashboardSection, ztcSharedHubTab]
  }
  const press = async (key: string): Promise<void> => {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true }))
    })
  }
  const FIVE = ['Briefing', 'Organization', 'Policies & Knowledge', 'Automations', 'Models & Tools']

  it('are five while there is no project; the home folder is none', () => {
    useAppStore.setState({ repos: [{ id: 'home', displayName: '~', path: '/home/mei' }] as never })
    renderSidebar()
    expect(entrances()).toEqual(FIVE)
  })

  it('have the projects last, so that the first project does not move the others', () => {
    useAppStore.setState({
      repos: [
        { id: 'home', displayName: '~', path: '/home/mei' },
        { id: 'shop', displayName: 'shop', path: '/work/shop' }
      ] as never
    })
    renderSidebar()
    expect(entrances()).toEqual([...FIVE, 'Projects'])
    expect(document.querySelector('[data-pelago-nav="projects"]')!.textContent).toContain('1')
  })

  it('open by Ctrl+1 to 5 in their order', async () => {
    renderSidebar()
    await press('3')
    expect(where()).toEqual(['ztc-dashboard', 'shared', 'memory'])
    await press('5')
    expect(where()).toEqual(['ztc-dashboard', 'shared', 'models'])
    await press('3')
    expect(where()).toEqual(['ztc-dashboard', 'shared', 'instructions'])
    await press('2')
    expect(where()[1]).toBe('org')
    await press('4')
    expect(where()[0]).toBe('automations')
    await press('1')
    expect(where().slice(0, 2)).toEqual(['ztc-dashboard', 'cards'])
  })
})

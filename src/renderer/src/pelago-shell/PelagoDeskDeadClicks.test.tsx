// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import { BOT_ITEM_GROUP_IDS } from '../../../shared/bots/bot-item-groups'

const mocks = vi.hoisted(() => ({
  bots: [] as Bot[],
  openBotHome: vi.fn((_bot?: Bot) => true),
  botItemPaneCalls: [] as { botId: string; uid: string }[],
  groupItemsPanelCalls: [] as { groupId: string }[],
  settingsSheetBotIds: [] as { botId: string; page: string | null }[]
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }
}))

vi.mock('@/components/app-rail/app-rail-navigation', () => ({
  navigateFromRail: (fn: () => void) => fn()
}))

vi.mock('@/components/bots/BotAvatar', () => ({
  BotAvatar: ({ bot }: { bot: { name: string } }) => <span>{bot.name}</span>
}))

vi.mock('@/components/bots/lazy-bot-dialogs', () => ({
  LazyBotGroupMembersDialog: () => null
}))

vi.mock('@/lib/bot-catalog', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    readBots: () => mocks.bots,
    useBots: () => mocks.bots,
    openBotHome: (bot: Bot) => mocks.openBotHome(bot),
    openBotHomeTab: vi.fn(async () => true)
  }
})

vi.mock('@/lib/bot-host-views', () => ({
  useBotHostOffline: () => false
}))

vi.mock('@/components/bots/items/BotItemPane', () => ({
  BotItemPane: ({
    bot,
    uid,
    onBack
  }: {
    bot: Bot
    uid: string
    onBack: () => void
  }) => {
    mocks.botItemPaneCalls.push({ botId: bot.id, uid })
    return (
      <div data-testid="mock-bot-item-pane" data-uid={uid}>
        <span>{`Item ${uid} for ${bot.name}`}</span>
        <button type="button" onClick={onBack}>
          Back to drawer
        </button>
      </div>
    )
  }
}))

vi.mock('@/components/bots/BotGroupItemsPanel', () => ({
  BotGroupItemsPanel: ({ group }: { group: BotGroup }) => {
    mocks.groupItemsPanelCalls.push({ groupId: group.id })
    return <div data-testid="mock-bot-group-items-panel">{`Items for ${group.name}`}</div>
  }
}))

vi.mock('@/components/bots/items/use-bot-items', () => ({
  useBotItems: () => ({
    read: { items: [], seenEventId: '' },
    landed: true,
    refreshFailed: false,
    retry: vi.fn()
  })
}))

vi.mock('@/components/bots/items/use-bot-items-shown-list', () => ({
  useBotItemsShownList: () => ({
    groups: Object.fromEntries(BOT_ITEM_GROUP_IDS.map((id) => [id, []])),
    closedTotal: 0,
    closedEnded: true,
    loadMoreClosed: null
  })
}))

vi.mock('./PelagoEmployeeOverviewTab', () => ({
  PelagoEmployeeOverviewTab: ({ bot }: { bot: Bot }) => (
    <div data-testid="employee-overview-tab">{bot.name}</div>
  )
}))

vi.mock('./PelagoEmployeeSecondaryTabs', () => ({
  PelagoEmployeeMemoryTab: () => <div data-testid="employee-memory-tab" />,
  PelagoEmployeeWorkspaceTab: () => <div data-testid="employee-workspace-tab" />
}))

vi.mock('./PelagoDepartmentSecondaryTabs', () => ({
  PelagoDepartmentMemoryTab: () => <div data-testid="dept-memory-tab" />,
  PelagoDepartmentWorkspaceTab: () => <div data-testid="dept-workspace-tab" />
}))

vi.mock('@/components/bots/settings-view/BotSettingsView', () => ({
  BotSettingsView: ({
    bot,
    host,
    sheetControlRef,
    onExit,
    onDeleted
  }: {
    bot: Bot
    host: string
    sheetControlRef?: React.MutableRefObject<{
      askLeave: () => Promise<boolean>
      handleEscape: (target?: EventTarget | null) => Promise<void>
    } | null>
    onExit: () => void
    onDeleted: () => void
  }) => {
    const place = readBotSettingsPlace(host as 'panel' | 'page' | 'sheet')
    mocks.settingsSheetBotIds.push({ botId: bot.id, page: place?.page ?? null })
    if (sheetControlRef) {
      sheetControlRef.current = {
        askLeave: async () => true,
        handleEscape: async () => {
          const cur = readBotSettingsPlace(host as 'panel' | 'page' | 'sheet')
          if (cur?.page) {
            setBotSettingsPlace(host as 'panel' | 'page' | 'sheet', { botId: bot.id, page: null })
          } else {
            onExit()
          }
        }
      }
    }
    return (
      <div data-testid="mock-bot-settings-view" data-host={host} data-page={place?.page ?? 'root'}>
        <span>{`Settings for ${bot.name} (${place?.page ?? 'root'})`}</span>
        <button type="button" onClick={onDeleted}>
          Delete Bot
        </button>
      </div>
    )
  }
}))

import { BotHomeBanner } from '@/components/bots/home-chat/BotHomeBanner'
import { openBotItem } from '@/components/bots/items/bot-item-open'
import { openBotSettings } from '@/components/bots/bot-settings-open'
import {
  readBotSettingsPlace,
  setBotSettingsPlace
} from '@/components/bots/settings-view/bot-settings-place'
import { ZtcCardDrillDownView } from '@/components/ztc-dashboard/ZtcCardDrillDownView'
import { PelagoEmployeeContextDrawer } from './PelagoEmployeeContextDrawer'
import { PelagoDepartmentContextDrawer } from './PelagoDepartmentContextDrawer'
import { PelagoShellDialogs } from './PelagoNarrowOverlays'
import { setPelagoDrawerOverride, usePelagoDrawerOverride } from './pelago-atelier-preferences'

const initialStore = useAppStore.getState()

const mia = {
  id: 'bot-mia',
  hostId: 'local',
  name: 'Mia',
  agent: 'pelago-direct',
  paused: false,
  folder: 'mia',
  folderWorkspaceId: 'fw-mia'
} as unknown as Bot

const warRoom = {
  id: 'grp-war',
  hostId: 'local',
  name: 'War Room',
  revision: 1,
  folderWorkspaceId: 'fw-war',
  members: [{ botId: 'bot-mia', sessionId: 's-mia' }],
  replyMode: { kind: 'all' },
  createdAt: 1
} as unknown as BotGroup

beforeEach(() => {
  vi.clearAllMocks()
  mocks.bots = [mia]
  mocks.botItemPaneCalls = []
  mocks.groupItemsPanelCalls = []
  mocks.settingsSheetBotIds = []
  useAppStore.setState(initialStore, true)
  setPelagoDrawerOverride('closed')
  setBotSettingsPlace('panel', null)
  setBotSettingsPlace('sheet', null)
  setBotSettingsPlace('page', null)
})

afterEach(() => {
  cleanup()
  setPelagoDrawerOverride('auto')
  setBotSettingsPlace('panel', null)
  setBotSettingsPlace('sheet', null)
  setBotSettingsPlace('page', null)
  useAppStore.setState(initialStore, true)
})

describe('Company Desk bot and group dead-click fixes (Y27, Y29, Y31, Y33)', () => {
  it('opens the employee item detail pane inside PelagoEmployeeContextDrawer when openBotItem is called and returns on Back (Y31)', async () => {
    render(
      <PelagoEmployeeContextDrawer
        bot={mia}
        sameHostBots={[mia]}
        departments={[]}
        hostLabel="Local"
        worktreeId="folder:fw-mia"
        target={{ kind: 'local' }}
        onClose={vi.fn()}
      />
    )

    expect(screen.getByTestId('employee-overview-tab')).toBeTruthy()

    act(() => {
      openBotItem(mia, 'item-42')
    })

    await waitFor(() => {
      expect(screen.getByTestId('mock-bot-item-pane')).toBeTruthy()
    })
    expect(screen.getByText('Item item-42 for Mia')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Back to drawer' }))
    expect(screen.getByTestId('employee-overview-tab')).toBeTruthy()
  })

  it('navigates to the bot desk when clicking a bot_item link in ZtcCardDrillDownView (Y31)', () => {
    render(
      <ZtcCardDrillDownView
        mode="sheet"
        active={{
          card: { cardId: 'c1', ownerBotId: 'bot-mia', title: 'Summary', evidence: null },
          drillDown: {
            title: 'Details',
            links: [{ kind: 'bot_item', target: 'bot-mia:item-99', label: 'Open item #99' }]
          }
        }}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Open item #99' }))
    expect(mocks.openBotHome).toHaveBeenCalledWith(mia)
  })

  it('exposes the Items tab in PelagoDepartmentContextDrawer and switches to it when openBotItem targets the group (Y27)', async () => {
    render(
      <PelagoDepartmentContextDrawer
        group={warRoom}
        roomGroup={warRoom}
        sameHostBots={[mia]}
        departments={[]}
        groupMetaList={[]}
        hostLabel="Local"
        worktreeId="folder:fw-war"
        onClose={vi.fn()}
      />
    )

    const itemsTab = screen.getByRole('tab', { name: 'Items' })
    expect(itemsTab).toBeTruthy()

    act(() => {
      openBotItem(warRoom, 'item-group-7')
    })

    await waitFor(() => {
      expect(screen.getByTestId('mock-bot-group-items-panel')).toBeTruthy()
    })
    expect(itemsTab.getAttribute('aria-selected')).toBe('true')
  })

  it('clicking BotHomeBanner opens the Pelago Company Desk context drawer instead of only toggling unmounted RightSidebar (Y29)', () => {
    function DrawerStateProbe() {
      const override = usePelagoDrawerOverride()
      return <span data-testid="drawer-override">{override}</span>
    }

    render(
      <TooltipProvider>
        <DrawerStateProbe />
        <BotHomeBanner bot={mia} />
      </TooltipProvider>
    )

    expect(screen.getByTestId('drawer-override').textContent).toBe('closed')
    fireEvent.click(screen.getByRole('button', { name: "Open Mia's page" }))
    expect(screen.getByTestId('drawer-override').textContent).toBe('open')
  })

  it('routes openBotSettings(botId, place) to a live mounted BotSettingsView sheet when PelagoShellDialogs is mounted (Y33)', async () => {
    render(
      <TooltipProvider>
        <PelagoShellDialogs
          appVersion="0.1.30"
          whatsNewOpen={false}
          feedbackOpen={false}
          onWhatsNewOpenChange={vi.fn()}
          onFeedbackOpenChange={vi.fn()}
        />
      </TooltipProvider>
    )

    act(() => {
      openBotSettings('bot-mia', 'tools')
    })

    await waitFor(() => {
      const view = screen.getByTestId('mock-bot-settings-view')
      expect(view.getAttribute('data-host')).toBe('sheet')
      expect(view.getAttribute('data-page')).toBe('tools')
    })
  })
})

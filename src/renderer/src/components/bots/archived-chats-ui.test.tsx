// @vitest-environment happy-dom
// UI & renderer-guard tests for archived chats across BotChatsPanel, BotSidebarChats,
// PelagoDeskSessionPill, TabBar, Pelago shell visibility, 300-chat memoization, and draft-safe tab close.
import { DndContext } from '@dnd-kit/core'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import {
  clearDraftMemoryForTests,
  load as draftLoadState
} from '@/components/native-chat/drafts/native-chat-composer-draft-memory'
import {
  createMemoryNativeChatComposerDraftStorage,
  setNativeChatComposerDraftStorageForTests
} from '@/components/native-chat/drafts/native-chat-composer-draft-storage'
import { updateNativeChatComposerDraft } from '@/components/native-chat/drafts/native-chat-composer-draft-store'
import { structuredAgentSessionDraftScopeKey } from '@/components/native-chat/drafts/native-chat-draft-scope'
import { handleArchivedChatTabCloseRequest } from '@/hooks/ipc-events/session-tabs/archived-chat-tab-close-handler'
import type * as BotCatalogModule from '@/lib/bot-catalog'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import type * as BotHostsModule from '@/lib/bot-hosts'
import { PelagoDeskSessionPill } from '@/pelago-shell/PelagoDeskTopBarControls'
import { computePelagoBaseVisibility } from '@/pelago-shell/pelago-ide-shell-visibility'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import * as ArchivedModule from '../../../../shared/bots/bot-archived-chats'
import { matchBotChats, type BotChatSearchResult } from '../../../../shared/bots/bot-chat-search'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import type { BotChatTree } from './use-bot-chat-tree'

const mockState = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  return {
    chats: [] as BotChatTreeChat[],
    setChats(next: BotChatTreeChat[]) {
      this.chats = next
      for (const listener of listeners) {
        listener()
      }
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    openBotSession: vi.fn(),
    openBotHomeTab: vi.fn(async (_bot?: Bot) => true)
  }
})

vi.mock('./use-bot-chat-tree', () => ({
  useBotOwnChatTree: (): BotChatTree => {
    const chats = useSyncExternalStore(
      mockState.subscribe,
      () => mockState.chats,
      () => mockState.chats
    )
    return {
      chats,
      workspaceChats: {},
      loadMore: vi.fn(),
      state: 'ready',
      refreshFailed: false,
      landed: true,
      changeUnread: false,
      retry: vi.fn()
    }
  },
  useBotChatTree: (): BotChatTree => {
    const chats = useSyncExternalStore(
      mockState.subscribe,
      () => mockState.chats,
      () => mockState.chats
    )
    return {
      chats,
      workspaceChats: {},
      loadMore: vi.fn(),
      state: 'ready',
      refreshFailed: false,
      landed: true,
      changeUnread: false,
      retry: vi.fn()
    }
  }
}))

vi.mock('./bot-session-open', () => ({
  openBotSession: (...args: unknown[]) => mockState.openBotSession(...args),
  startAndOpenBotChat: vi.fn()
}))

vi.mock('@/lib/bot-catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof BotCatalogModule>()
  return {
    ...actual,
    openBotHomeTab: (bot: Bot) => mockState.openBotHomeTab(bot)
  }
})

vi.mock('@/lib/bot-hosts', async (importOriginal) => {
  const actual = await importOriginal<typeof BotHostsModule>()
  return {
    ...actual,
    callBotRpc: vi.fn(async (_target: unknown, method: string, params?: { query?: string }) => {
      if (method === 'bots.chats.search') {
        const query = params?.query ?? ''
        const { matches, more } = matchBotChats(mockState.chats, [], query)
        const byId = new Map(mockState.chats.map((chat) => [chat.chatId, chat]))
        return {
          chats: matches
            .map((match) => byId.get(match.chatId))
            .filter((chat): chat is BotChatTreeChat => chat !== undefined),
          matches,
          more
        } satisfies BotChatSearchResult
      }
      return {}
    })
  }
})

import BotChatsPanel from './BotChatsPanel'
import { BotSidebarChats } from './BotSidebarChats'
import TabBar from '../tab-bar/TabBar'

const HOUR = 60 * 60 * 1_000
const DAY = 24 * HOUR
const NOW = Date.now()
const BOT_FOLDER_ID = 'fw-eng-arch'
const WORKSPACE_ID = folderWorkspaceKey(BOT_FOLDER_ID)
const GROUP_ID = 'grp-arch'

const BOT: Bot = {
  id: 'bot-arch',
  name: 'Analyst',
  hostId: 'local',
  folder: 'analyst',
  folderWorkspaceId: BOT_FOLDER_ID,
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'sess-home',
  createdAt: NOW - 40 * DAY,
  updatedAt: NOW - HOUR
}

function makeChat(
  chatId: string,
  title: string,
  extra: Partial<BotChatTreeChat> = {}
): BotChatTreeChat {
  return {
    chatId,
    title,
    origin: 'side',
    live: 'idle',
    lastActiveAt: NOW - 2 * DAY,
    unread: false,
    closed: false,
    tab: true,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...extra
  }
}

function makeTab(
  id: string,
  entityId: string,
  label: string,
  sortOrder: number,
  extra: Partial<Omit<Tab, 'contentType'>> = {}
): Tab & { contentType: 'agent-session' } {
  return {
    id,
    entityId,
    groupId: GROUP_ID,
    worktreeId: WORKSPACE_ID,
    executionHostId: 'local',
    contentType: 'agent-session',
    agentSessionAgent: 'claude',
    label,
    customLabel: null,
    color: null,
    sortOrder,
    createdAt: sortOrder,
    ...extra
  }
}

function seedStore(tabs: (Tab & { contentType: 'agent-session' })[], activeTabId: string) {
  publishBots([BOT], { threadReplies: false, webhooks: false })
  useAppStore.setState({
    activeView: 'terminal',
    activeWorktreeId: WORKSPACE_ID,
    activeWorkspaceKey: WORKSPACE_ID,
    rightSidebarOpen: false,
    rightSidebarTab: 'explorer',
    workspaceSessionReady: true,
    activeGroupIdByWorktree: { [WORKSPACE_ID]: GROUP_ID },
    groupsByWorktree: {
      [WORKSPACE_ID]: [
        {
          id: GROUP_ID,
          worktreeId: WORKSPACE_ID,
          activeTabId,
          tabOrder: tabs.map((t) => t.id)
        }
      ]
    },
    unifiedTabsByWorktree: { [WORKSPACE_ID]: tabs }
  })
}

function mixedChats(): BotChatTreeChat[] {
  return [
    makeChat('sess-home', 'Home Chat', { origin: 'home', lastActiveAt: NOW - 60_000 }),
    makeChat('sess-fin-recent', 'Recent finished task', {
      lastActiveAt: NOW - 2 * DAY,
      finishedTask: {
        delegationId: 'D-rec',
        status: 'accepted',
        finishedAt: NOW - 2 * DAY,
        lastSpokenAt: NOW - 2 * DAY
      }
    }),
    makeChat('sess-fin-arch-1', 'Archived finished older', {
      tab: false,
      lastActiveAt: NOW - 12 * DAY,
      finishedTask: {
        delegationId: 'D-a1',
        status: 'accepted',
        finishedAt: NOW - 12 * DAY,
        lastSpokenAt: NOW - 12 * DAY
      }
    }),
    makeChat('sess-fin-arch-2', 'Archived finished newer', {
      tab: true,
      lastActiveAt: NOW - 8 * DAY,
      finishedTask: {
        delegationId: 'D-a2',
        status: 'canceled',
        finishedAt: NOW - 8 * DAY,
        lastSpokenAt: 0
      }
    }),
    makeChat('sess-routine-recent', 'Morning Check recent', {
      origin: 'automation',
      lastActiveAt: NOW - 1 * DAY,
      routineRun: {
        taskKey: 'auto:morning',
        taskName: 'Morning Check',
        source: 'scheduled',
        runId: 'r-rec',
        finishedAt: NOW - 1 * DAY
      }
    }),
    makeChat('sess-routine-arch', 'Morning Check archived', {
      origin: 'automation',
      tab: false,
      lastActiveAt: NOW - 10 * DAY,
      routineRun: {
        taskKey: 'auto:morning',
        taskName: 'Morning Check',
        source: 'scheduled',
        runId: 'r-arch',
        finishedAt: NOW - 10 * DAY
      }
    })
  ]
}

beforeEach(() => {
  clearDraftMemoryForTests()
  setNativeChatComposerDraftStorageForTests(createMemoryNativeChatComposerDraftStorage())
  draftLoadState.hydrated = true
  mockState.chats = mixedChats()
  mockState.openBotSession.mockReset()
  mockState.openBotHomeTab.mockReset()
  seedStore(
    [
      makeTab('tab-home', 'sess-home', 'Home', 0, { isPinned: true }),
      makeTab('tab-fin-recent', 'sess-fin-recent', 'Recent finished task', 1),
      makeTab('tab-fin-arch-2', 'sess-fin-arch-2', 'Archived finished newer', 2),
      makeTab('tab-routine-recent', 'sess-routine-recent', 'Morning Check recent', 3)
    ],
    'tab-home'
  )
})

afterEach(() => {
  cleanup()
  clearDraftMemoryForTests()
  setNativeChatComposerDraftStorageForTests(null)
  vi.restoreAllMocks()
})

describe('Archived chats UI across BotChatsPanel, BotSidebarChats, Capsule Menu, and TabBar', () => {
  it('BotChatsPanel shows Archived (N) at bottom, pages 20 at a time in reverse time order, opens on click, and searches archived chats', async () => {
    const archivedList = Array.from({ length: 25 }, (_, i) =>
      makeChat(`arch-${i}`, `Archived Drill #${String(i).padStart(2, '0')}`, {
        tab: false,
        lastActiveAt: NOW - (8 + i) * DAY,
        finishedTask: {
          delegationId: `D-arch-${i}`,
          status: 'accepted',
          finishedAt: NOW - (8 + i) * DAY,
          lastSpokenAt: NOW - (8 + i) * DAY
        }
      })
    )
    mockState.chats = [
      makeChat('sess-home', 'Home Chat', { origin: 'home', lastActiveAt: NOW - 60_000 }),
      makeChat('sess-fin-recent', 'Recent finished task', {
        lastActiveAt: NOW - 2 * DAY,
        finishedTask: {
          delegationId: 'D-rec',
          status: 'accepted',
          finishedAt: NOW - 2 * DAY,
          lastSpokenAt: NOW - 2 * DAY
        }
      }),
      ...archivedList
    ]

    const { container } = render(
      <div style={{ width: 370 }}>
        <TooltipProvider>
          <BotChatsPanel />
        </TooltipProvider>
      </div>
    )

    // Non-archived finished tasks count only the 1 recent finished task.
    const finToggle = container.querySelector<HTMLButtonElement>('[data-finished-tasks-toggle]')!
    expect(finToggle.textContent).toContain('Finished tasks (1)')

    // Archived section at the bottom starts collapsed with exact count 25.
    const archToggle = container.querySelector<HTMLButtonElement>('[data-archived-chats-toggle]')!
    expect(archToggle).not.toBeNull()
    expect(archToggle.getAttribute('aria-expanded')).toBe('false')
    expect(archToggle.textContent).toContain('Archived (25)')
    expect(screen.queryByText('Archived Drill #00')).toBeNull()

    // Expand: first 20 shown in reverse chronological order (#00 newest -> #19).
    fireEvent.click(archToggle)
    const archRegion = container.querySelector<HTMLElement>('[data-archived-chats-list]')!
    expect(archRegion).not.toBeNull()
    const text1 = archRegion.textContent ?? ''
    expect(text1).toContain('Archived Drill #00')
    expect(text1).toContain('Archived Drill #19')
    expect(text1).not.toContain('Archived Drill #20')
    expect(text1.indexOf('Archived Drill #00')).toBeLessThan(text1.indexOf('Archived Drill #01'))

    // Clicking "Show 5 more" reveals the remaining 5.
    const showMore = within(archRegion).getByRole('button', { name: /Show 5 more/i })
    fireEvent.click(showMore)
    expect(archRegion.textContent).toContain('Archived Drill #24')
    expect(container.querySelector('[data-archived-chats-show-more]')).toBeNull()

    // Clicking an archived chat opens it so the user can keep chatting.
    fireEvent.click(within(archRegion).getByRole('button', { name: /Archived Drill #00/i }))
    expect(mockState.openBotSession).toHaveBeenCalledWith(BOT, 'arch-0')

    // Collapse again and verify search STILL finds archived chats.
    fireEvent.click(archToggle)
    expect(archToggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.change(screen.getByLabelText('Search chats and workers'), {
      target: { value: 'Archived Drill #24' }
    })
    expect(await screen.findByText('Archived Drill #24')).toBeTruthy()
  })

  it('brings an archived chat back to the active list immediately when someone speaks in it', () => {
    mockState.chats = [
      makeChat('sess-home', 'Home Chat', { origin: 'home', lastActiveAt: NOW - 60_000 }),
      makeChat('sess-revive', 'Old archived drill', {
        tab: false,
        lastActiveAt: NOW - 10 * DAY,
        finishedTask: {
          delegationId: 'D-revive',
          status: 'accepted',
          finishedAt: NOW - 10 * DAY,
          lastSpokenAt: NOW - 10 * DAY
        }
      })
    ]

    const { container } = render(
      <div style={{ width: 370 }}>
        <TooltipProvider>
          <BotChatsPanel />
        </TooltipProvider>
      </div>
    )
    expect(container.querySelector('[data-archived-chats-toggle]')?.textContent).toContain(
      'Archived (1)'
    )
    expect(screen.queryByText('Old archived drill')).toBeNull()

    // Someone speaks in the archived chat now -> immediately returns to the active list.
    act(() => {
      mockState.setChats([
        makeChat('sess-home', 'Home Chat', { origin: 'home', lastActiveAt: NOW - 60_000 }),
        makeChat('sess-revive', 'Old archived drill', {
          tab: true,
          lastActiveAt: NOW - 1_000,
          finishedTask: {
            delegationId: 'D-revive',
            status: 'accepted',
            finishedAt: NOW - 10 * DAY,
            lastSpokenAt: NOW - 1_000
          }
        })
      ])
    })
    expect(container.querySelector('[data-archived-chats-toggle]')).toBeNull()
    expect(screen.getByText('Old archived drill')).toBeTruthy()
  })

  it('keeps counts aligned across sidebar, capsule menu, and tab bar dropdown, and opens BotChatsPanel from archived hint', () => {
    // 1. Sidebar: Finished tasks (1), Morning Check (1) — excludes all 3 archived chats.
    const tree: BotChatTree = {
      chats: mockState.chats,
      workspaceChats: {},
      loadMore: vi.fn(),
      state: 'ready',
      refreshFailed: false,
      landed: true,
      changeUnread: false,
      retry: vi.fn()
    }
    const sidebar = render(
      <div style={{ width: 370 }}>
        <TooltipProvider>
          <BotSidebarChats
            bot={BOT}
            tree={tree}
            workspaces={[]}
            allWorkspaces={[]}
            lineageChildrenByParentIdentity={new Map()}
            activeLine={undefined}
            steps={{}}
            onStep={vi.fn()}
            showOlder={false}
            onToggleOlder={vi.fn()}
            onOpen={vi.fn()}
          />
        </TooltipProvider>
      </div>
    )
    expect(
      sidebar.container.querySelector('[data-bot-sidebar-finished-toggle]')?.textContent
    ).toContain('Finished tasks (1)')
    expect(
      sidebar.container.querySelector('[data-routine-run-group-toggle="auto:morning"]')?.textContent
    ).toContain('Morning Check (1)')
    expect(sidebar.container.textContent).not.toContain('Archived finished newer')
    sidebar.unmount()

    // 2. Desktop capsule menu: Finished tasks (1), Morning Check (1), plus "3 archived — View in Chats".
    const capsule = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <PelagoDeskSessionPill activeBot={BOT} activeGroup={null} worktreeId={WORKSPACE_ID} />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )
    const pill = capsule.container.querySelector<HTMLButtonElement>('[data-pelago-desk-session-pill]')!
    fireEvent.pointerDown(pill)
    fireEvent.click(pill)
    expect(
      document.querySelector('[data-pelago-desk-finished-tasks-toggle]')?.textContent
    ).toContain('Finished tasks (1)')
    expect(
      document.querySelector('[data-pelago-desk-routine-group-toggle="auto:morning"]')?.textContent
    ).toContain('Morning Check (1)')
    const capsuleHint = document.querySelector<HTMLElement>('[data-pelago-desk-archived-hint]')!
    expect(capsuleHint).not.toBeNull()
    expect(capsuleHint.textContent).toContain('3 archived — View in Chats')
    fireEvent.click(capsuleHint)
    expect(useAppStore.getState().rightSidebarTab).toBe('bot-chats')
    expect(useAppStore.getState().rightSidebarOpen).toBe(true)
    capsule.unmount()

    // 3. Verify PelagoWorkspaceShell visibility permits mounting `bot-chats` on a bot desk.
    const vis = computePelagoBaseVisibility({
      layout: {
        activeView: 'terminal',
        zenMode: false,
        sidebarOpen: true,
        creationLayoutActive: false,
        rightSidebarOpen: true,
        rightSidebarTab: 'bot-chats'
      },
      isEngineeringMode: false,
      narrowMode: false,
      projectsTreeOpen: false,
      hasContextEntity: true,
      contextDrawerOpen: false,
      activeWorktreeId: WORKSPACE_ID,
      hasBotOrGroup: true,
      showVaultRightSidebar: false,
      sidebarMode: 'expanded'
    })
    expect(vis.showDesktopRightSidebar).toBe(true)

    // 4. TabBar dropdown: counts only the 2 non-archived folded chats (1 finished + 1 routine) and shows archived hint.
    useAppStore.setState({ rightSidebarOpen: false, rightSidebarTab: 'explorer' })
    const tabs = (useAppStore.getState().unifiedTabsByWorktree[WORKSPACE_ID] ?? []).filter(
      (tab): tab is Tab & { contentType: 'agent-session' } => tab.contentType === 'agent-session'
    )
    const noop = () => {}
    const tabBar = render(
      <div style={{ width: 370 }} className="@container/tab-strip h-8">
        <TooltipProvider>
          <DndContext>
            <TabBar
              tabs={[]}
              agentSessionTabs={tabs}
              tabBarOrder={tabs.map((t) => t.id)}
              activeTabId="tab-home"
              activeTabType="agent-session"
              worktreeId={WORKSPACE_ID}
              groupId={GROUP_ID}
              expandedPaneByTabId={{}}
              showAgentLaunchItems={false}
              onActivate={noop}
              onActivateAgentSession={noop}
              onClose={noop}
              onCloseOthers={noop}
              onCloseToRight={noop}
              onCloseToLeft={noop}
              onNewTerminalTab={noop}
              onNewBrowserTab={noop}
              onSetCustomTitle={noop}
              onSetTabColor={noop}
              onTogglePaneExpand={noop}
            />
          </DndContext>
        </TooltipProvider>
      </div>
    )
    const trigger = tabBar.container.querySelector<HTMLButtonElement>(
      '[data-tab-bar-finished-tasks-trigger]'
    )!
    expect(trigger.textContent).toContain('Finished tasks (2)')
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)
    const tabBarHint = document.querySelector<HTMLElement>('[data-tab-bar-archived-hint]')!
    expect(tabBarHint).not.toBeNull()
    expect(tabBarHint.textContent).toContain('3 archived — View in Chats')
    fireEvent.click(tabBarHint)
    expect(useAppStore.getState().rightSidebarTab).toBe('bot-chats')
    expect(useAppStore.getState().rightSidebarOpen).toBe(true)
  })

  it('does not recompute the 300-chat archive partition on unrelated UI re-renders', () => {
    mockState.chats = [
      makeChat('sess-home', 'Home Chat', { origin: 'home', lastActiveAt: NOW - 60_000 }),
      ...Array.from({ length: 299 }, (_, i) =>
        makeChat(`c-${i}`, `Task ${i}`, {
          tab: false,
          lastActiveAt: NOW - (i < 150 ? 10 * DAY : 2 * DAY) - i * 1_000,
          finishedTask: {
            delegationId: `D-${i}`,
            status: 'accepted',
            finishedAt: NOW - (i < 150 ? 10 * DAY : 2 * DAY) - i * 1_000,
            lastSpokenAt: NOW - (i < 150 ? 10 * DAY : 2 * DAY) - i * 1_000
          }
        })
      )
    ]

    const spy = vi.spyOn(ArchivedModule, 'partitionBotChatsWithArchive')
    const { container, rerender } = render(
      <div style={{ width: 370 }}>
        <TooltipProvider>
          <BotChatsPanel />
        </TooltipProvider>
      </div>
    )
    expect(spy).toHaveBeenCalledTimes(1)

    // Toggle Archived section open, page 20 more, toggle Finished tasks, and rerender with same props.
    fireEvent.click(container.querySelector('[data-archived-chats-toggle]')!)
    fireEvent.click(container.querySelector('[data-archived-chats-show-more]')!)
    fireEvent.click(container.querySelector('[data-finished-tasks-toggle]')!)
    rerender(
      <div style={{ width: 370 }}>
        <TooltipProvider>
          <BotChatsPanel />
        </TooltipProvider>
      </div>
    )
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('renderer archived-tab close handler refuses pinned, active, draft, and unreadable-draft tabs without closing them', async () => {
    const tabs = [
      makeTab('tab-home', 'sess-home', 'Home', 0, { isPinned: true }),
      makeTab('tab-pinned', 'sess-pinned', 'Pinned old', 1, { isPinned: true }),
      makeTab('tab-active', 'sess-active', 'Active old', 2),
      makeTab('tab-draft', 'sess-draft', 'Draft old', 3),
      makeTab('tab-safe', 'sess-safe', 'Safe old', 4)
    ]
    seedStore(tabs, 'tab-active')
    const closeSpy = vi.fn(() => ({ closedTabId: 'tab-safe', wasLastTab: false, worktreeId: WORKSPACE_ID }))
    useAppStore.setState({ closeUnifiedTab: closeSpy as never })

    // Pinned tab -> refused.
    expect(
      await handleArchivedChatTabCloseRequest({
        requestId: 'r1',
        worktreeId: WORKSPACE_ID,
        tabId: 'tab-pinned',
        sessionIds: ['sess-pinned']
      })
    ).toEqual({ requestId: 'r1', closed: false, reason: 'pinned' })

    // Active/viewed tab -> refused.
    expect(
      await handleArchivedChatTabCloseRequest({
        requestId: 'r2',
        worktreeId: WORKSPACE_ID,
        tabId: 'tab-active',
        sessionIds: ['sess-active']
      })
    ).toEqual({ requestId: 'r2', closed: false, reason: 'active' })

    // In-memory unsent draft -> refused.
    updateNativeChatComposerDraft(
      structuredAgentSessionDraftScopeKey('sess-draft'),
      { text: 'Hold on, one more thing', images: [] },
      'immediate'
    )
    expect(
      await handleArchivedChatTabCloseRequest({
        requestId: 'r3',
        worktreeId: WORKSPACE_ID,
        tabId: 'tab-draft',
        sessionIds: ['sess-draft']
      })
    ).toEqual({ requestId: 'r3', closed: false, reason: 'draft' })

    // Unhydrated IndexedDB read error -> fail closed (`uncertain`).
    draftLoadState.hydrated = false
    setNativeChatComposerDraftStorageForTests({
      loadAll: async () => new Map(),
      read: async () => {
        throw new Error('IndexedDB unavailable')
      },
      write: async () => undefined,
      remove: async () => undefined,
      update: async () => undefined
    })
    expect(
      await handleArchivedChatTabCloseRequest({
        requestId: 'r4',
        worktreeId: WORKSPACE_ID,
        tabId: 'tab-safe',
        sessionIds: ['sess-safe']
      })
    ).toEqual({ requestId: 'r4', closed: false, reason: 'uncertain' })
    expect(closeSpy).not.toHaveBeenCalled()

    // Hydrated & clean tab -> closes through `closeUnifiedTab`.
    draftLoadState.hydrated = true
    expect(
      await handleArchivedChatTabCloseRequest({
        requestId: 'r5',
        worktreeId: WORKSPACE_ID,
        tabId: 'tab-safe',
        sessionIds: ['sess-safe']
      })
    ).toEqual({ requestId: 'r5', closed: true })
    expect(closeSpy).toHaveBeenCalledWith('tab-safe', { recordInteraction: false })
  })
})

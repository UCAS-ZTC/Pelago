// @vitest-environment happy-dom

import { DndContext } from '@dnd-kit/core'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import type * as BotCatalogModule from '@/lib/bot-catalog'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import type * as BotHostsModule from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { matchBotChats, type BotChatSearchResult } from '../../../../shared/bots/bot-chat-search'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import type { BotChatTree } from './use-bot-chat-tree'

const mockState = vi.hoisted(() => ({
  chats: [] as BotChatTreeChat[],
  openBotSession: vi.fn(),
  openBotHomeTab: vi.fn(async (_bot?: Bot) => true)
}))

vi.mock('./use-bot-chat-tree', () => ({
  useBotOwnChatTree: (): BotChatTree => ({
    chats: mockState.chats,
    workspaceChats: {},
    loadMore: vi.fn(),
    state: 'ready',
    refreshFailed: false,
    landed: true,
    changeUnread: false,
    retry: vi.fn()
  }),
  useBotChatTree: (): BotChatTree => ({
    chats: mockState.chats,
    workspaceChats: {},
    loadMore: vi.fn(),
    state: 'ready',
    refreshFailed: false,
    landed: true,
    changeUnread: false,
    retry: vi.fn()
  })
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
import { PelagoDeskSessionPill } from '@/pelago-shell/PelagoDeskTopBarControls'

const HOUR = 60 * 60 * 1000
const NOW = Date.now()
const BOT_FOLDER_ID = 'fw-eng-fold'
const WORKSPACE_ID = folderWorkspaceKey(BOT_FOLDER_ID)
const GROUP_ID = 'grp-fold'

const BOT: Bot = {
  id: 'bot-eng',
  name: 'Engineer',
  hostId: 'local',
  folder: 'engineer',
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
  createdAt: NOW - 10 * 24 * HOUR,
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
    lastActiveAt: NOW - 5 * HOUR,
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

function standardChats(): BotChatTreeChat[] {
  return [
    makeChat('sess-home', 'Home Chat', { origin: 'home', lastActiveAt: NOW - 60_000 }),
    makeChat('sess-submitted', 'Waiting for sign-off', {
      lastActiveAt: NOW - 2 * HOUR,
      finishedTask: { delegationId: 'D-sub', status: 'submitted', finishedAt: NOW - 2 * HOUR }
    }),
    makeChat('sess-fin-older', 'Older accepted drill', {
      lastActiveAt: NOW - 8 * HOUR,
      finishedTask: {
        delegationId: 'D-old',
        status: 'accepted',
        finishedAt: NOW - 6 * HOUR,
        lastSpokenAt: NOW - 8 * HOUR
      }
    }),
    makeChat('sess-fin-newer', 'Newer closed drill', {
      lastActiveAt: NOW - 4 * HOUR,
      finishedTask: {
        delegationId: 'D-new',
        status: 'canceled',
        finishedAt: NOW - 2 * HOUR,
        lastSpokenAt: NOW - 4 * HOUR
      }
    }),
    makeChat('sess-spoken', 'Accepted but boss replied', {
      lastActiveAt: NOW - 30 * 60_000,
      finishedTask: {
        delegationId: 'D-spoken',
        status: 'accepted',
        finishedAt: NOW - 10 * HOUR,
        lastSpokenAt: NOW - 30 * 60_000
      }
    }),
    makeChat('sess-approval', 'Accepted with pending approval', {
      lastActiveAt: NOW - 6 * HOUR,
      finishedTask: {
        delegationId: 'D-app',
        status: 'accepted',
        finishedAt: NOW - 5 * HOUR,
        lastSpokenAt: NOW - 6 * HOUR,
        hasPendingQuestionOrApproval: true
      }
    })
  ]
}

beforeEach(() => {
  mockState.chats = standardChats()
  mockState.openBotSession.mockReset()
  mockState.openBotHomeTab.mockReset()
  seedStore(
    [
      makeTab('tab-home', 'sess-home', 'Home', 0, { isPinned: true }),
      makeTab('tab-sub', 'sess-submitted', 'Waiting for sign-off', 1),
      makeTab('tab-old', 'sess-fin-older', 'Older accepted drill', 2),
      makeTab('tab-new', 'sess-fin-newer', 'Newer closed drill', 3),
      makeTab('tab-spoken', 'sess-spoken', 'Accepted but boss replied', 4),
      makeTab('tab-app', 'sess-approval', 'Accepted with pending approval', 5)
    ],
    'tab-home'
  )
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Finished-task chat folding across UI surfaces', () => {
  it('BotChatsPanel folds finished tasks by default, expands sorted by finishedAt desc, opens on click, and still finds them via search', async () => {
    const { container } = render(
      <div style={{ width: 370 }}>
        <TooltipProvider>
          <BotChatsPanel />
        </TooltipProvider>
      </div>
    )

    // Non-folded chats show in the main list.
    expect(screen.getByText('Waiting for sign-off')).toBeTruthy()
    expect(screen.getByText('Accepted but boss replied')).toBeTruthy()
    expect(screen.getByText('Accepted with pending approval')).toBeTruthy()
    expect(screen.queryByText('Newer closed drill')).toBeNull()
    expect(screen.queryByText('Older accepted drill')).toBeNull()

    const toggle = container.querySelector<HTMLButtonElement>('[data-finished-tasks-toggle]')!
    expect(toggle).not.toBeNull()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toContain('Finished tasks (2)')

    // Expand group: sorted by finishedAt desc (Newer closed drill before Older accepted drill).
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const listId = toggle.getAttribute('aria-controls')!
    const region = document.getElementById(listId)!
    expect(region).not.toBeNull()
    expect(region.getAttribute('role')).toBe('region')
    expect(region.getAttribute('aria-label')).toBe('Finished task chats')
    const itemsText = region.textContent ?? ''
    expect(itemsText.indexOf('Newer closed drill')).toBeLessThan(
      itemsText.indexOf('Older accepted drill')
    )

    // Clicking a folded item opens that chat.
    const openBtn = within(region).getByRole('button', { name: /Newer closed drill/i })
    fireEvent.click(openBtn)
    expect(mockState.openBotSession).toHaveBeenCalledWith(BOT, 'sess-fin-newer')

    // Focus inside the expanded list restores to the toggle button on collapse.
    openBtn.focus()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(toggle)

    // Search still finds folded finished-task chats while the group is collapsed.
    const searchInput = screen.getByLabelText('Search chats and workers')
    fireEvent.change(searchInput, { target: { value: 'Older accepted' } })
    expect(await screen.findByText('Older accepted drill')).toBeTruthy()
  })

  it('BotSidebarChats folds finished tasks into a collapsed accessible group and opens clicked rows', () => {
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
    const { container } = render(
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

    const toggle = container.querySelector<HTMLButtonElement>('[data-bot-sidebar-finished-toggle]')!
    expect(toggle).not.toBeNull()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toContain('Finished tasks (2)')
    expect(screen.queryByText('Newer closed drill')).toBeNull()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const list = container.querySelector<HTMLElement>('[data-bot-sidebar-finished-list]')!
    const rows = [...list.querySelectorAll<HTMLElement>('[data-bot-sidebar-chat]')]
    expect(rows.map((el) => el.getAttribute('data-bot-sidebar-chat'))).toEqual([
      'sess-fin-newer',
      'sess-fin-older'
    ])

    fireEvent.click(rows[0]!)
    expect(mockState.openBotSession).toHaveBeenCalledWith(BOT, 'sess-fin-newer')
  })

  it('PelagoDeskSessionPill excludes folded tabs from its badge count and exposes Finished tasks (N) inside its dropdown', () => {
    const { container } = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <PelagoDeskSessionPill activeBot={BOT} activeGroup={null} worktreeId={WORKSPACE_ID} />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )

    // 6 total tabs minus 2 folded finished-task tabs = 4 visible tabs.
    const countBadge = container.querySelector('[data-pelago-desk-session-count]')
    expect(countBadge?.textContent).toBe('4')

    const pill = container.querySelector<HTMLButtonElement>('[data-pelago-desk-session-pill]')!
    fireEvent.pointerDown(pill)
    fireEvent.click(pill)

    const toggle = document.querySelector<HTMLElement>('[data-pelago-desk-finished-tasks-toggle]')!
    expect(toggle).not.toBeNull()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toContain('Finished tasks (2)')
    expect(document.querySelector('[data-pelago-desk-finished-tasks-list]')).toBeNull()

    // Clicking the toggle expands inline without closing the dropdown menu.
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const list = document.querySelector<HTMLElement>('[data-pelago-desk-finished-tasks-list]')!
    expect(list).not.toBeNull()
    const items = [...list.querySelectorAll<HTMLElement>('[data-pelago-desk-finished-task-item]')]
    expect(items.map((el) => el.getAttribute('data-pelago-desk-finished-task-item'))).toEqual([
      'sess-fin-newer',
      'sess-fin-older'
    ])

    fireEvent.click(items[1]!)
    expect(mockState.openBotSession).toHaveBeenCalledWith(BOT, 'sess-fin-older')
  })

  it('TabBar folds finished-task tabs into the collapsed dropdown while keeping active and pinned tabs visible', () => {
    const tabs = [
      makeTab('tab-home', 'sess-home', 'Home', 0, { isPinned: true }),
      makeTab('tab-sub', 'sess-submitted', 'Waiting for sign-off', 1),
      makeTab('tab-old', 'sess-fin-older', 'Older accepted drill', 2, { isPinned: true }),
      makeTab('tab-new', 'sess-fin-newer', 'Newer closed drill', 3)
    ]
    // Mark tab-old as pinned: it MUST stay in the strip, leaving only tab-new folded.
    seedStore(tabs, 'tab-home')
    const onActivateAgentSession = vi.fn()
    const noop = () => {}

    const renderBar = (activeTabId: string) => (
      <div style={{ width: 370 }} className="@container/tab-strip h-8">
        <TooltipProvider>
          <DndContext>
            <TabBar
              tabs={[]}
              agentSessionTabs={tabs}
              tabBarOrder={tabs.map((t) => t.id)}
              activeTabId={activeTabId}
              activeTabType="agent-session"
              worktreeId={WORKSPACE_ID}
              groupId={GROUP_ID}
              expandedPaneByTabId={{}}
              showAgentLaunchItems={false}
              onActivate={noop}
              onActivateAgentSession={onActivateAgentSession}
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

    const { container, rerender } = render(renderBar('tab-home'))

    // Pinned finished task (tab-old) stays in the strip; unpinned inactive finished task (tab-new) folds.
    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-tab-bar-finished-tasks-trigger]'
    )!
    expect(trigger).not.toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(trigger.textContent).toContain('Finished tasks (1)')

    // Open dropdown and activate the folded tab.
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)
    const item = document.querySelector<HTMLElement>(
      '[data-tab-bar-finished-task-item="sess-fin-newer"]'
    )!
    expect(item).not.toBeNull()
    fireEvent.click(item)
    expect(onActivateAgentSession).toHaveBeenCalledWith('tab-new')

    // Once tab-new becomes the active tab (owner is looking at it), it no longer folds.
    act(() => {
      seedStore(tabs, 'tab-new')
      rerender(renderBar('tab-new'))
    })
    expect(container.querySelector('[data-tab-bar-finished-tasks-trigger]')).toBeNull()
  })
})

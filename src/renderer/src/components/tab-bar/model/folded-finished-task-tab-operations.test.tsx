// @vitest-environment happy-dom

import { DndContext, type DragEndEvent } from '@dnd-kit/core'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import type * as ConfirmationDialogContextModule from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { resolveTabNumberShortcutTarget } from '@/lib/keyboard/tab-number-shortcuts'
import {
  handleSwitchRecentTab,
  handleSwitchTab,
  handleSwitchTabAcrossAllTypes,
  handleSwitchTerminalTab
} from '@/lib/workspace/tabs/ipc-tab-switch'
import { moveActiveTab } from '@/lib/workspace/tabs/workspace-tab-commands'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../../shared/bots/bot-chat-tree'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { BotChatTree } from '../../bots/use-bot-chat-tree'
import { canDropTabIntoPaneBody } from '../../tab-group/drag/tab-drag-data'
import { commitTabDragDrop } from '../../tab-group/drag/tab-drag-drop-commit'
import { useTabGroupCloseScopeCommands } from '../../tab-group/workspace-model/useTabGroupCloseScopeCommands'
import { canMoveTabToNewPaneColumn } from '../pane-actions/tab-move-to-pane-column'
import { buildRecentTabSwitcherModel } from '../recent-switcher/recent-tab-switching'
import {
  clearAllFoldedFinishedTaskTabIdsForTests,
  getFoldedFinishedTaskTabIds
} from './folded-finished-task-tabs-registry'

const mockState = vi.hoisted(() => ({
  chats: [] as BotChatTreeChat[],
  confirmMock: vi.fn(async () => true)
}))

vi.mock('../../bots/use-bot-chat-tree', () => ({
  useBotOwnChatTree: (): BotChatTree => ({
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

vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', async (importOriginal) => {
  const actual = await importOriginal<typeof ConfirmationDialogContextModule>()
  return {
    ...actual,
    useConfirmationDialog: () => mockState.confirmMock
  }
})

import TabBar from '../TabBar'

const HOUR = 60 * 60 * 1000
const NOW = Date.now()
const BOT_FOLDER_ID = 'fw-eng-tab-ops'
const WORKSPACE_ID = folderWorkspaceKey(BOT_FOLDER_ID)
const GROUP_ID = 'grp-tab-ops'

const BOT: Bot = {
  id: 'bot-tab-ops',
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

function seedGroup(
  tabs: (Tab & { contentType: 'agent-session' })[],
  activeTabId: string,
  recentTabIds: string[] = []
) {
  publishBots([BOT], { threadReplies: false, webhooks: false })
  useAppStore.setState({
    activeView: 'terminal',
    activeWorktreeId: WORKSPACE_ID,
    activeWorkspaceKey: WORKSPACE_ID,
    activeTabId,
    activeTabType: 'agent-session',
    workspaceSessionReady: true,
    activeGroupIdByWorktree: { [WORKSPACE_ID]: GROUP_ID },
    groupsByWorktree: {
      [WORKSPACE_ID]: [
        {
          id: GROUP_ID,
          worktreeId: WORKSPACE_ID,
          activeTabId,
          tabOrder: tabs.map((t) => t.id),
          recentTabIds
        }
      ]
    },
    unifiedTabsByWorktree: { [WORKSPACE_ID]: tabs }
  })
}

function mountTabBar(
  tabs: (Tab & { contentType: 'agent-session' })[],
  activeTabId: string
) {
  const noop = () => {}
  return render(
    <ConfirmationDialogProvider>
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
    </ConfirmationDialogProvider>
  )
}

function sampleTabsAndChats() {
  const tabs = [
    makeTab('tab-home', 'sess-home', 'Home', 0, { isPinned: true }),
    makeTab('tab-fin-1', 'sess-fin-1', 'Finished 1', 1),
    makeTab('tab-side-a', 'sess-side-a', 'Side A', 2),
    makeTab('tab-fin-2', 'sess-fin-2', 'Finished 2', 3),
    makeTab('tab-side-b', 'sess-side-b', 'Side B', 4),
    makeTab('tab-fin-3', 'sess-fin-3', 'Finished 3', 5)
  ]
  const chats = [
    makeChat('sess-home', 'Home Chat', { origin: 'home', lastActiveAt: NOW - 60_000 }),
    makeChat('sess-fin-1', 'Finished 1', {
      lastActiveAt: NOW - 8 * HOUR,
      finishedTask: {
        delegationId: 'D-1',
        status: 'accepted',
        finishedAt: NOW - 7 * HOUR,
        lastSpokenAt: NOW - 8 * HOUR
      }
    }),
    makeChat('sess-side-a', 'Side A', { lastActiveAt: NOW - 2 * HOUR }),
    makeChat('sess-fin-2', 'Finished 2', {
      lastActiveAt: NOW - 6 * HOUR,
      finishedTask: {
        delegationId: 'D-2',
        status: 'canceled',
        finishedAt: NOW - 5 * HOUR,
        lastSpokenAt: NOW - 6 * HOUR
      }
    }),
    makeChat('sess-side-b', 'Side B', { lastActiveAt: NOW - HOUR }),
    makeChat('sess-fin-3', 'Finished 3', {
      lastActiveAt: NOW - 4 * HOUR,
      finishedTask: {
        delegationId: 'D-3',
        status: 'accepted',
        finishedAt: NOW - 3 * HOUR,
        lastSpokenAt: NOW - 4 * HOUR
      }
    })
  ]
  return { tabs, chats }
}

beforeEach(() => {
  mockState.confirmMock.mockReset()
  mockState.confirmMock.mockResolvedValue(true)
  clearAllFoldedFinishedTaskTabIdsForTests()
})

afterEach(() => {
  cleanup()
  clearAllFoldedFinishedTaskTabIdsForTests()
  vi.clearAllMocks()
})

describe('Folded finished-task tabs behave as non-existent across top tab bar operations', () => {
  it('closeOthers, closeToRight, and closeToLeft only operate on and confirm visible tabs', async () => {
    const { tabs, chats } = sampleTabsAndChats()
    mockState.chats = chats
    seedGroup(tabs, 'tab-home')
    mountTabBar(tabs, 'tab-home')

    // Single shared source published directly by TabBar.
    expect([...getFoldedFinishedTaskTabIds(WORKSPACE_ID, GROUP_ID)].sort()).toEqual([
      'tab-fin-1',
      'tab-fin-2',
      'tab-fin-3'
    ])

    const closeMany = vi.fn()
    const wrapper = ({ children }: { children: ReactNode }) => (
      <ConfirmationDialogProvider>{children}</ConfirmationDialogProvider>
    )
    const { result } = renderHook(
      () =>
        useTabGroupCloseScopeCommands({
          groupId: GROUP_ID,
          worktreeId: WORKSPACE_ID,
          closeItem: vi.fn(),
          closeMany
        }),
      { wrapper }
    )

    // Close Others on Side A: only Side B is visible & unpinned (never fin-1/2/3).
    await act(async () => {
      result.current.closeOthers('tab-side-a')
    })
    expect(mockState.confirmMock).toHaveBeenCalledTimes(1)
    expect(closeMany).toHaveBeenLastCalledWith(['tab-side-b'])

    // Close to Right on Side A: only Side B is visibly to the right.
    closeMany.mockClear()
    mockState.confirmMock.mockClear()
    await act(async () => {
      result.current.closeToRight('tab-side-a')
    })
    expect(mockState.confirmMock).toHaveBeenCalledTimes(1)
    expect(closeMany).toHaveBeenLastCalledWith(['tab-side-b'])

    // Close to Left on Side A: only pinned Home and folded fin-1 are left -> nothing closable, no confirm prompt.
    closeMany.mockClear()
    mockState.confirmMock.mockClear()
    await act(async () => {
      result.current.closeToLeft('tab-side-a')
    })
    expect(mockState.confirmMock).not.toHaveBeenCalled()
    expect(closeMany).not.toHaveBeenCalled()

    // Close to Right on Side B: only folded fin-3 is to the right -> nothing closable, no confirm prompt.
    await act(async () => {
      result.current.closeToRight('tab-side-b')
    })
    expect(mockState.confirmMock).not.toHaveBeenCalled()
    expect(closeMany).not.toHaveBeenCalled()
  })

  it('context menu close-others disabled state, right-edge border, and split availability follow visible tabs only', { timeout: 20_000 }, async () => {
    const tabs = [
      makeTab('tab-home', 'sess-home', 'Home', 0, { isPinned: true }),
      makeTab('tab-side-a', 'sess-side-a', 'Side A', 1),
      makeTab('tab-fin-1', 'sess-fin-1', 'Finished 1', 2),
      makeTab('tab-fin-2', 'sess-fin-2', 'Finished 2', 3)
    ]
    mockState.chats = [
      makeChat('sess-home', 'Home Chat', { origin: 'home', lastActiveAt: NOW - 60_000 }),
      makeChat('sess-side-a', 'Side A', { lastActiveAt: NOW - 2 * HOUR }),
      makeChat('sess-fin-1', 'Finished 1', {
        lastActiveAt: NOW - 6 * HOUR,
        finishedTask: {
          delegationId: 'D-1',
          status: 'accepted',
          finishedAt: NOW - 5 * HOUR,
          lastSpokenAt: NOW - 6 * HOUR
        }
      }),
      makeChat('sess-fin-2', 'Finished 2', {
        lastActiveAt: NOW - 4 * HOUR,
        finishedTask: {
          delegationId: 'D-2',
          status: 'canceled',
          finishedAt: NOW - 3 * HOUR,
          lastSpokenAt: NOW - 4 * HOUR
        }
      })
    ]
    seedGroup(tabs, 'tab-home')
    const { container, unmount } = mountTabBar(tabs, 'tab-home')

    // Side A is the rightmost visible tab (fin-1/fin-2 are folded), so it has no right border and Close Others is disabled.
    const sideATab = container.querySelector<HTMLElement>('[data-tab-id="tab-side-a"]')!
    expect(sideATab).not.toBeNull()
    expect(sideATab.className).toContain('border-r-transparent')

    fireEvent.contextMenu(sideATab)
    // The menu loads on its first opening, which takes longer than the default second on a busy machine.
    const closeOthersItem = await screen.findByRole(
      'menuitem',
      { name: /Close Others/i },
      { timeout: 10_000 }
    )
    expect(closeOthersItem.getAttribute('aria-disabled')).toBe('true')
    unmount()

    // When only Home is visible (fin-1/fin-2 folded), Move Tab to Split and drop-into-own-pane are disabled.
    const onlyHomeTabs = [
      makeTab('tab-home', 'sess-home', 'Home', 0, { isPinned: true }),
      makeTab('tab-fin-1', 'sess-fin-1', 'Finished 1', 1),
      makeTab('tab-fin-2', 'sess-fin-2', 'Finished 2', 2)
    ]
    seedGroup(onlyHomeTabs, 'tab-home')
    mountTabBar(onlyHomeTabs, 'tab-home')
    expect(canMoveTabToNewPaneColumn('tab-home', GROUP_ID)).toBe(false)
    expect(
      canDropTabIntoPaneBody({
        activeDrag: {
          kind: 'tab',
          worktreeId: WORKSPACE_ID,
          groupId: GROUP_ID,
          unifiedTabId: 'tab-home',
          visibleTabId: 'tab-home',
          tabType: 'agent-session',
          label: 'Home'
        },
        groupsByWorktree: useAppStore.getState().groupsByWorktree,
        overGroupId: GROUP_ID,
        worktreeId: WORKSPACE_ID
      })
    ).toBe(false)
  })

  it('keyboard next/previous tab, recent Ctrl+Tab, number shortcuts, and keyboard move skip folded tabs', () => {
    const { tabs, chats } = sampleTabsAndChats()
    mockState.chats = chats
    seedGroup(tabs, 'tab-home', ['tab-side-b', 'tab-fin-1', 'tab-home'])
    mountTabBar(tabs, 'tab-home')

    const homeBot = (): { chatSessionId: string } => ({ chatSessionId: 'sess-home' })
    expect(resolveTabNumberShortcutTarget(useAppStore.getState(), 0, homeBot)?.id).toBe('tab-home')
    expect(resolveTabNumberShortcutTarget(useAppStore.getState(), 1, homeBot)?.id).toBe(
      'tab-side-a'
    )
    expect(resolveTabNumberShortcutTarget(useAppStore.getState(), 2, homeBot)?.id).toBe(
      'tab-side-b'
    )
    expect(resolveTabNumberShortcutTarget(useAppStore.getState(), 3, homeBot)).toBeNull()

    // Next/prev across all types skips fin-1, fin-2, fin-3.
    expect(handleSwitchTabAcrossAllTypes(1)).toBe(true)
    expect(useAppStore.getState().groupsByWorktree[WORKSPACE_ID]?.[0]?.activeTabId).toBe(
      'tab-side-a'
    )
    expect(handleSwitchTabAcrossAllTypes(1)).toBe(true)
    expect(useAppStore.getState().groupsByWorktree[WORKSPACE_ID]?.[0]?.activeTabId).toBe(
      'tab-side-b'
    )
    expect(handleSwitchTabAcrossAllTypes(-1)).toBe(true)
    expect(useAppStore.getState().groupsByWorktree[WORKSPACE_ID]?.[0]?.activeTabId).toBe(
      'tab-side-a'
    )

    // Same-type and terminal/chat cycle also skip folded tabs.
    expect(handleSwitchTab(-1)).toBe(true)
    expect(useAppStore.getState().groupsByWorktree[WORKSPACE_ID]?.[0]?.activeTabId).toBe('tab-home')
    expect(handleSwitchTerminalTab(1)).toBe(true)
    expect(useAppStore.getState().groupsByWorktree[WORKSPACE_ID]?.[0]?.activeTabId).toBe(
      'tab-side-a'
    )

    // Recent tab switcher and Ctrl+Tab skip folded fin-1 even when it is in recentTabIds.
    const switcher = buildRecentTabSwitcherModel(useAppStore.getState(), WORKSPACE_ID, 'mru')
    expect(switcher?.items.map((item) => item.tabId)).not.toContain('tab-fin-1')
    expect(switcher?.items.map((item) => item.tabId)).not.toContain('tab-fin-2')
    expect(switcher?.items.map((item) => item.tabId)).not.toContain('tab-fin-3')

    seedGroup(tabs, 'tab-home', ['tab-side-b', 'tab-fin-1', 'tab-home'])
    expect(handleSwitchRecentTab()).toBe(true)
    expect(useAppStore.getState().groupsByWorktree[WORKSPACE_ID]?.[0]?.activeTabId).toBe(
      'tab-side-b'
    )

    // Keyboard move steps Side A right past Side B without losing folded tabs.
    seedGroup(tabs, 'tab-side-a')
    expect(moveActiveTab(WORKSPACE_ID, 1)).toBe(true)
    const afterMove = useAppStore.getState().groupsByWorktree[WORKSPACE_ID]?.[0]?.tabOrder ?? []
    expect(afterMove.filter((id) => !id.startsWith('tab-fin-'))).toEqual([
      'tab-home',
      'tab-side-b',
      'tab-side-a'
    ])
    expect(afterMove.filter((id) => id.startsWith('tab-fin-'))).toEqual([
      'tab-fin-1',
      'tab-fin-2',
      'tab-fin-3'
    ])
  })

  it('drag-and-drop reorder preserves all folded tabs in their exact relative order', () => {
    const { tabs, chats } = sampleTabsAndChats()
    mockState.chats = chats
    seedGroup(tabs, 'tab-home')
    mountTabBar(tabs, 'tab-home')

    const makeDragEvent = (
      activeId: string,
      overId: string,
      pointerX: number,
      overRect: { left: number; width: number }
    ): DragEndEvent =>
      ({
        active: {
          id: activeId,
          data: {
            current: {
              kind: 'tab',
              worktreeId: WORKSPACE_ID,
              groupId: GROUP_ID,
              unifiedTabId: activeId,
              visibleTabId: activeId,
              tabType: 'agent-session',
              label: activeId
            }
          },
          rect: { current: { initial: null, translated: { left: pointerX, width: 20 } } }
        },
        over: {
          id: overId,
          data: {
            current: {
              kind: 'tab',
              worktreeId: WORKSPACE_ID,
              groupId: GROUP_ID,
              unifiedTabId: overId,
              visibleTabId: overId,
              tabType: 'agent-session',
              label: overId
            }
          },
          rect: { left: overRect.left, top: 0, width: overRect.width, height: 32, right: overRect.left + overRect.width, bottom: 32 }
        },
        delta: { x: 0, y: 0 },
        activatorEvent: new PointerEvent('pointerdown', { clientX: pointerX, clientY: 16 }),
        collisions: null
      }) as unknown as DragEndEvent

    // Drag Side B onto the left half of Side A (left=100, width=100, pointer at 110).
    commitTabDragDrop({
      event: makeDragEvent('tab-side-b', 'tab-side-a', 110, { left: 100, width: 100 }),
      worktreeId: WORKSPACE_ID,
      dragGeometryRef: { current: null },
      dropUnifiedTab: useAppStore.getState().dropUnifiedTab,
      finishDrag: vi.fn()
    })

    const reordered = useAppStore.getState().groupsByWorktree[WORKSPACE_ID]?.[0]?.tabOrder ?? []
    expect(reordered.filter((id) => !id.startsWith('tab-fin-'))).toEqual([
      'tab-home',
      'tab-side-b',
      'tab-side-a'
    ])
    expect(reordered.filter((id) => id.startsWith('tab-fin-'))).toEqual([
      'tab-fin-1',
      'tab-fin-2',
      'tab-fin-3'
    ])
    expect(reordered).toHaveLength(tabs.length)

    // Dropping Side B on the left of Side A again is a visible no-op and does not displace folded tabs.
    const beforeNoOp = [...reordered]
    commitTabDragDrop({
      event: makeDragEvent('tab-side-b', 'tab-side-a', 110, { left: 100, width: 100 }),
      worktreeId: WORKSPACE_ID,
      dragGeometryRef: { current: null },
      dropUnifiedTab: useAppStore.getState().dropUnifiedTab,
      finishDrag: vi.fn()
    })
    expect(useAppStore.getState().groupsByWorktree[WORKSPACE_ID]?.[0]?.tabOrder).toEqual(beforeNoOp)
  })
})

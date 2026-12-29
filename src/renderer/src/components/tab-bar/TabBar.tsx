import React, { useCallback, useMemo } from 'react'
import { useTabStripOverflowNavigation } from './strip/tab-strip-overflow-navigation'
import { useTabStripDragScrollHandlers } from './strip/tab-strip-drag-scroll'
import type { TabBarProps } from './tab-bar-props'
import type { TabBarItem } from './model/tab-bar-item-model'
import { useTabBarRuntimeModel } from './model/use-tab-bar-runtime-model'
import { useTabBarCreateMenuShell } from './create-menu/use-tab-bar-create-menu-shell'
import { useTabBarItemProjection } from './model/use-tab-bar-item-projection'
import { renderTabBarSurface } from './strip/tab-bar-surface'
import { useTabBarItemActions } from './model/use-tab-bar-item-actions'
import { useActiveClientHostedBrowserRowId } from '@/runtime/browser/client-hosting/client-hosted-browser-row-state'
import { useEditorGroupFileDropOwner } from '../editor/file-drop/use-editor-group-file-drop-owner'
import {
  findBotByWorkspace,
  useBotGroupForWorkspace,
  useHostlessChatsAreLocal
} from '../bots/bot-workspace'
import { homeBotLookupFor } from '../bots/bot-home-tab-order'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { useTranslate } from '@/i18n/use-translate'
import { useTabStripScrollMemory } from './strip/tab-strip-scroll-memory'
import type { ClientHostedBrowserRow } from '../../../../shared/browser/client-hosting/client-hosted-browser-rows'
import { buildTabDropIndicators } from './model/tab-bar-item-model'
import {
  findPinnedHomeTabId,
  stripSortableIdsWithoutPinnedHome,
  withPinnedHomeFirst
} from './model/pinned-home-tab'
import { resolveRenderedTabStrip } from './strip/rendered-tab-strip'
import type { TabPinOptions } from '@/store/slices/tabs/tabs-slice-contract'
import { useBotOwnChatTree } from '../bots/use-bot-chat-tree'
import { openBotSession } from '../bots/bot-session-open'
import {
  indexChatsBySessionId,
  useFinishedTaskFoldContext
} from '../bots/use-finished-task-chats'
import { shouldFoldFinishedTaskChat } from '../../../../shared/bots/bot-finished-task-chats'
import type { FoldedFinishedTaskTabEntry } from './FinishedTaskTabsDropdown'

const EMPTY_ROWS: readonly ClientHostedBrowserRow[] = []
const itemIdOf = (item: TabBarItem): string => item.id
const idOf = (id: string): string => id

type TabBarSurfaceRef = (node: HTMLDivElement | null) => void

// Why: a hook result stays referentially stable under React Compiler; an inline ref is rebuilt
// every render, detaching the file-drop owner and cancelling the pending menu focus handoff.
function useTabBarSurfaceRef(
  clearPendingNewTabMenuFocusOnUnmount: TabBarSurfaceRef,
  attachFileDropOwner: (node: HTMLElement | null) => void
): TabBarSurfaceRef {
  return useCallback(
    (node: HTMLDivElement | null) => {
      clearPendingNewTabMenuFocusOnUnmount(node)
      attachFileDropOwner(node)
    },
    [attachFileDropOwner, clearPendingNewTabMenuFocusOnUnmount]
  )
}

function TabBarInner(props: TabBarProps): React.JSX.Element {
  const t = useTranslate()
  const { worktreeId, groupId, onPinFile } = props
  const runtime = useTabBarRuntimeModel({ worktreeId, groupId })
  const botGroup = useBotGroupForWorkspace(worktreeId)
  const createMenu = useTabBarCreateMenuShell()
  const projectedItems = useTabBarItemProjection({
    props,
    resolvedGroupId: runtime.resolvedGroupId,
    unifiedTabs: runtime.unifiedTabs,
    unifiedTabByVisibleId: runtime.unifiedTabByVisibleId,
    generatedTabTitlesEnabled: runtime.generatedTabTitlesEnabled,
    statusByRelativePath: runtime.statusByRelativePath
  })
  const botsEnabled = useBotsEnabled()
  const bots = useBots(botsEnabled && parseWorkspaceKey(worktreeId)?.type === 'folder')
  // One catalog subscription: the page's bot (as useBotForWorkspace finds it) and each chat's Home lookup.
  const bot = findBotByWorkspace(bots, worktreeId)
  // Each chat asks for the bot on its own host, as its row does, so a mixed-host group never borrows another's Home.
  // Null on a strip no bot calls home (any Git worktree, bots off), which then skips the walk over its tabs.
  // A tab saved without a host joins the lookup only once this app's records own the workspace.
  const hostlessLocal = useHostlessChatsAreLocal(bots, worktreeId)
  const homeBotFor = useMemo(
    () => homeBotLookupFor(bots, worktreeId, () => hostlessLocal),
    [bots, worktreeId, hostlessLocal]
  )
  const pinnedHomeId = useMemo(
    () => findPinnedHomeTabId(projectedItems.orderedItems, homeBotFor),
    [projectedItems.orderedItems, homeBotFor]
  )
  const botChatTree = useBotOwnChatTree(bot)
  const activeTabEntityId = useMemo(() => {
    const activeItem = projectedItems.orderedItems.find(
      (item) => item.id === projectedItems.activeVisibleTabId
    )
    return activeItem?.type === 'agent-session' ? activeItem.data.entityId : null
  }, [projectedItems.orderedItems, projectedItems.activeVisibleTabId])
  const extraActiveSessionIds = useMemo(
    () => (activeTabEntityId ? [activeTabEntityId] : []),
    [activeTabEntityId]
  )
  const foldCtx = useFinishedTaskFoldContext(bot, botChatTree.chats, {
    alwaysTrackWorkspaceActiveTabs: true,
    extraActiveSessionIds
  })
  const { visibleOrderedItems, foldedFinishedTasks } = useMemo(() => {
    if (!bot || botChatTree.chats.length === 0) {
      return {
        visibleOrderedItems: projectedItems.orderedItems,
        foldedFinishedTasks: [] as FoldedFinishedTaskTabEntry[]
      }
    }
    const chatBySessionId = indexChatsBySessionId(botChatTree.chats)
    const visible: TabBarItem[] = []
    const foldedByChatId = new Map<string, FoldedFinishedTaskTabEntry>()
    const visibleChatIds = new Set<string>()
    for (const item of projectedItems.orderedItems) {
      if (
        item.type !== 'agent-session' ||
        item.id === pinnedHomeId ||
        item.isPinned ||
        item.id === projectedItems.activeVisibleTabId
      ) {
        visible.push(item)
        if (item.type === 'agent-session') {
          const matched = chatBySessionId.get(item.data.entityId)
          visibleChatIds.add(matched?.chatId ?? item.data.entityId)
        }
        continue
      }
      const chat = chatBySessionId.get(item.data.entityId)
      if (chat && shouldFoldFinishedTaskChat({ ...chat, isPinned: item.isPinned }, foldCtx)) {
        foldedByChatId.set(chat.chatId, {
          chatId: chat.chatId,
          title: item.data.customLabel?.trim() || chat.title || item.data.label,
          finishedAt: chat.finishedTask!.finishedAt,
          lastActiveAt: chat.lastActiveAt,
          unifiedTabId: item.unifiedTabId,
          visibleTabId: item.id
        })
      } else {
        visible.push(item)
        visibleChatIds.add(chat?.chatId ?? item.data.entityId)
      }
    }
    for (const chat of botChatTree.chats) {
      if (
        !chat.closed &&
        !visibleChatIds.has(chat.chatId) &&
        !foldedByChatId.has(chat.chatId) &&
        shouldFoldFinishedTaskChat(chat, foldCtx)
      ) {
        foldedByChatId.set(chat.chatId, {
          chatId: chat.chatId,
          title: chat.title,
          finishedAt: chat.finishedTask!.finishedAt,
          lastActiveAt: chat.lastActiveAt
        })
      }
    }
    const entries = [...foldedByChatId.values()].sort(
      (a, b) =>
        b.finishedAt - a.finishedAt ||
        b.lastActiveAt - a.lastActiveAt ||
        (a.chatId < b.chatId ? -1 : a.chatId > b.chatId ? 1 : 0)
    )
    return { visibleOrderedItems: visible, foldedFinishedTasks: entries }
  }, [
    bot,
    botChatTree.chats,
    projectedItems.orderedItems,
    projectedItems.activeVisibleTabId,
    pinnedHomeId,
    foldCtx
  ])
  const visibleSortableIds = useMemo(
    () =>
      foldedFinishedTasks.length === 0
        ? projectedItems.sortableIds
        : visibleOrderedItems.map((item) => item.id),
    [foldedFinishedTasks.length, projectedItems.sortableIds, visibleOrderedItems]
  )
  // Why memoized: dnd-kit re-renders every tab in a context whose items array changes identity.
  const orderedItems = useMemo(
    () => withPinnedHomeFirst(visibleOrderedItems, pinnedHomeId, itemIdOf),
    [visibleOrderedItems, pinnedHomeId]
  )
  const sortableIds = useMemo(
    () => withPinnedHomeFirst(visibleSortableIds, pinnedHomeId, idOf),
    [visibleSortableIds, pinnedHomeId]
  )
  const reorderedDropIndicators = useMemo(
    () =>
      orderedItems === projectedItems.orderedItems
        ? null
        : buildTabDropIndicators(orderedItems, projectedItems.hoveredInsertion),
    [orderedItems, projectedItems.orderedItems, projectedItems.hoveredInsertion]
  )
  const itemProjection = {
    ...projectedItems,
    orderedItems,
    sortableIds,
    dropIndicatorByVisibleId: reorderedDropIndicators ?? projectedItems.dropIndicatorByVisibleId
  }
  const onSelectFinishedTask = useCallback(
    (entry: FoldedFinishedTaskTabEntry) => {
      if (entry.unifiedTabId && props.onActivateAgentSession) {
        props.onActivateAgentSession(entry.unifiedTabId)
        return
      }
      if (entry.visibleTabId) {
        props.onActivate(entry.visibleTabId)
        return
      }
      if (bot) {
        openBotSession(bot, entry.chatId)
      }
    },
    [bot, props]
  )
  const pinnedSortableIds = useMemo(() => (pinnedHomeId ? [pinnedHomeId] : []), [pinnedHomeId])
  const stripSortableIds = useMemo(
    () => stripSortableIdsWithoutPinnedHome(sortableIds, pinnedHomeId),
    [sortableIds, pinnedHomeId]
  )
  const togglePinned = (item: TabBarItem, opts?: TabPinOptions): void => {
    // pinTab/unpinTab mirror the change to the host for remote-server tabs.
    if (item.isPinned) {
      runtime.unpinTab(item.unifiedTabId, opts)
      return
    }
    if (item.type === 'editor' && onPinFile && !opts?.layoutOwnerHandled) {
      onPinFile(item.data.id, item.unifiedTabId)
      return
    }
    runtime.pinTab(item.unifiedTabId, opts)
  }
  const itemActions = useTabBarItemActions({
    props,
    togglePinned,
    toggleTabViewMode: runtime.toggleTabViewMode
  })
  // Read here, not just where the rows render: the real tabs have to know when a row took over.
  const activeClientHostedBrowserRowId = useActiveClientHostedBrowserRowId({
    worktreeId,
    groupId: runtime.resolvedGroupId,
    groupActiveTabId: props.groupActiveTabId ?? null
  })
  const clientHostedBrowserRows = props.clientHostedBrowserRows ?? EMPTY_ROWS
  const slotIds = useMemo(
    () => [...stripSortableIds, ...clientHostedBrowserRows.map((row) => row.browserPageId)],
    [clientHostedBrowserRows, stripSortableIds]
  )
  // Why memoized: the key spans every tab, and a windowed strip re-renders as it scrolls.
  const stripLayoutKey = useMemo(
    () =>
      [
        itemProjection.tabStripLayoutKey,
        ...clientHostedBrowserRows.map((row) => row.browserPageId)
      ].join('|'),
    [clientHostedBrowserRows, itemProjection.tabStripLayoutKey]
  )
  const tabStripNavigation = useTabStripOverflowNavigation({
    activeVisibleTabId: itemProjection.activeVisibleTabId,
    activeDockSlotId: activeClientHostedBrowserRowId ?? itemProjection.activeVisibleTabId,
    isFocused: props.isFocused,
    layoutKey: stripLayoutKey,
    slotIds,
    worktreeId
  })
  useTabStripScrollMemory(
    groupId,
    worktreeId,
    tabStripNavigation.tabStripRef,
    itemProjection.activeVisibleTabId
  )
  const attachFileDropOwner = useEditorGroupFileDropOwner({ worktreeId, groupId })
  const { clearPendingNewTabMenuFocusOnUnmount } = createMenu
  const surfaceRef = useTabBarSurfaceRef(clearPendingNewTabMenuFocusOnUnmount, attachFileDropOwner)
  const tabStripDragScroll = useTabStripDragScrollHandlers(tabStripNavigation.scrollTabStrip, {
    start: tabStripNavigation.tabStripOverflowState.canScrollStart,
    end: tabStripNavigation.tabStripOverflowState.canScrollEnd
  })

  return renderTabBarSurface(
    {
      props,
      runtime,
      createMenu,
      itemProjection,
      strip: resolveRenderedTabStrip({
        itemProjection,
        pinnedSortableIds,
        stripSortableIds,
        clientHostedBrowserRows
      }),
      tabStripNavigation,
      tabStripDragScroll,
      activeClientHostedBrowserRowId,
      itemActions,
      surfaceRef,
      bot,
      botGroup,
      foldedFinishedTasks,
      onSelectFinishedTask
    },
    t
  )
}

export default React.memo(TabBarInner)

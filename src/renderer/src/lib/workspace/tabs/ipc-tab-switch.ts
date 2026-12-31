import { useAppStore } from '../../../store/index'
import { getActiveTabNavOrder } from '@/lib/workspace/tabs/order/group-tab-order'
import {
  getActiveEntityIdForTabType,
  getNextTerminalCycleTab,
  isTerminalCycleType,
  getNextTabAcrossAllTypes,
  getNextTabWithinActiveType,
  getPreviousRecentTab,
  type TypeCyclableTab
} from '@/lib/workspace/tabs/tab-type-cycle'
import { activateCycledTabOnOwner } from '@/lib/workspace/tabs/cycled-tab-owner-activation'
import { cancelPendingBotThreadOpen } from '@/lib/agent-session/open/bot-thread-open-lifecycle'
import { cancelPendingChatOpen } from '@/lib/agent-session/open/chat-open-intent'
import { trySwitchPelagoIdeDedicatedEditorTab } from '@/pelago-shell/pelago-ide-editor-continuity'
import {
  trySwitchPelagoIdeAcrossAllTypes,
  trySwitchRecentPelagoIdeDedicatedEditorTab
} from '@/pelago-shell/pelago-ide-tab-cycle'
import {
  getWorktreeTerminalTabOrder,
  shouldUseWorktreeTerminalFallback
} from './worktree-terminal-tab-fallback'

type AppStoreState = ReturnType<typeof useAppStore.getState>

type CycleContext = {
  store: AppStoreState
  worktreeId: string
  allTabIds: TypeCyclableTab[]
  groupTabIdInNav: string | null
}

/** Resolve active workspace/nav for either cycle action; null means nothing to cycle. */
function resolveCycleContext(): CycleContext | null {
  const store = useAppStore.getState()
  const worktreeId = store.activeWorktreeId
  if (!worktreeId) {
    return null
  }
  // Cycle the visible group’s order so keyboard navigation follows dragged tabs.
  const allTabIds = getActiveTabNavOrder(store, worktreeId)
  if (allTabIds.length <= 1) {
    return null
  }
  const activeGroupId = store.activeGroupIdByWorktree[worktreeId]
  const group = activeGroupId
    ? (store.groupsByWorktree[worktreeId] ?? []).find((candidate) => candidate.id === activeGroupId)
    : undefined
  // Prefer exact unified tab IDs for split copies; fall back to backing IDs only without a valid group selection, keeping ID domains separate.
  const groupTabIdInNav =
    group?.activeTabId && allTabIds.some((entry) => entry.tabId === group.activeTabId)
      ? group.activeTabId
      : null
  return { store, worktreeId, allTabIds, groupTabIdInNav }
}

/** Activate by unified tab ID after file/browser updates so duplicate entities focus the correct split instance. */
export function activateCyclableTab(store: AppStoreState, next: TypeCyclableTab): void {
  cancelPendingBotThreadOpen()
  cancelPendingChatOpen()
  const worktreeId = store.activeWorktreeId
  if (next.type === 'terminal') {
    store.setActiveTab(next.id)
    // Legacy terminal entity activation can choose another split copy; finish with exact unified ID.
    if (next.tabId) {
      store.activateTab?.(next.tabId)
    }
    store.setActiveTabType('terminal', worktreeId)
  } else if (next.type === 'browser') {
    store.setActiveBrowserTab(next.id)
    if (next.tabId) {
      store.activateTab?.(next.tabId)
    }
    store.setActiveTabType('browser', worktreeId)
  } else if (next.type === 'simulator') {
    store.setActiveTab(next.tabId ?? next.id)
    if (next.tabId) {
      store.activateTab?.(next.tabId)
    }
    store.setActiveTabType('simulator', worktreeId)
  } else if (next.type === 'agent-session') {
    if (next.tabId) {
      store.activateTab?.(next.tabId)
    }
    store.setActiveTabType('agent-session', worktreeId)
  } else {
    // setActiveFile selects the entity; activateTab disambiguates its split copy.
    store.setActiveFile(next.id)
    if (next.tabId) {
      store.activateTab?.(next.tabId)
    }
    store.setActiveTabType('editor', worktreeId)
  }
  activateCycledTabOnOwner(worktreeId, next)
}

function switchTabInDirection(
  direction: number,
  picker: typeof getNextTabWithinActiveType
): boolean {
  const state = useAppStore.getState()
  if (trySwitchPelagoIdeDedicatedEditorTab(state, direction)) {
    return true
  }
  const ctx = resolveCycleContext()
  if (!ctx) {
    return trySwitchPelagoIdeDedicatedEditorTab(state, direction, {
      fallbackWhenUnifiedCannotCycle: true
    })
  }
  const { store, allTabIds, groupTabIdInNav } = ctx
  const next = picker({
    tabs: allTabIds,
    activeTabType: store.activeTabType,
    activeTabId: store.activeTabId,
    activeFileId: store.activeFileId,
    activeBrowserTabId: store.activeBrowserTabId,
    activeGroupTabId: groupTabIdInNav,
    direction
  })
  if (!next) {
    return trySwitchPelagoIdeDedicatedEditorTab(store, direction, {
      fallbackWhenUnifiedCannotCycle: true
    })
  }
  activateCyclableTab(store, next)
  return true
}

/** Cycle the current type. Fresh installs use Cmd/Ctrl+Alt+[ / ]; migrated bindings may retain the inverse and remain rebindable. */
export function handleSwitchTab(direction: number): boolean {
  return switchTabInDirection(direction, getNextTabWithinActiveType)
}

/** Cycle all visible types. Fresh installs use Cmd/Ctrl+Shift+[ / ]; migrated bindings may retain the inverse and remain rebindable. */
export function handleSwitchTabAcrossAllTypes(direction: number): boolean {
  const state = useAppStore.getState()
  if (trySwitchPelagoIdeAcrossAllTypes(state, direction, activateCyclableTab)) {
    return true
  }
  return switchTabInDirection(direction, getNextTabAcrossAllTypes)
}

/** Ctrl+Tab quick-toggles MRU across visible types in the active group. */
export function handleSwitchRecentTab(): boolean {
  const state = useAppStore.getState()
  if (trySwitchRecentPelagoIdeDedicatedEditorTab(state)) {
    return true
  }
  const ctx = resolveCycleContext()
  if (!ctx) {
    return trySwitchRecentPelagoIdeDedicatedEditorTab(state, {
      fallbackWhenUnifiedCannotCycle: true
    })
  }
  const { store, worktreeId, allTabIds, groupTabIdInNav } = ctx
  const groupId = store.activeGroupIdByWorktree[worktreeId]
  const group = groupId
    ? (store.groupsByWorktree[worktreeId] ?? []).find((candidate) => candidate.id === groupId)
    : undefined
  const next = getPreviousRecentTab(allTabIds, group?.recentTabIds, groupTabIdInNav)
  if (!next) {
    return trySwitchRecentPelagoIdeDedicatedEditorTab(store, {
      fallbackWhenUnifiedCannotCycle: true
    })
  }

  activateCyclableTab(store, next)
  return true
}

/** Ctrl+PageUp/PageDown cycle terminals and native chats in visible order. */
export function handleSwitchTerminalTab(direction: number): boolean {
  const store = useAppStore.getState()
  const worktreeId = store.activeWorktreeId
  if (!worktreeId) {
    return false
  }
  // Keep terminal hydration detection separate: native chats are self-backed.
  const activeGroupNavTabs = getActiveTabNavOrder(store, worktreeId)
  const activeGroupTerminalTabs = activeGroupNavTabs.filter((entry) => entry.type === 'terminal')
  const worktreeTerminalTabs = getWorktreeTerminalTabOrder(store, worktreeId)
  const useFallback = shouldUseWorktreeTerminalFallback(
    store,
    worktreeId,
    activeGroupNavTabs,
    activeGroupTerminalTabs,
    worktreeTerminalTabs
  )
  const cycleTabs = activeGroupNavTabs.filter((entry) => isTerminalCycleType(entry.type))
  if (useFallback) {
    const visibleTerminalIds = new Set(activeGroupTerminalTabs.map((tab) => tab.id))
    cycleTabs.push(...worktreeTerminalTabs.filter((tab) => !visibleTerminalIds.has(tab.id)))
  }
  // Prefiltered terminal navigation must use the active entity’s domain, never a stale background terminal ID under structured focus.
  const activeTab = store.getActiveTab(worktreeId)
  const currentId = getActiveEntityIdForTabType(
    store.activeTabType,
    store.activeTabId,
    store.activeFileId,
    store.activeBrowserTabId,
    activeTab?.contentType === 'agent-session' ? activeTab.entityId : null
  )
  const next = getNextTerminalCycleTab(
    cycleTabs,
    {
      type: store.activeTabType,
      id: currentId ?? '',
      // A runtime-only selection leaves the previous unified group selection behind.
      tabId:
        activeTab?.contentType === store.activeTabType && activeTab.entityId === currentId
          ? activeTab.id
          : undefined
    },
    direction
  )
  if (!next) {
    return false
  }
  activateCyclableTab(store, next)
  return true
}

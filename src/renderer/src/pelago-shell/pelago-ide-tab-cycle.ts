// Engineering Mode cross-type tab cycling and MRU recent-tab switching across dedicated editor and bottom dock.
import { cancelPendingBotThreadOpen } from '@/lib/agent-session/open/bot-thread-open-lifecycle'
import { cancelPendingChatOpen } from '@/lib/agent-session/open/chat-open-intent'
import { getActiveTabNavOrder } from '@/lib/workspace/tabs/order/group-tab-order'
import {
  getActiveEntityIdForTabType,
  type TypeCyclableTab
} from '@/lib/workspace/tabs/tab-type-cycle'
import type { AppState } from '@/store/types'
import {
  getPelagoIdeDedicatedEditorFiles,
  shouldTargetPelagoIdeDedicatedEditorTabs
} from './pelago-ide-editor-continuity'
import {
  getPelagoIdeDedicatedEditorMru,
  recordPelagoIdeDedicatedEditorFileVisit
} from './pelago-ide-editor-mru'
import {
  isPelagoIdeDedicatedEditorActive,
  setPelagoIdeBottomOpen
} from './pelago-ide-layout-store'

export { recordPelagoIdeDedicatedEditorFileVisit }

/** Switches dedicated Engineering Mode editor tabs using true MRU order (C -> B -> C). */
export function trySwitchRecentPelagoIdeDedicatedEditorTab(
  store: Pick<
    AppState,
    | 'activeFileId'
    | 'activeFileIdByWorktree'
    | 'activeTabType'
    | 'activeWorktreeId'
    | 'activeWorkspaceExecutionHostId'
    | 'openFiles'
    | 'setActiveFile'
    | 'unifiedTabsByWorktree'
  >,
  options: { fallbackWhenUnifiedCannotCycle?: boolean } = {}
): boolean {
  const worktreeId = store.activeWorktreeId
  if (!worktreeId || !isPelagoIdeDedicatedEditorActive(worktreeId)) {
    return false
  }
  const canTarget =
    shouldTargetPelagoIdeDedicatedEditorTabs(store, worktreeId, { requireMultiple: true }) ||
    options.fallbackWhenUnifiedCannotCycle === true
  if (!canTarget) {
    return false
  }
  const files = getPelagoIdeDedicatedEditorFiles(store, worktreeId)
  if (files.length <= 1) {
    return false
  }
  const currentId = store.activeFileIdByWorktree[worktreeId] ?? store.activeFileId
  const liveIds = new Set(files.map((file) => file.id))
  const rawMru = getPelagoIdeDedicatedEditorMru(worktreeId)
  // Ignore stale history if activeFileId was replaced directly without setActiveFile.
  const validMru =
    currentId && rawMru[0] === currentId ? rawMru.filter((id) => liveIds.has(id)) : []
  const mruCandidateId = validMru.find((id) => id !== currentId)
  let nextFile = mruCandidateId ? files.find((file) => file.id === mruCandidateId) : undefined
  if (!nextFile) {
    const currentIndex = files.findIndex((file) => file.id === currentId)
    const fallbackIndex =
      currentIndex === -1 ? files.length - 1 : (currentIndex - 1 + files.length) % files.length
    nextFile = files[fallbackIndex]
  }
  if (!nextFile) {
    return false
  }
  recordPelagoIdeDedicatedEditorFileVisit(worktreeId, nextFile.id, currentId)
  store.setActiveFile(nextFile.id, worktreeId)
  cancelPendingBotThreadOpen()
  cancelPendingChatOpen()
  return true
}

/** Cycles across both dedicated Engineering Mode editor files and bottom-dock unified tabs. */
export function trySwitchPelagoIdeAcrossAllTypes(
  store: AppState,
  direction: number,
  activateUnifiedTab: (state: AppState, next: TypeCyclableTab) => void
): boolean {
  const worktreeId = store.activeWorktreeId
  if (!worktreeId || !isPelagoIdeDedicatedEditorActive(worktreeId)) {
    return false
  }
  const editorFiles = getPelagoIdeDedicatedEditorFiles(store, worktreeId)
  const editorFileIds = new Set(editorFiles.map((file) => file.id))
  const dedicatedTabs: TypeCyclableTab[] = editorFiles.map((file) => ({
    type: 'editor',
    id: file.id
  }))
  const unifiedTabs = getActiveTabNavOrder(store, worktreeId).filter(
    (entry) => !(entry.type === 'editor' && editorFileIds.has(entry.id))
  )
  const combined: TypeCyclableTab[] = [...dedicatedTabs, ...unifiedTabs]
  if (combined.length <= 1) {
    return false
  }

  const targetingDedicated = shouldTargetPelagoIdeDedicatedEditorTabs(store, worktreeId)
  let currentIndex = -1
  if (targetingDedicated) {
    const currentFileId = store.activeFileIdByWorktree[worktreeId] ?? store.activeFileId
    currentIndex = dedicatedTabs.findIndex((entry) => entry.id === currentFileId)
  } else {
    const activeGroupId = store.activeGroupIdByWorktree[worktreeId]
    const group = activeGroupId
      ? (store.groupsByWorktree[worktreeId] ?? []).find((c) => c.id === activeGroupId)
      : undefined
    const groupTabId = group?.activeTabId ?? null
    if (groupTabId) {
      currentIndex = combined.findIndex((entry) => entry.tabId === groupTabId)
    }
    if (currentIndex === -1) {
      const activeEntityId = getActiveEntityIdForTabType(
        store.activeTabType,
        store.activeTabId,
        store.activeFileId,
        store.activeBrowserTabId
      )
      if (activeEntityId) {
        currentIndex = combined.findIndex(
          (entry) => entry.type === store.activeTabType && entry.id === activeEntityId
        )
      }
    }
  }

  const step = direction >= 0 ? 1 : -1
  const nextIndex =
    currentIndex === -1
      ? step > 0
        ? 0
        : combined.length - 1
      : (currentIndex + step + combined.length) % combined.length
  const next = combined[nextIndex]
  if (!next) {
    return false
  }

  if (next.type === 'editor' && !next.tabId && editorFileIds.has(next.id)) {
    cancelPendingBotThreadOpen()
    cancelPendingChatOpen()
    store.setActiveFile(next.id, worktreeId)
    store.setActiveTabType('editor', worktreeId)
    return true
  }

  if (
    typeof document !== 'undefined' &&
    document.activeElement instanceof HTMLElement &&
    document.activeElement.closest('[data-pelago-ide-editor-stage]') !== null
  ) {
    document.activeElement.blur()
  }
  setPelagoIdeBottomOpen(true)
  activateUnifiedTab(store, next)
  return true
}

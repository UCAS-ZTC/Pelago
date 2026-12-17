// Continuity & keyboard tab-navigation helpers for Engineering Mode's dedicated top Code Editor.
import { cancelPendingBotThreadOpen } from '@/lib/agent-session/open/bot-thread-open-lifecycle'
import { cancelPendingChatOpen } from '@/lib/agent-session/open/chat-open-intent'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import {
  editorTabContentTypeForMode,
  isEditorTabContentType
} from '@/store/slices/editor/tabs/editor-tab-content-type'
import { openWorkspaceEditorItem } from '@/store/slices/editor/tabs/workspace-editor-item'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import {
  getPelagoIdeLayoutState,
  isPelagoIdeDedicatedEditorActive,
  type PelagoIdeKeepAliveTarget
} from './pelago-ide-layout-store'

/** Computes keep-alive mount target & visibility for PelagoIdeAgentPanel across mode switches. */
export function resolvePelagoIdeAgentPanelMount(args: {
  narrowMode: boolean
  showCursorIdeLayout: boolean
  rightAgentOpen: boolean
  activeWorktreeId: string | null
  activeHostId: string
  keepAliveTarget: PelagoIdeKeepAliveTarget | null
}): { key: string; worktreeId: string; hidden: boolean } | null {
  if (args.narrowMode) {
    return null
  }
  const worktreeId = args.showCursorIdeLayout
    ? args.activeWorktreeId
    : (args.keepAliveTarget?.worktreeId ?? null)
  if (!worktreeId) {
    return null
  }
  const hostId = args.showCursorIdeLayout
    ? args.activeHostId
    : (args.keepAliveTarget?.hostId ?? args.activeHostId)
  return {
    key: `${hostId}:${worktreeId}`,
    worktreeId,
    hidden: !(args.showCursorIdeLayout && args.rightAgentOpen)
  }
}

/** Returns open editor files visible in Engineering Mode's dedicated top editor for a worktree. */
export function getPelagoIdeDedicatedEditorFiles(
  state: Pick<AppState, 'openFiles' | 'activeWorkspaceExecutionHostId'>,
  worktreeId: string
): OpenFile[] {
  const activeExecutionHostId = state.activeWorkspaceExecutionHostId
  return state.openFiles.filter((file) => {
    if (file.worktreeId !== worktreeId) {
      return false
    }
    const fileHost = file.operationProvenance?.generation.route.executionHostId
    return !activeExecutionHostId || !fileHost || fileHost === activeExecutionHostId
  })
}

/** True when DOM focus currently resides inside the Engineering Mode dedicated Code Editor stage. */
export function isPelagoIdeEditorStageFocused(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.activeElement instanceof Element &&
    document.activeElement.closest('[data-pelago-ide-editor-stage]') !== null
  )
}

/** True when tab-switch shortcuts should target Engineering Mode's dedicated top editor tabs. */
export function shouldTargetPelagoIdeDedicatedEditorTabs(
  state: Pick<
    AppState,
    | 'activeTabType'
    | 'activeWorkspaceExecutionHostId'
    | 'openFiles'
    | 'unifiedTabsByWorktree'
  >,
  worktreeId: string,
  options: { requireMultiple?: boolean } = {}
): boolean {
  if (!isPelagoIdeDedicatedEditorActive(worktreeId)) {
    return false
  }
  const files = getPelagoIdeDedicatedEditorFiles(state, worktreeId)
  if (files.length === 0 || (options.requireMultiple && files.length <= 1)) {
    return false
  }
  if (isPelagoIdeEditorStageFocused()) {
    return true
  }
  if (!getPelagoIdeLayoutState().bottomOpen) {
    return true
  }
  const unifiedTabs = state.unifiedTabsByWorktree[worktreeId] ?? []
  if (unifiedTabs.length === 0) {
    return true
  }
  return (
    state.activeTabType === 'editor' &&
    !unifiedTabs.some((tab) => isEditorTabContentType(tab.contentType))
  )
}

/** Projects dedicated Engineering Mode open files into unified workspace tabs when entering Company Mode code view. */
export function syncDedicatedIdeOpenFilesToUnifiedTabs(worktreeId: string): void {
  const initialState = useAppStore.getState()
  if (isPelagoIdeDedicatedEditorActive(worktreeId)) {
    return
  }
  const existingTabs = initialState.unifiedTabsByWorktree?.[worktreeId] ?? []
  const existingEntityIds = new Set(
    existingTabs
      .filter((tab) => isEditorTabContentType(tab.contentType))
      .map((tab) => tab.entityId)
  )
  const missingFiles = getPelagoIdeDedicatedEditorFiles(initialState, worktreeId).filter(
    (file) => !existingEntityIds.has(file.id)
  )
  if (missingFiles.length === 0) {
    return
  }
  const activeFileId =
    initialState.activeFileIdByWorktree[worktreeId] ?? initialState.activeFileId ?? null
  for (const file of missingFiles) {
    openWorkspaceEditorItem(
      useAppStore.getState(),
      file.id,
      worktreeId,
      file.relativePath,
      editorTabContentTypeForMode(file.mode),
      file.isPreview,
      undefined,
      file.id === activeFileId ? 'focus' : 'none'
    )
  }
}

/** Switches the active Engineering Mode dedicated editor file by 0-based tab index. */
export function resolvePelagoIdeEditorFileByIndex(
  state: Pick<AppState, 'activeView' | 'activeWorktreeId' | 'openFiles' | 'activeWorkspaceExecutionHostId'>,
  index: number
): OpenFile | null {
  if (state.activeView !== 'terminal' || !state.activeWorktreeId || index < 0) {
    return null
  }
  if (!isPelagoIdeDedicatedEditorActive(state.activeWorktreeId)) {
    return null
  }
  const files = getPelagoIdeDedicatedEditorFiles(state, state.activeWorktreeId)
  return files[index] ?? null
}

/** Cycles the active Engineering Mode dedicated editor file in the requested direction (+1 / -1). */
export function cyclePelagoIdeDedicatedEditorFile(
  state: Pick<
    AppState,
    | 'activeFileId'
    | 'activeFileIdByWorktree'
    | 'activeWorkspaceExecutionHostId'
    | 'openFiles'
    | 'setActiveFile'
  >,
  worktreeId: string,
  direction: number
): boolean {
  const files = getPelagoIdeDedicatedEditorFiles(state, worktreeId)
  if (files.length <= 1) {
    return false
  }
  const currentId = state.activeFileIdByWorktree[worktreeId] ?? state.activeFileId
  const currentIndex = files.findIndex((file) => file.id === currentId)
  const step = direction >= 0 ? 1 : -1
  const nextIndex =
    currentIndex === -1
      ? step > 0
        ? 0
        : files.length - 1
      : (currentIndex + step + files.length) % files.length
  const nextFile = files[nextIndex]
  if (!nextFile) {
    return false
  }
  state.setActiveFile(nextFile.id, worktreeId)
  return true
}

/** Switches dedicated Engineering Mode editor tabs when focused or when unified tabs cannot cycle. */
export function trySwitchPelagoIdeDedicatedEditorTab(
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
  direction: number,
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
  if (cyclePelagoIdeDedicatedEditorFile(store, worktreeId, direction)) {
    cancelPendingBotThreadOpen()
    cancelPendingChatOpen()
    return true
  }
  return false
}

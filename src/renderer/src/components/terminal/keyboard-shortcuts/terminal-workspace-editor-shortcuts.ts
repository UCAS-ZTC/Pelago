import { focusTerminalTabSurface } from '@/components/terminal-pane/input/focus/focus-terminal-tab-surface'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import {
  getPelagoIdeLayoutState,
  isPelagoIdeDedicatedEditorActive,
  togglePelagoIdeBottomTerminal
} from '@/pelago-shell/pelago-ide-layout-store'
import {
  IDE_BROWSER_TAB_PREFIX,
  closePelagoIdeRightTab,
  getPelagoIdeWorktreeSplitState
} from '@/pelago-shell/pelago-ide-split-store'
import { matchesPelagoIdeBottomTerminalShortcut } from '../../../../../shared/keybindings/pelago-ide-shortcuts'
import type { KeybindingActionId } from '../../../../../shared/keybindings/types'
import { useAppStore } from '../../../store/index'
import {
  ORCA_EDITOR_REQUEST_CMD_SAVE_EVENT,
  requestEditorFileClose,
  type EditorRequestCmdSaveDetail
} from '../../editor/autosave/editor-autosave'
import { getEditorCmdSaveFileId } from '../../editor/save/commands/editor-cmd-save-target'
import { runAfterEditorFramesFlush } from '../../editor/save/flush/editor-pending-flush'
import { canToggleChangesModeForFile } from '../../editor/view-mode/editor-panel-file-mode'

type EditorShortcutContext = {
  activeWorktreeId: string
  event: KeyboardEvent
  floatingWorkspaceFocused: boolean
  matchShortcut: (actionId: KeybindingActionId) => boolean
  notifyTerminalCapture: (actionId: KeybindingActionId) => void
  shortcutPlatform: NodeJS.Platform
}

function isNonCodeEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  if (target.closest('.monaco-editor') !== null) {
    return (
      target.closest('.find-widget, .monaco-inputbox, .rename-box') !== null ||
      target.isContentEditable ||
      target.closest(
        '[contenteditable]:not([contenteditable="false"]), input, select, textarea:not(.inputarea)'
      ) !== null
    )
  }
  return (
    target.isContentEditable ||
    target.closest('[contenteditable]:not([contenteditable="false"])') !== null ||
    target.closest('textarea:not(.xterm-helper-textarea), input, select') !== null
  )
}

// Return false for unclaimed chords so remaining workspace shortcuts can handle them.
export function handleTerminalWorkspaceEditorShortcut({
  activeWorktreeId,
  event,
  floatingWorkspaceFocused,
  matchShortcut,
  notifyTerminalCapture,
  shortcutPlatform
}: EditorShortcutContext): boolean {
  if (
    event.defaultPrevented ||
    isImeOwnedKeyboardEvent(event) ||
    useAppStore.getState().activeModal !== 'none' ||
    hasVisibleOverlay()
  ) {
    return false
  }
  if (
    !event.repeat &&
    !floatingWorkspaceFocused &&
    matchesPelagoIdeBottomTerminalShortcut(event, shortcutPlatform) &&
    togglePelagoIdeBottomTerminal(activeWorktreeId)
  ) {
    event.preventDefault()
    event.stopPropagation()
    const layout = getPelagoIdeLayoutState()
    if (layout.bottomOpen && layout.bottomTab === 'terminal') {
      const state = useAppStore.getState()
      const activeTabId = state.activeTabIdByWorktree[activeWorktreeId] ?? state.activeTabId
      if (activeTabId) {
        focusTerminalTabSurface(activeTabId)
      }
    }
    return true
  }
  // Save fallback for focus outside the editor; editor-local handlers own focused saves.
  if (!event.repeat && matchShortcut('editor.save')) {
    const target = event.target instanceof HTMLElement ? event.target : null
    const inEditor =
      target?.closest('.monaco-editor, [contenteditable]') !== null ||
      target?.closest('textarea:not(.xterm-helper-textarea), input') !== null
    if (!inEditor) {
      const state = useAppStore.getState()
      const requestedFileId = getEditorCmdSaveFileId(state, floatingWorkspaceFocused)
      if (requestedFileId) {
        event.preventDefault()
        notifyTerminalCapture('editor.save')
        window.dispatchEvent(
          new CustomEvent<EditorRequestCmdSaveDetail>(ORCA_EDITOR_REQUEST_CMD_SAVE_EVENT, {
            detail: { fileId: requestedFileId }
          })
        )
        return true
      }
    }
  }
  // Why: long/structured files need a discoverable unwrap path without Settings (#9974).
  if (
    !event.repeat &&
    matchShortcut('editor.toggleWordWrap') &&
    !isNonCodeEditableTarget(event.target)
  ) {
    const state = useAppStore.getState()
    const targetFileId = getEditorCmdSaveFileId(state, floatingWorkspaceFocused)
    if (targetFileId) {
      event.preventDefault()
      notifyTerminalCapture('editor.toggleWordWrap')
      // Why: diff surfaces use diffWordWrap; plain editors use editorWordWrap (#10086).
      const activeFile = state.openFiles.find((file) => file.id === targetFileId)
      if (activeFile?.mode === 'diff') {
        const wrapOn = state.settings?.diffWordWrap === true
        void state.updateSettings({ diffWordWrap: !wrapOn })
      } else {
        const wrapOn = state.settings?.editorWordWrap !== false
        void state.updateSettings({ editorWordWrap: !wrapOn })
      }
      return true
    }
  }
  // Why: keyboard path for the toolbar's Edit/Changes toggle (#11095).
  if (matchShortcut('editor.toggleChangesView')) {
    const state = useAppStore.getState()
    const fileId = getEditorCmdSaveFileId(state, floatingWorkspaceFocused)
    const file = fileId ? state.openFiles.find((candidate) => candidate.id === fileId) : undefined
    if (file && canToggleChangesModeForFile(file)) {
      // Why: Monaco ignores defaultPrevented, so a chord like Mod+Z would also run its own command.
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) {
        notifyTerminalCapture('editor.toggleChangesView')
        const nextMode = state.editorViewMode[file.id] === 'changes' ? 'edit' : 'changes'
        // Why: leaving a custom editor unmounts its frame, which may still hold debounced edits.
        runAfterEditorFramesFlush(state, [file.id], () =>
          state.setEditorViewMode(file.id, nextMode)
        )
      }
      return true
    }
  }
  if (!event.repeat && matchShortcut('tab.close') && !floatingWorkspaceFocused) {
    if (tryClosePelagoIdeFocusedEditorTab(event.target)) {
      event.preventDefault()
      notifyTerminalCapture('tab.close')
      return true
    }
  }
  return false
}

/** Routes Cmd/Ctrl+W to the dedicated top Code Editor unless focus is explicitly inside the bottom dock. */
export function tryClosePelagoIdeFocusedEditorTab(target: EventTarget | null): boolean {
  if (target instanceof Element && target.closest('[data-pelago-ide-bottom-dock]') !== null) {
    return false
  }
  const s = useAppStore.getState()
  const wt = s.activeWorktreeId
  if (!wt || !isPelagoIdeDedicatedEditorActive(wt)) {
    return false
  }
  const split = getPelagoIdeWorktreeSplitState(wt)
  if (split.splitOpen && split.focusedPane === 'right' && split.rightActiveFileId) {
    closePelagoIdeRightTab(wt, split.rightActiveFileId)
    return true
  }
  if (split.leftActiveBrowserId?.startsWith(IDE_BROWSER_TAB_PREFIX)) {
    const browserId = split.leftActiveBrowserId.slice(IDE_BROWSER_TAB_PREFIX.length)
    if ((s.browserTabsByWorktree[wt] ?? []).some((tab) => tab.id === browserId)) {
      s.closeBrowserTab(browserId)
      return true
    }
  }
  const ideFileId = split.leftActiveFileId ?? s.activeFileIdByWorktree[wt] ?? s.activeFileId
  if (ideFileId && s.openFiles.some((file) => file.worktreeId === wt && file.id === ideFileId)) {
    requestEditorFileClose(ideFileId)
    return true
  }
  const firstFile = s.openFiles.find((file) => file.worktreeId === wt)
  if (firstFile) {
    requestEditorFileClose(firstFile.id)
    return true
  }
  const firstBrowser = s.browserTabsByWorktree[wt]?.[0]
  if (firstBrowser) {
    s.closeBrowserTab(firstBrowser.id)
    return true
  }
  return false
}

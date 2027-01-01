// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import {
  setPelagoIdeBottomOpen,
  setPelagoIdeDedicatedEditorWorktree
} from '@/pelago-shell/pelago-ide-layout-store'
import {
  handleSwitchRecentTab,
  handleSwitchTabAcrossAllTypes
} from './ipc-tab-switch'

const WT_ID = 'repo-1::/repo'
const initialStore = useAppStore.getState()

function makeFile(id: string, name: string): OpenFile {
  return {
    id,
    filePath: `/repo/${name}`,
    relativePath: name,
    worktreeId: WT_ID,
    language: 'typescript',
    isDirty: false,
    mode: 'edit'
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState(initialStore, true)
  setPelagoIdeDedicatedEditorWorktree(WT_ID, true, LOCAL_EXECUTION_HOST_ID)
  setPelagoIdeBottomOpen(true)
})

afterEach(() => {
  document.body.replaceChildren()
  setPelagoIdeDedicatedEditorWorktree(null, false)
  setPelagoIdeBottomOpen(false)
  useAppStore.setState(initialStore, true)
})

describe('ipc-tab-switch Engineering Mode cross-type cycling and true MRU toggle', () => {
  it('cycles across dedicated editor files AND bottom terminal/browser tabs on handleSwitchTabAcrossAllTypes', () => {
    const fileA = makeFile('file-a', 'a.ts')
    const fileB = makeFile('file-b', 'b.ts')
    const stage = document.createElement('div')
    stage.setAttribute('data-pelago-ide-editor-stage', '')
    const focusEl = document.createElement('button')
    stage.appendChild(focusEl)
    document.body.appendChild(stage)
    focusEl.focus()

    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: WT_ID,
      activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID,
      activeTabType: 'editor',
      activeFileId: 'file-b',
      activeFileIdByWorktree: { [WT_ID]: 'file-b' },
      activeTabId: 'term-1',
      openFiles: [fileA, fileB],
      tabsByWorktree: { [WT_ID]: [{ id: 'term-1', worktreeId: WT_ID } as never] },
      groupsByWorktree: {
        [WT_ID]: [{ id: 'grp-1', worktreeId: WT_ID, activeTabId: 'ut-term-1', tabOrder: ['ut-term-1'] } as never]
      },
      activeGroupIdByWorktree: { [WT_ID]: 'grp-1' },
      unifiedTabsByWorktree: {
        [WT_ID]: [
          {
            id: 'ut-term-1',
            entityId: 'term-1',
            groupId: 'grp-1',
            worktreeId: WT_ID,
            contentType: 'terminal',
            title: 'Terminal'
          } as never
        ]
      }
    })

    // From last editor file (file-b), switching across ALL types must move to terminal tab instead of wrapping back to file-a!
    expect(handleSwitchTabAcrossAllTypes(1)).toBe(true)
    expect(useAppStore.getState().activeTabType).toBe('terminal')
    expect(useAppStore.getState().activeTabId).toBe('term-1')
  })

  it('toggles MRU (C -> B -> C) instead of linearly cycling C -> B -> A when pressing Ctrl+Tab across 3 dedicated editor files', () => {
    const fileA = makeFile('file-a', 'a.ts')
    const fileB = makeFile('file-b', 'b.ts')
    const fileC = makeFile('file-c', 'c.ts')
    setPelagoIdeBottomOpen(false)

    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: WT_ID,
      activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID,
      activeTabType: 'editor',
      openFiles: [fileA, fileB, fileC],
      activeFileId: 'file-c',
      activeFileIdByWorktree: { [WT_ID]: 'file-c' },
      unifiedTabsByWorktree: { [WT_ID]: [] }
    })

    expect(handleSwitchRecentTab()).toBe(true)
    expect(useAppStore.getState().activeFileIdByWorktree[WT_ID]).toBe('file-b')

    // Pressing Ctrl+Tab a second time MUST toggle back to file-c (MRU), NOT advance linearly to file-a!
    expect(handleSwitchRecentTab()).toBe(true)
    expect(useAppStore.getState().activeFileIdByWorktree[WT_ID]).toBe('file-c')
  })
})

// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ORCA_EDITOR_REQUEST_CMD_SAVE_EVENT } from '@/components/editor/autosave/editor-autosave'
import {
  openPelagoIdeSplitRight,
  resetPelagoIdeSplitStoreForTesting,
  setPelagoIdeFocusedPane,
  setPelagoIdeLeftActiveFile
} from '@/pelago-shell/pelago-ide-split-store'
import { useAppStore } from '@/store/index'
import { PelagoIdeStatusBar } from './PelagoIdeStatusBar'

const problemsMocks = vi.hoisted(() => ({
  usePelagoIdeProblemsBadgeCount: vi.fn(() => ({ errorCount: 0, warningCount: 0, totalCount: 0 })),
  usePelagoIdeProblems: vi.fn(() => {
    throw new Error('PelagoIdeStatusBar must use usePelagoIdeProblemsBadgeCount, not usePelagoIdeProblems')
  })
}))

vi.mock('@/pelago-shell/PelagoIdeProblemsPanel', () => ({
  usePelagoIdeProblemsBadgeCount: problemsMocks.usePelagoIdeProblemsBadgeCount,
  usePelagoIdeProblems: problemsMocks.usePelagoIdeProblems
}))
vi.mock('./PelagoIdeStatusBarRemoteMenu', () => ({
  PelagoIdeStatusBarRemoteMenu: () => <div data-testid="remote-menu" />
}))
vi.mock('./PelagoStatusBarModeMenu', () => ({
  PelagoStatusBarModeMenu: () => <div data-testid="mode-menu" />
}))
vi.mock('./composition/StatusBarVisibilityMenu', () => ({
  StatusBarVisibilityMenu: () => null
}))

describe('PelagoIdeStatusBar right-pane focus & real file encoding (R1-30 + R1-33)', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    resetPelagoIdeSplitStoreForTesting()
    useAppStore.setState({
      activeWorktreeId: 'wt-1',
      activeFileId: 'file-a',
      activeFileIdByWorktree: { 'wt-1': 'file-a' },
      editorCursorLine: { 'file-a': 3, 'file-b': 42 },
      editorCursorColumn: { 'file-a': 5, 'file-b': 12 },
      openFiles: [
        {
          id: 'file-a',
          filePath: 'D:/repo/a.ts',
          relativePath: 'a.ts',
          worktreeId: 'wt-1',
          language: 'typescript',
          mode: 'edit',
          isDirty: false,
          encoding: 'utf-8'
        },
        {
          id: 'file-b',
          filePath: 'D:/repo/b.py',
          relativePath: 'b.py',
          worktreeId: 'wt-1',
          language: 'python',
          mode: 'edit',
          isDirty: false,
          encoding: 'gb18030'
        }
      ] as never
    })
  })

  it('tracks right-pane focused file for language, cursor, and real GB18030 encoding', () => {
    setPelagoIdeLeftActiveFile('wt-1', 'file-a')
    const { container } = render(
      <PelagoIdeStatusBar
        controller={{ showFloatingTerminalToggle: false, showFloatingWorkspaceAttentionDot: false } as never}
        onContextMenuCapture={vi.fn()}
      />
    )

    expect(container.querySelector('[data-pelago-ide-language]')?.textContent).toBe('TypeScript')
    expect(container.querySelector('[data-pelago-ide-encoding]')?.textContent).toBe('UTF-8')
    expect(container.querySelector('[data-pelago-ide-cursor-pos]')?.textContent).toContain('3')

    act(() => {
      openPelagoIdeSplitRight('wt-1', 'file-b', 'file-a')
    })

    expect(container.querySelector('[data-pelago-ide-language]')?.textContent).toBe('Python')
    expect(container.querySelector('[data-pelago-ide-encoding]')?.textContent).toBe('GB18030')
    expect(container.querySelector('[data-pelago-ide-cursor-pos]')?.textContent).toContain('42')

    act(() => {
      setPelagoIdeFocusedPane('wt-1', 'left')
    })
    expect(container.querySelector('[data-pelago-ide-language]')?.textContent).toBe('TypeScript')
    expect(container.querySelector('[data-pelago-ide-encoding]')?.textContent).toBe('UTF-8')
  })

  it('supports Reopen with Encoding and Save with Encoding from the encoding menu', () => {
    const saveEvents: CustomEvent[] = []
    const onSave = (e: Event) => saveEvents.push(e as CustomEvent)
    window.addEventListener(ORCA_EDITOR_REQUEST_CMD_SAVE_EVENT, onSave)
    try {
      const { container } = render(
        <PelagoIdeStatusBar
          controller={{ showFloatingTerminalToggle: false, showFloatingWorkspaceAttentionDot: false } as never}
          onContextMenuCapture={vi.fn()}
        />
      )

      const trigger = container.querySelector('[data-pelago-ide-encoding]') as HTMLButtonElement
      fireEvent.pointerDown(trigger)
      fireEvent.click(trigger)

      const reopenUtf16 = document.querySelector('[data-pelago-encoding-reopen="utf-16le"]') as HTMLElement
      expect(reopenUtf16).toBeTruthy()
      fireEvent.click(reopenUtf16)

      const afterReopen = useAppStore.getState().openFiles.find((f) => f.id === 'file-a')
      expect(afterReopen?.encoding).toBe('utf-16le')
      expect(afterReopen?.requestedEncoding).toBe('utf-16le')
      expect(afterReopen?.fileContentReloadNonce).toBeGreaterThan(0)

      fireEvent.pointerDown(trigger)
      fireEvent.click(trigger)
      const saveGb = document.querySelector('[data-pelago-encoding-save="gb18030"]') as HTMLElement
      expect(saveGb).toBeTruthy()
      fireEvent.click(saveGb)

      const afterSave = useAppStore.getState().openFiles.find((f) => f.id === 'file-a')
      expect(afterSave?.encoding).toBe('gb18030')
      expect(saveEvents).toHaveLength(1)
      expect(saveEvents[0]?.detail).toEqual({ fileId: 'file-a' })
    } finally {
      window.removeEventListener(ORCA_EDITOR_REQUEST_CMD_SAVE_EVENT, onSave)
    }
  })

  it('uses usePelagoIdeProblemsBadgeCount and does not rerender when unrelated worktrees update (R2-19)', () => {
    problemsMocks.usePelagoIdeProblemsBadgeCount.mockClear()
    problemsMocks.usePelagoIdeProblems.mockClear()

    useAppStore.setState({
      repos: [{ id: 'repo-1', path: 'D:/repo', displayName: 'Repo 1', kind: 'git' }] as never,
      worktreesByRepo: {
        'repo-1': [
          { id: 'wt-1', repoId: 'repo-1', path: 'D:/repo', branch: 'refs/heads/main', hostId: 'local' }
        ] as never
      },
      detectedWorktreesByRepo: {},
      lastVisitedAtByWorktreeId: { 'wt-1': 1 }
    })

    let renderCount = 0
    function TrackedStatusBar(): React.JSX.Element {
      renderCount += 1
      return (
        <PelagoIdeStatusBar
          controller={{ showFloatingTerminalToggle: false, showFloatingWorkspaceAttentionDot: false } as never}
          onContextMenuCapture={vi.fn()}
        />
      )
    }

    const { container } = render(<TrackedStatusBar />)
    expect(container.querySelector('[data-pelago-ide-git-branch]')?.textContent).toContain('main')
    expect(problemsMocks.usePelagoIdeProblemsBadgeCount).toHaveBeenCalledWith('wt-1')
    expect(problemsMocks.usePelagoIdeProblems).not.toHaveBeenCalled()

    const baselineRenders = renderCount
    act(() => {
      useAppStore.setState((s) => ({
        lastVisitedAtByWorktreeId: { ...s.lastVisitedAtByWorktreeId, 'wt-other': 9999 },
        worktreesByRepo: {
          ...s.worktreesByRepo,
          'repo-other': [
            { id: 'wt-other', repoId: 'repo-other', path: 'D:/other', branch: 'refs/heads/dev', hostId: 'local' }
          ] as never
        },
        detectedWorktreesByRepo: {
          'repo-other': {
            worktrees: [
              { id: 'wt-other-det', repoId: 'repo-other', path: 'D:/other-det', branch: 'refs/heads/tmp' }
            ]
          } as never
        }
      }))
    })

    expect(renderCount).toBe(baselineRenders)
  })
})

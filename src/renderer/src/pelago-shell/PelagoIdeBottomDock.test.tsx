// @vitest-environment happy-dom
// R1-20 regression tests: zero unrelated rerenders in PelagoIdeBottomDockHeader & PelagoIdeEditorStage, plus 250ms debounced markers.
import { act, cleanup, render } from '@testing-library/react'
import { Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { editorModelRegistry } from '@/lib/editor/monaco/editor-model-registry'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { PelagoIdeBottomDockHeader } from './PelagoIdeBottomDock'
import { PelagoIdeEditorStage } from './PelagoIdeEditorStage'
import { usePelagoIdeProblemsBadgeCount } from './PelagoIdeProblemsPanel'

const splitStageRenderCounts = vi.hoisted(() => ({ renders: 0 }))

vi.mock('./PelagoIdeBottomTerminalTabs', () => ({
  PelagoIdeBottomTerminalTabs: () => <div data-testid="mock-bottom-terminal-tabs" />
}))
vi.mock('./PelagoIdeSplitStage', () => ({
  PelagoIdeSplitStage: () => {
    splitStageRenderCounts.renders += 1
    return <div data-testid="mock-split-stage" />
  }
}))
vi.mock('./use-pelago-ide-auto-open-file', () => ({
  useAutoOpenIdeEntryFile: () => {}
}))
vi.mock('@/runtime/browser/client-hosting/client-hosted-browser-row-state', () => ({
  useClientHostedBrowserRows: () => []
}))

const initialStoreState = useAppStore.getState()

function seedWorktrees(): void {
  useAppStore.setState({
    activeWorktreeId: 'wt-1',
    activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID,
    repos: [
      {
        id: 'repo-1',
        path: '/repo-1',
        displayName: 'repo-1',
        badgeColor: '#000',
        addedAt: 0,
        executionHostId: LOCAL_EXECUTION_HOST_ID
      },
      {
        id: 'repo-2',
        path: '/repo-2',
        displayName: 'repo-2',
        badgeColor: '#111',
        addedAt: 0,
        executionHostId: LOCAL_EXECUTION_HOST_ID
      }
    ],
    worktreesByRepo: {
      'repo-1': [
        {
          id: 'wt-1',
          repoId: 'repo-1',
          path: '/repo-1',
          head: 'aaa',
          branch: 'refs/heads/main',
          isBare: false,
          isMainWorktree: true,
          displayName: 'main',
          comment: '',
          linkedIssue: null,
          linkedPR: null,
          linkedLinearIssue: null,
          isArchived: false,
          isUnread: false,
          isPinned: false,
          sortOrder: 0,
          lastActivityAt: 0,
          hostId: LOCAL_EXECUTION_HOST_ID
        }
      ],
      'repo-2': [
        {
          id: 'wt-2',
          repoId: 'repo-2',
          path: '/repo-2',
          head: 'bbb',
          branch: 'refs/heads/dev',
          isBare: false,
          isMainWorktree: true,
          displayName: 'dev',
          comment: '',
          linkedIssue: null,
          linkedPR: null,
          linkedLinearIssue: null,
          isArchived: false,
          isUnread: false,
          isPinned: false,
          sortOrder: 0,
          lastActivityAt: 0,
          hostId: LOCAL_EXECUTION_HOST_ID
        }
      ]
    },
    openFiles: [
      {
        id: 'file-1',
        filePath: '/repo-1/src/a.ts',
        relativePath: 'src/a.ts',
        worktreeId: 'wt-1',
        language: 'typescript',
        isDirty: false,
        mode: 'edit'
      }
    ]
  })
}

describe('R1-20 PelagoIdeBottomDockHeader & PelagoIdeEditorStage fine-grained subscriptions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    splitStageRenderCounts.renders = 0
    useAppStore.setState(initialStoreState, true)
    seedWorktrees()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
    useAppStore.setState(initialStoreState, true)
  })

  it('causes 0 extra rerenders of PelagoIdeBottomDockHeader on unrelated worktrees, settings, and other-worktree openFiles updates', () => {
    // Use React.Profiler directly around PelagoIdeBottomDockHeader to count internal Zustand-triggered commits.
    let dockCommits = 0
    let hookRenders = 0
    function BadgeHookProbe(): React.JSX.Element {
      hookRenders += 1
      const counts = usePelagoIdeProblemsBadgeCount('wt-1')
      return <span data-testid="badge-hook-total">{counts.totalCount}</span>
    }
    render(
      <TooltipProvider>
        <Profiler
          id="bottom-dock-header"
          onRender={() => {
            dockCommits += 1
          }}
        >
          <PelagoIdeBottomDockHeader activeTab="terminal" height={236} maximized={false} />
        </Profiler>
        <BadgeHookProbe />
      </TooltipProvider>
    )
    const baselineCommits = dockCommits
    const baselineHookRenders = hookRenders
    expect(baselineCommits).toBeGreaterThanOrEqual(1)
    expect(baselineHookRenders).toBe(1)

    // 1) Update unrelated worktree in worktreesByRepo
    act(() => {
      const prev = useAppStore.getState().worktreesByRepo
      useAppStore.setState({
        worktreesByRepo: {
          ...prev,
          'repo-2': prev['repo-2']!.map((wt) => ({ ...wt, lastActivityAt: 999, isUnread: true }))
        }
      })
    })

    // 2) Update unrelated settings field (terminalFontSize)
    act(() => {
      const prevSettings = useAppStore.getState().settings
      useAppStore.setState({
        settings: {
          ...prevSettings,
          terminalFontSize: (prevSettings?.terminalFontSize ?? 13) + 2
        } as never
      })
    })

    // 3) Add/update openFiles in another worktree (wt-2)
    act(() => {
      useAppStore.setState({
        openFiles: [
          ...useAppStore.getState().openFiles,
          {
            id: 'file-other',
            filePath: '/repo-2/src/b.ts',
            relativePath: 'src/b.ts',
            worktreeId: 'wt-2',
            language: 'typescript',
            isDirty: true,
            mode: 'edit'
          }
        ]
      })
    })

    // 4) Flip isDirty on current worktree's open file (paths unchanged)
    act(() => {
      useAppStore.getState().markFileDirty('file-1', true)
    })

    expect(dockCommits).toBe(baselineCommits)
    expect(hookRenders).toBe(baselineHookRenders)

    // 5) Real conflict on active worktree DOES update the Problems badge immediately.
    act(() => {
      useAppStore.setState({
        gitStatusByWorktree: {
          'wt-1': [
            {
              path: 'src/a.ts',
              status: 'modified',
              area: 'unstaged',
              conflictKind: 'both_modified',
              conflictStatus: 'unresolved'
            }
          ]
        }
      })
    })
    expect(hookRenders).toBeGreaterThan(baselineHookRenders)
    expect(dockCommits).toBeGreaterThan(baselineCommits)
    expect(document.querySelector('[data-testid="badge-hook-total"]')?.textContent).toBe('1')
    expect(document.querySelector('[data-pelago-ide-bottom-tab="problems"]')?.textContent).toContain(
      '1'
    )

    // 6) With an active conflict (count > 0), unrelated mutations STILL cause 0 extra rerenders.
    const afterConflictCommits = dockCommits
    const afterConflictHookRenders = hookRenders
    act(() => {
      const prevSettings = useAppStore.getState().settings
      useAppStore.setState({
        settings: {
          ...prevSettings,
          terminalFontSize: (prevSettings?.terminalFontSize ?? 13) + 4
        } as never
      })
    })
    expect(dockCommits).toBe(afterConflictCommits)
    expect(hookRenders).toBe(afterConflictHookRenders)
  })

  it('debounces Monaco onDidChangeMarkers bursts by 250ms trailing window in badge count', () => {
    vi.useFakeTimers()
    let markerListener: (() => void) | null = null
    let currentMarkers: {
      resource: { path: string; toString: () => string }
      severity: number
      message: string
      startLineNumber: number
      startColumn: number
    }[] = []
    vi.spyOn(editorModelRegistry, 'get').mockReturnValue({
      editor: {
        getModelMarkers: () => currentMarkers,
        onDidChangeMarkers: (cb: () => void) => {
          markerListener = cb
          return { dispose: vi.fn() }
        }
      }
    } as never)

    let dockCommits = 0
    render(
      <TooltipProvider>
        <Profiler
          id="debounced-markers"
          onRender={() => {
            dockCommits += 1
          }}
        >
          <PelagoIdeBottomDockHeader activeTab="terminal" height={236} maximized={false} />
        </Profiler>
      </TooltipProvider>
    )
    const afterMount = dockCommits

    // Simulate 10 rapid typing diagnostic bursts within 100ms
    currentMarkers = [
      {
        resource: { path: '/repo-1/src/a.ts', toString: () => 'file:///repo-1/src/a.ts' },
        severity: 8,
        message: 'Type error',
        startLineNumber: 1,
        startColumn: 1
      }
    ]
    act(() => {
      for (let i = 0; i < 10; i += 1) {
        markerListener?.()
        vi.advanceTimersByTime(10)
      }
    })
    // Still debounced: zero commits yet!
    expect(dockCommits).toBe(afterMount)

    act(() => {
      vi.advanceTimersByTime(250)
    })
    // Exactly 1 coalesced commit with updated badge count = 1.
    expect(dockCommits).toBe(afterMount + 1)
    expect(document.querySelector('[data-pelago-ide-bottom-tab="problems"]')?.textContent).toContain(
      '1'
    )
  })

  it('isolates PelagoIdeEditorStage from openFiles mutations belonging to other worktrees', () => {
    render(
      <TooltipProvider>
        <PelagoIdeEditorStage worktreeId="wt-1" />
      </TooltipProvider>
    )
    const baseline = splitStageRenderCounts.renders
    expect(baseline).toBeGreaterThanOrEqual(1)

    // Mutate openFiles ONLY for wt-2: PelagoIdeEditorStage for wt-1 must NOT rerender!
    act(() => {
      useAppStore.setState({
        openFiles: [
          ...useAppStore.getState().openFiles,
          {
            id: 'file-wt2',
            filePath: '/repo-2/src/other.ts',
            relativePath: 'src/other.ts',
            worktreeId: 'wt-2',
            language: 'typescript',
            isDirty: false,
            mode: 'edit'
          }
        ]
      })
    })
    expect(splitStageRenderCounts.renders).toBe(baseline)

    // Mutate openFiles for wt-1: PelagoIdeEditorStage DOES update.
    act(() => {
      useAppStore.setState({
        openFiles: [
          ...useAppStore.getState().openFiles,
          {
            id: 'file-wt1-new',
            filePath: '/repo-1/src/new.ts',
            relativePath: 'src/new.ts',
            worktreeId: 'wt-1',
            language: 'typescript',
            isDirty: false,
            mode: 'edit'
          }
        ]
      })
    })
    expect(splitStageRenderCounts.renders).toBe(baseline + 1)
  })
})

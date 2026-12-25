// @vitest-environment happy-dom
// R1-20 & R1-41(LIVE-09) regression tests: lazy pipeline workspace options (0 hot-map rerenders), folder label dedupe, and shallow blueprint workspace hook.
import { Profiler } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { usePrimaryBlueprintWorkspace } from '@/components/ztc-dashboard/pelago-blueprint-context'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import {
  readPelagoPipelineWorkspaceOptions,
  usePelagoPipelineWorkspaceOptions
} from './use-pelago-pipeline-actions'

const initialStoreState = useAppStore.getState()

function seedMixedRepos(): void {
  useAppStore.setState({
    repos: [
      {
        id: 'repo-git',
        path: '/code/pelago',
        displayName: 'pelago',
        kind: 'git',
        badgeColor: '#000',
        addedAt: 0,
        executionHostId: LOCAL_EXECUTION_HOST_ID
      },
      {
        id: 'repo-folder',
        path: '/tmp/sop-non-git-calc',
        displayName: 'sop-non-git-calc',
        kind: 'folder',
        badgeColor: '#111',
        addedAt: 0,
        executionHostId: LOCAL_EXECUTION_HOST_ID
      }
    ],
    worktreesByRepo: {
      'repo-git': [
        {
          id: 'wt-git-1',
          repoId: 'repo-git',
          path: '/code/pelago',
          head: 'abc',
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
      'repo-folder': [
        {
          id: 'wt-folder-1',
          repoId: 'repo-folder',
          path: '/tmp/sop-non-git-calc',
          head: '',
          branch: '',
          isBare: false,
          isMainWorktree: true,
          displayName: 'sop-non-git-calc',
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
    folderWorkspaces: []
  })
}

describe('R1-20 pipeline workspace options & blueprint workspace subscriptions', () => {
  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
    seedMixedRepos()
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
  })

  it('causes 0 rerenders across 10 worktreesByRepo updates and deduplicates non-Git folder dropdown labels', () => {
    let commits = 0
    function PipelineListProbe(): React.JSX.Element {
      const { options, defaultWorktreeId } = usePelagoPipelineWorkspaceOptions(LOCAL_EXECUTION_HOST_ID)
      return (
        <div>
          <span data-testid="default-wt">{String(defaultWorktreeId)}</span>
          {options.map((opt) => (
            <div key={opt.id} data-testid={`opt-${opt.id}`}>
              {opt.label}
            </div>
          ))}
        </div>
      )
    }

    render(
      <Profiler
        id="pipeline-options-probe"
        onRender={() => {
          commits += 1
        }}
      >
        <PipelineListProbe />
      </Profiler>
    )
    expect(commits).toBe(1)
    expect(screen.getByTestId('default-wt').textContent).toBe('null')
    expect(screen.getByTestId('opt-wt-git-1').textContent).toBe('pelago / main')
    const folderLabel = screen.getByTestId('opt-wt-folder-1').textContent ?? ''
    expect(folderLabel).toContain('sop-non-git-calc')
    expect(folderLabel).not.toBe('sop-non-git-calc / sop-non-git-calc')
    expect(folderLabel).not.toContain(' / sop-non-git-calc')

    // 10 background worktreesByRepo updates must cause ZERO rerenders!
    for (let i = 1; i <= 10; i += 1) {
      act(() => {
        const prev = useAppStore.getState().worktreesByRepo
        useAppStore.setState({
          worktreesByRepo: {
            ...prev,
            'repo-git': prev['repo-git']!.map((wt) => ({ ...wt, lastActivityAt: i * 1000 }))
          }
        })
      })
    }
    expect(commits).toBe(1)

    // Imperative lazy read still observes the latest Zustand state on demand.
    act(() => {
      const prev = useAppStore.getState().worktreesByRepo
      useAppStore.setState({
        worktreesByRepo: {
          ...prev,
          'repo-git': [
            ...prev['repo-git']!,
            {
              ...prev['repo-git']![0]!,
              id: 'wt-git-2',
              displayName: 'feat/new',
              branch: 'refs/heads/feat/new',
              isMainWorktree: false
            }
          ]
        }
      })
    })
    const freshOptions = readPelagoPipelineWorkspaceOptions(LOCAL_EXECUTION_HOST_ID, '本地文件夹')
    expect(freshOptions.map((o) => o.id)).toContain('wt-git-2')
    expect(freshOptions.find((o) => o.id === 'wt-folder-1')?.label).toBe('sop-non-git-calc (本地文件夹)')
  })

  it('prevents usePrimaryBlueprintWorkspace from rerendering on unrelated worktreesByRepo churn or when disabled', () => {
    let commits = 0
    function BlueprintProbe({ enabled }: { enabled: boolean }): React.JSX.Element {
      const primary = usePrimaryBlueprintWorkspace(LOCAL_EXECUTION_HOST_ID, enabled)
      return <div data-testid="primary-ws">{primary ? `${primary.worktreeId}:${primary.name}` : 'none'}</div>
    }

    const { rerender } = render(
      <Profiler
        id="blueprint-probe"
        onRender={() => {
          commits += 1
        }}
      >
        <BlueprintProbe enabled />
      </Profiler>
    )
    expect(commits).toBe(1)
    expect(screen.getByTestId('primary-ws').textContent).toBe('wt-git-1:pelago')

    // Unrelated metadata churn on worktreesByRepo keeps primitive fields equal -> 0 rerenders!
    for (let i = 1; i <= 5; i += 1) {
      act(() => {
        const prev = useAppStore.getState().worktreesByRepo
        useAppStore.setState({
          worktreesByRepo: {
            ...prev,
            'repo-git': prev['repo-git']!.map((wt) => ({ ...wt, lastActivityAt: i * 500 }))
          }
        })
      })
    }
    expect(commits).toBe(1)

    // When disabled, returns null and ignores store updates completely.
    rerender(
      <Profiler
        id="blueprint-probe"
        onRender={() => {
          commits += 1
        }}
      >
        <BlueprintProbe enabled={false} />
      </Profiler>
    )
    const afterDisable = commits
    expect(screen.getByTestId('primary-ws').textContent).toBe('none')
    act(() => {
      useAppStore.setState({ repos: [], worktreesByRepo: {} })
    })
    expect(commits).toBe(afterDisable)
  })
})

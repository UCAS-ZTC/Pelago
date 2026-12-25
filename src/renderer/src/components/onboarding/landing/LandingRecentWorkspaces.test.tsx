// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { LandingRecentWorkspaces } from './LandingRecentWorkspaces'

vi.mock('@/lib/bot-catalog', () => ({
  useBotsEnabled: () => false,
  useBots: () => []
}))
vi.mock('@/lib/bot-group-list', () => ({
  useBotGroups: () => []
}))

describe('LandingRecentWorkspaces narrow hot-map selector (R2-19)', () => {
  beforeEach(() => {
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  afterEach(() => {
    cleanup()
  })

  it('orders recent worktrees by lastVisitedAtByWorktreeId and skips rerenders on unrelated worktree visit updates', () => {
    const repo = {
      id: 'repo-1',
      path: 'D:/repo',
      displayName: 'Demo Repo',
      kind: 'git'
    } as never
    useAppStore.setState({
      repos: [repo],
      worktreesByRepo: {
        'repo-1': [
          { id: 'wt-1', repoId: 'repo-1', path: 'D:/repo', displayName: 'main', createdAt: 10 },
          { id: 'wt-2', repoId: 'repo-1', path: 'D:/repo-2', displayName: 'feat', createdAt: 20 }
        ] as never
      },
      lastVisitedAtByWorktreeId: {
        'wt-1': 500,
        'wt-2': 100
      }
    })

    let renderCount = 0
    function Tracked(): React.JSX.Element | null {
      renderCount += 1
      return <LandingRecentWorkspaces repos={[repo]} />
    }

    const { container } = render(<Tracked />)
    const labels = Array.from(container.querySelectorAll('button')).map((b) => b.textContent)
    expect(labels[0]).toContain('main')
    expect(labels[1]).toContain('feat')

    const beforeUnrelated = renderCount
    // Updating an unrelated/non-visible worktree visit timestamp must NOT rerender LandingRecentWorkspaces.
    act(() => {
      useAppStore.setState((s) => ({
        lastVisitedAtByWorktreeId: {
          ...s.lastVisitedAtByWorktreeId,
          'wt-unrelated-999': 999999
        }
      }))
    })
    expect(renderCount).toBe(beforeUnrelated)
  })
})

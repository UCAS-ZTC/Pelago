// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoCodeDeliverySummary } from '../../../shared/ztc-bots/pelago-code-delivery-contract'

const mocks = vi.hoisted(() => ({
  switchTier: vi.fn(),
  returnToTerminal: vi.fn(),
  activateWorktree: vi.fn().mockResolvedValue(undefined),
  setLeftOpen: vi.fn(),
  setLeftTab: vi.fn(),
  setRightAgentOpen: vi.fn(),
  getSession: vi.fn().mockReturnValue(null),
  updateDraft: vi.fn(),
  state: {
    worktreesByRepo: {} as Record<string, { id: string; repoId: string; path: string; removalState?: string }[]>,
    repos: [] as { id: string; worktreeBaseRef?: string }[],
    gitStatusByWorktree: {} as Record<string, unknown[]>,
    fetchWorktrees: vi.fn().mockResolvedValue(true),
    setGitStatus: vi.fn(),
    beginGitBranchCompareRequest: vi.fn(),
    setGitBranchCompareResult: vi.fn(),
    openAllDiffs: vi.fn(),
    openBranchAllDiffs: vi.fn()
  }
}))

vi.mock('@/store/index', () => ({
  useAppStore: { getState: () => mocks.state }
}))
vi.mock('@/components/app-rail/app-rail-navigation', () => ({
  returnToTerminalView: (...args: unknown[]) => mocks.returnToTerminal(...args)
}))
vi.mock('@/lib/workspace/activation/sidebar-worktree-activation', () => ({
  activateWorktreeFromSidebar: (...args: unknown[]) => mocks.activateWorktree(...args)
}))
vi.mock('./pelago-mode-workspace-memory', () => ({
  switchPelagoWorkspaceTier: (...args: unknown[]) => mocks.switchTier(...args)
}))
vi.mock('./pelago-ide-layout-store', () => ({
  setPelagoIdeLeftOpen: (...args: unknown[]) => mocks.setLeftOpen(...args),
  setPelagoIdeLeftTab: (...args: unknown[]) => mocks.setLeftTab(...args),
  setPelagoIdeRightAgentOpen: (...args: unknown[]) => mocks.setRightAgentOpen(...args)
}))
vi.mock('./pelago-ide-agent-session-registry', () => ({
  getPelagoIdeAgentSession: (...args: unknown[]) => mocks.getSession(...args),
  updatePelagoIdeAgentComposerDraft: (...args: unknown[]) => mocks.updateDraft(...args)
}))

import { openWorktreeDiffInEngineeringMode } from './pelago-engineering-review-jump'

function makeDelivery(overrides: Partial<PelagoCodeDeliverySummary> = {}): PelagoCodeDeliverySummary {
  return {
    worktreeId: 'repo-1::/tmp/wt-iso',
    repoId: 'repo-1',
    branch: 'feat/fix-math',
    baseRef: 'main',
    changedFileCount: 1,
    addedLines: 4,
    removedLines: 1,
    files: [{ path: 'math.js', status: 'modified', addedLines: 4, removedLines: 1 }],
    checks: [{ command: 'node --test', exitCode: 0 }],
    collectedAt: '2026-12-21T00:00:00.000Z',
    ...overrides
  }
}

describe('openWorktreeDiffInEngineeringMode', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.state.worktreesByRepo = {}
    mocks.state.repos = [{ id: 'repo-1', worktreeBaseRef: 'main' }]
    mocks.state.gitStatusByWorktree = {}
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        git: {
          status: vi.fn().mockResolvedValue({ entries: [], headOid: 'abc' }),
          branchCompare: vi.fn().mockResolvedValue({
            summary: { status: 'ready', baseRef: 'main', changedFiles: 1, compareVersion: 'v1' },
            entries: [{ path: 'math.js', status: 'modified' }]
          })
        }
      }
    })
  })

  it('refuses cleanly without switching modes or mutating drafts when the target worktree is missing', async () => {
    const ok = await openWorktreeDiffInEngineeringMode({
      codeDelivery: makeDelivery(),
      bindBotId: 'bot-dev-1'
    })
    expect(ok).toBe(false)
    expect(mocks.state.fetchWorktrees).toHaveBeenCalledWith('repo-1', {
      forceFresh: true,
      executionHostId: 'local'
    })
    expect(mocks.switchTier).not.toHaveBeenCalled()
    expect(mocks.updateDraft).not.toHaveBeenCalled()
    expect(mocks.state.openAllDiffs).not.toHaveBeenCalled()
  })

  it('hydrates live git status & branch compare before opening combined diff on first jump', async () => {
    const entry = { path: 'math.js', area: 'unstaged', status: 'modified' }
    mocks.state.worktreesByRepo = {
      'repo-1': [{ id: 'repo-1::/tmp/wt-iso', repoId: 'repo-1', path: '/tmp/wt-iso' }]
    }
    ;(window.api.git.status as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      entries: [entry],
      headOid: 'abc'
    })

    const ok = await openWorktreeDiffInEngineeringMode({
      codeDelivery: makeDelivery(),
      bindBotId: 'bot-dev-1'
    })

    expect(ok).toBe(true)
    expect(mocks.updateDraft).toHaveBeenCalledWith('local', 'repo-1::/tmp/wt-iso', {
      personaBotId: 'bot-dev-1'
    })
    expect(mocks.switchTier).toHaveBeenCalledWith('pro', { exitZen: true, skipRestore: true })
    expect(mocks.state.setGitStatus).toHaveBeenCalledWith('repo-1::/tmp/wt-iso', {
      entries: [entry],
      headOid: 'abc'
    })
    expect(mocks.state.beginGitBranchCompareRequest).toHaveBeenCalled()
    expect(mocks.state.setGitBranchCompareResult).toHaveBeenCalled()
    expect(mocks.state.openAllDiffs).toHaveBeenCalledWith(
      'repo-1::/tmp/wt-iso',
      '/tmp/wt-iso',
      undefined,
      undefined,
      [entry]
    )
  })

  it('hydrates branch compare and opens openBranchAllDiffs when all changes are committed', async () => {
    mocks.state.worktreesByRepo = {
      'repo-1': [{ id: 'repo-1::/tmp/wt-iso', repoId: 'repo-1', path: '/tmp/wt-iso' }]
    }

    const ok = await openWorktreeDiffInEngineeringMode({
      codeDelivery: makeDelivery(),
      bindBotId: 'bot-dev-1'
    })

    expect(ok).toBe(true)
    expect(mocks.state.setGitBranchCompareResult).toHaveBeenCalled()
    expect(mocks.state.openBranchAllDiffs).toHaveBeenCalledWith(
      'repo-1::/tmp/wt-iso',
      '/tmp/wt-iso',
      expect.objectContaining({ status: 'ready', changedFiles: 1 })
    )
  })
})

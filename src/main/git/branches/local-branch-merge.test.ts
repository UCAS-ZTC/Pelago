import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'

const mockExecCommand = vi.hoisted(() => vi.fn())
const mockGetConnection = vi.hoisted(() => vi.fn())
const mockConnectTarget = vi.hoisted(() => vi.fn())

vi.mock('../../ssh/remote-exec/remote-exec-command', () => {
  class FakeSshExitError extends Error {
    readonly exitCode: number
    readonly stdout: string
    constructor(message: string, exitCode: number, stdout = '') {
      super(message)
      this.exitCode = exitCode
      this.stdout = stdout
    }
  }
  return {
    execCommand: mockExecCommand,
    isSshCommandExitError: (err: unknown) => err instanceof FakeSshExitError,
    __FakeSshExitError: FakeSshExitError
  }
})

vi.mock('../../ssh/targets/ssh-target-registry', () => ({
  getSshConnectionManager: () => ({ getConnection: mockGetConnection }),
  connectRegisteredSshTarget: mockConnectTarget
}))

import * as remoteExec from '../../ssh/remote-exec/remote-exec-command'
import { GIT_BRANCH_METHODS } from '../../runtime/rpc/methods/source-control/git/git-branch-methods'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { RpcContext } from '../../runtime/rpc/core'
import { executeSshBranchMerge, previewSshBranchMerge } from './ssh-branch-merge'

describe('SSH branch merge & host-aware owner gate (R1-26)', () => {
  const sshConn = { getState: () => ({ status: 'connected' }) }

  beforeEach(() => {
    vi.clearAllMocks()
    mockGetConnection.mockReturnValue(sshConn)
    setRuntimeDesktopSurface(null)
  })

  afterEach(() => {
    setRuntimeDesktopSurface(null)
  })

  it('previews and merges an SSH isolated branch cleanly with checkout restore', async () => {
    const commands: string[] = []
    mockExecCommand.mockImplementation(async (_conn: unknown, cmd: string) => {
      commands.push(cmd)
      if (cmd.includes('symbolic-ref') && cmd.includes('HEAD') && !cmd.includes('origin/HEAD')) {
        return cmd.includes('/srv/repo-wt') ? 'feat/ssh-merge\n' : 'dev\n'
      }
      if (cmd.includes('show-ref')) { return '' }
      if (cmd.includes('worktree') && cmd.includes('--porcelain')) {
        return 'worktree /srv/repo\nbranch refs/heads/main\n\nworktree /srv/repo-wt\nbranch refs/heads/feat/ssh-merge\n'
      }
      if (cmd.includes('status') && cmd.includes('--porcelain')) { return '' }
      if (cmd.includes('rev-list') && cmd.includes('--count')) { return '0\t2\n' }
      if (cmd.includes('diff') && cmd.includes('--numstat')) { return '5\t1\tsrc/app.ts\n' }
      if (cmd.includes('diff') && cmd.includes('--name-status')) { return 'M\tsrc/app.ts\n' }
      if (cmd.includes('GIT_COMMITTER_IDENT')) { return 'Dev <dev@example.com> 1700000000 +0000\n' }
      if (cmd.includes('merge-tree')) { return 'deadbeef\n' }
      if (cmd.includes('rev-parse') && cmd.includes('HEAD')) { return 'abcdef1234567890\n' }
      return ''
    })

    const preview = await previewSshBranchMerge({
      targetId: 'prod-ssh',
      worktreeId: 'repo::/srv/repo-wt',
      worktreePath: '/srv/repo-wt',
      repoPath: '/srv/repo',
      isMainWorktree: false,
      targetBranch: 'main'
    })
    expect(preview.canMerge).toBe(true)
    expect(preview.aheadCount).toBe(2)
    expect(preview.files).toEqual([{ path: 'src/app.ts', status: 'M', addedLines: 5, removedLines: 1 }])

    const merged = await executeSshBranchMerge({
      targetId: 'prod-ssh',
      worktreeId: 'repo::/srv/repo-wt',
      worktreePath: '/srv/repo-wt',
      repoPath: '/srv/repo',
      isMainWorktree: false,
      targetBranch: 'main',
      keepTargetCheckedOut: false
    })
    expect(merged.ok).toBe(true)
    expect(merged.merged).toBe(true)
    expect(merged.mergedCommitSha).toBe('abcdef1234567890')
    expect(commands.some((c) => c.includes('checkout') && c.includes('dev'))).toBe(true)
  })

  it('reports target_dirty BEFORE source_dirty and detects merge conflicts via merge-tree', async () => {
    const FakeExitError = (remoteExec as unknown as {
      __FakeSshExitError: new (m: string, c: number, s?: string) => Error
    }).__FakeSshExitError

    mockExecCommand.mockImplementation(async (_conn: unknown, cmd: string) => {
      if (cmd.includes('symbolic-ref') && cmd.includes('HEAD') && !cmd.includes('origin/HEAD')) { return 'feat/conflict\n' }
      if (cmd.includes('show-ref')) { return '' }
      if (cmd.includes('worktree') && cmd.includes('--porcelain')) {
        return 'worktree /srv/repo\nbranch refs/heads/main\n'
      }
      if (cmd.includes('status') && cmd.includes('--porcelain')) { return ' M dirty.ts\n' }
      if (cmd.includes('rev-list') && cmd.includes('--count')) { return '1\t1\n' }
      if (cmd.includes('GIT_COMMITTER_IDENT')) { return 'Dev <dev@example.com> 1700000000 +0000\n' }
      if (cmd.includes('merge-tree')) {
        throw new FakeExitError('conflict', 1, 'CONFLICT (content): Merge conflict in src/a.ts\n')
      }
      return ''
    })

    const preview = await previewSshBranchMerge({
      targetId: 'prod-ssh',
      worktreeId: 'repo::/srv/repo-wt',
      worktreePath: '/srv/repo-wt',
      repoPath: '/srv/repo',
      isMainWorktree: false,
      targetBranch: 'main'
    })
    expect(preview.canMerge).toBe(false)
    expect(preview.blockedCode).toBe('target_dirty')
    expect(preview.hasConflicts).toBe(true)
    expect(preview.conflictFiles).toEqual(['src/a.ts'])
  })

  it('enforces host-aware owner gate: desktop rejects paired desktop with local_desktop_only; headless orcad allows authenticated paired desktop and blocks browser/agent', async () => {
    const runtime = {
      showManagedWorktree: vi.fn(async () => ({
        id: 'repo::/srv/repo-wt',
        repoId: 'repo',
        path: '/srv/repo-wt',
        isMainWorktree: false,
        baseRef: 'main'
      })),
      listRepos: vi.fn(() => [
        {
          id: 'repo',
          path: '/srv/repo',
          connectionId: 'prod-ssh',
          worktreeBaseRef: 'main'
        }
      ])
    } as unknown as OrcaRuntimeService

    mockExecCommand.mockImplementation(async (_conn: unknown, cmd: string) => {
      if (cmd.includes('symbolic-ref') && cmd.includes('HEAD') && !cmd.includes('origin/HEAD')) { return 'feat/gate\n' }
      if (cmd.includes('show-ref')) { return '' }
      if (cmd.includes('worktree') && cmd.includes('--porcelain')) { return 'worktree /srv/repo\nbranch refs/heads/main\n' }
      if (cmd.includes('status')) { return '' }
      if (cmd.includes('rev-list')) { return '0\t1\n' }
      if (cmd.includes('GIT_COMMITTER_IDENT')) { return 'Dev <dev@example.com>\n' }
      return ''
    })

    const previewMethod = GIT_BRANCH_METHODS.find((m) => m.name === 'git.previewLocalBranchMerge')!

    // Desktop Electron host (sendToRenderers defined): rejects paired desktop with local_desktop_only
    setRuntimeDesktopSurface({
      showNotification: () => false,
      hasWindow: () => false,
      hasLiveRenderer: () => false,
      sendToWindow: () => false,
      requestRenderer: () => Promise.reject(new Error('noop')),
      sendToRenderers: vi.fn()
    })
    const pairedDesktopCtx = {
      runtime,
      caller: { kind: 'paired-device' },
      pairedDeviceId: 'dev-1',
      callerScope: { kind: 'runtime-paired', browser: false }
    } as unknown as RpcContext
    await expect(
      previewMethod.handler({ worktree: 'id:repo::/srv/repo-wt' }, pairedDesktopCtx)
    ).rejects.toThrow(/local_desktop_only/)

    // Headless orcad host (sendToRenderers undefined): allows paired desktop, blocks browser & agent
    setRuntimeDesktopSurface(null)
    const okPreview = (await previewMethod.handler(
      { worktree: 'id:repo::/srv/repo-wt' },
      pairedDesktopCtx
    )) as { canMerge: boolean }
    expect(okPreview.canMerge).toBe(true)

    const pairedBrowserCtx = {
      runtime,
      caller: { kind: 'paired-device' },
      pairedDeviceId: 'web-1',
      callerScope: { kind: 'runtime-paired', browser: true }
    } as unknown as RpcContext
    await expect(
      previewMethod.handler({ worktree: 'id:repo::/srv/repo-wt' }, pairedBrowserCtx)
    ).rejects.toThrow()

    const agentCtx = {
      runtime,
      caller: { kind: 'paired-device', agent: 'pelago-direct' },
      pairedDeviceId: 'dev-1',
      callerScope: { kind: 'runtime-paired', browser: false }
    } as unknown as RpcContext
    await expect(
      previewMethod.handler({ worktree: 'id:repo::/srv/repo-wt' }, agentCtx)
    ).rejects.toThrow()
  })
})

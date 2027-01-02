import { getLocalProjectWorktreeGitOptions } from '../../workspaces/execution-host/project-runtime-git-options'
import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import {
  getRepoDialableSshTargetId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { isFolderRepo } from '../../../shared/repository/repo-kind'
import { joinWorktreeRelativePath } from '../../runtime/files/paths/runtime-relative-paths'
import {
  readIssueCommandUnlessWslStopped,
  REMOTE_ISSUE_COMMAND_PATH,
  writeIssueCommandUnlessWslStopped
} from '../../workspace-hooks/issue-command-file'
import { broadcastWhenWslDistroRunning } from '../preflight/preflight-wsl-refusal-retry'
import { resolveRepoForExecutionHost } from '../worktrees/repo-host-ownership'
import type { WorktreeIpcContext } from '../worktrees/worktree-ipc-context'
import { assertWslMoveRepoWritable } from '../../persistence/moving-wsl-projects/quiescence/wsl-move-scope-guard'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'

/** Route private command overrides to the owning host without changing shared hook settings. */
export function registerWorktreeHookFileHandlers(
  context: WorktreeIpcContext,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const { store } = context
  const trustedIpc = createTrustedIpcRegistrar(ipc)

  trustedIpc.handle(
    'hooks:readIssueCommand',
    'main-only',
    async (_event, args: { repoId: string; hostId?: ExecutionHostId; wakeWslDistro?: boolean }) => {
      const repo = resolveRepoForExecutionHost(store, args.repoId, args.hostId)
      if (!repo || isFolderRepo(repo)) {
        return {
          status: 'ok',
          localContent: null,
          sharedContent: null,
          effectiveContent: null,
          localFilePath: '',
          source: 'none' as const
        }
      }
      const connectionId = getRepoDialableSshTargetId(repo)
      if (connectionId) {
        return {
          status: 'error',
          localContent: null,
          sharedContent: null,
          effectiveContent: null,
          localFilePath: joinWorktreeRelativePath(repo.path, REMOTE_ISSUE_COMMAND_PATH),
          source: 'none' as const
        }
      }
      // Settings renders read this; only a launch (`wakeWslDistro`) may start a stopped distro.
      const result = await readIssueCommandUnlessWslStopped(repo.path, {
        wakeWslDistro: args.wakeWslDistro,
        gitOptions: () => getLocalProjectWorktreeGitOptions(store, repo)
      })
      if (result.refusedWslDistro) {
        // The Settings editor re-reads on this signal instead of staying read-only (#35778's pattern).
        broadcastWhenWslDistroRunning(result.refusedWslDistro, `issue-command:${repo.id}`)
      }
      return result
    }
  )

  trustedIpc.handle(
    'hooks:writeIssueCommand',
    'main-only',
    async (
      _event,
      args: { repoId: string; content: string; hostId?: ExecutionHostId; wakeWslDistro?: boolean }
    ) => {
      const repo = resolveRepoForExecutionHost(store, args.repoId, args.hostId)
      if (!repo || isFolderRepo(repo)) {
        return
      }
      assertWslMoveRepoWritable(store, repo)
      if (getRepoDialableSshTargetId(repo)) {
        throw new Error('Remote filesystem unavailable. Reconnect the SSH target before retrying.')
      }
      await writeIssueCommandUnlessWslStopped(
        repo.path,
        args.content,
        () => getLocalProjectWorktreeGitOptions(store, repo),
        { wakeWslDistro: args.wakeWslDistro }
      )
    }
  )
}

// Quick-prompt builder and workspace-kind / WSL helpers for PelagoIdeAgentPanel.
import type { Translate } from '@/i18n/use-translate'
import { basename } from '@/lib/path'
import { resolvePaneWslDistro } from '@/components/terminal-pane/host-state/terminal-pane-wsl-distro'
import type { AppState } from '@/store/types'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { parseWslUncPath } from '../../../shared/file-access/wsl-paths'
import { isGitRepoKind } from '../../../shared/repository/repo-kind'
import type { Worktree } from '../../../shared/worktree/types'

/** True when the workspace is a Git repository (excludes `folder:` workspaces and `kind: 'folder'` repos). */
export function isPelagoIdeGitWorkspace(
  state: Pick<AppState, 'repos' | 'getKnownWorktreeById'>,
  worktreeId: string | null,
  activeWorktree: Worktree | null,
  effectiveHostId: ExecutionHostId
): boolean {
  if (!worktreeId || worktreeId.startsWith('folder:')) {
    return false
  }
  const worktree =
    activeWorktree?.id === worktreeId
      ? activeWorktree
      : state.getKnownWorktreeById?.(worktreeId, effectiveHostId)
  const repoId = worktree?.repoId ?? worktreeId.split('::')[0]
  const repo = repoId ? state.repos.find((candidate) => candidate.id === repoId) : undefined
  return repo ? isGitRepoKind(repo) : true
}

/** Resolves the WSL distro name if a local worktree points inside WSL, otherwise null. */
export function resolvePelagoIdeWslDistro(
  state: AppState,
  worktreeId: string | null,
  activeWorktree: Worktree | null,
  effectiveHostId: ExecutionHostId
): string | null {
  if (effectiveHostId !== LOCAL_EXECUTION_HOST_ID || !worktreeId) {
    return null
  }
  const wtPath =
    activeWorktree?.id === worktreeId
      ? activeWorktree.path
      : (state.getKnownWorktreeById?.(worktreeId, effectiveHostId)?.path ??
        worktreeId.split('::')[1] ??
        '')
  return (
    resolvePaneWslDistro(state, worktreeId, wtPath) ??
    (wtPath ? (parseWslUncPath(wtPath)?.distro ?? null) : null)
  )
}

/** Builds context-aware starter prompts; omits Git diff prompts for plain non-Git folders. */
export function buildPelagoIdeAgentQuickPrompts({
  activeRelativePath,
  isGitWorkspace,
  t
}: {
  activeRelativePath: string | null
  isGitWorkspace: boolean
  t: Translate
}): string[] {
  const fileLabel = activeRelativePath ? basename(activeRelativePath) : null
  if (!isGitWorkspace) {
    return [
      fileLabel
        ? t('pelago.ide.promptExplainFile', 'Explain {{file}} and its key flow', {
            file: fileLabel
          })
        : t(
            'pelago.ide.promptFolderOverview',
            'Summarize the files and structure of this folder'
          ),
      t(
        'pelago.ide.promptReviewWorkspace',
        'Find key issues, TODOs, or improvements in this workspace'
      ),
      t(
        'pelago.ide.promptImproveWorkspace',
        'Draft or refine documentation and code in this folder'
      )
    ]
  }
  return [
    fileLabel
      ? t('pelago.ide.promptExplainFile', 'Explain {{file}} and its key flow', {
          file: fileLabel
        })
      : t('pelago.ide.promptRepoOverview', 'Summarize this repository structure'),
    t('pelago.ide.promptReviewDiff', 'Review current Git changes for bugs'),
    t('pelago.ide.promptWriteTests', 'Write focused unit tests for this module')
  ]
}

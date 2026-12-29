// Async git/folder diff stats, revert, stage-and-commit, and isolated worktree cleanup helpers for PelagoIdeTransactionReviewBar.
import { diffLines } from 'diff'
import {
  ORCA_EDITOR_EXTERNAL_FILE_CHANGE_EVENT,
  type EditorPathMutationTarget
} from '@/components/editor/autosave/editor-autosave'
import { translate } from '@/i18n/i18n'
import { getConnectionIdFromState } from '@/lib/workspace/ownership/connection-owner-resolution'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { closeStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-close'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { getRuntimeGitDiff } from '@/runtime/source-control/git/runtime-git-diff-client'
import { getRuntimeGitStatus } from '@/runtime/source-control/git/runtime-git-status-client'
import { commitRuntimeGit } from '@/runtime/source-control/git/runtime-git-sync-client'
import {
  bulkStageRuntimeGitPaths,
  discardRuntimeGitPath
} from '@/runtime/source-control/git/runtime-git-working-tree-client'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'
import type { RuntimeClientTarget } from '../../../shared/remote-runtime/host-catalog/runtime-client-target'

export type FileDiffStat = { added: number; removed: number }
export type DiffStatsSummary = {
  addedLines: number
  removedLines: number
  byPath: ReadonlyMap<string, FileDiffStat>
}

export const EMPTY_DIFF_STATS: DiffStatsSummary = {
  addedLines: 0,
  removedLines: 0,
  byPath: new Map()
}

function countChangedLines(originalText: string, modifiedText: string): FileDiffStat {
  let added = 0
  let removed = 0
  for (const part of diffLines(originalText, modifiedText)) {
    const count = part.count ?? 0
    if (part.added) {
      added += count
    } else if (part.removed) {
      removed += count
    }
  }
  return { added, removed }
}

function buildGitContext(worktreeId: string, worktreePath: string) {
  const state = useAppStore.getState()
  const envId = runtimeEnvironmentIdOrLocalUnlessTwin(state, worktreeId)
  const target = runtimeTargetForOwnerEnvironment(envId)
  const connectionId = getConnectionIdFromState(state, worktreeId) ?? undefined
  return { target, worktreeId, worktreePath, connectionId }
}

export async function refreshGitStatusForWorktree(
  worktreeId: string,
  worktreePath: string
): Promise<void> {
  try {
    const next = await getRuntimeGitStatus(buildGitContext(worktreeId, worktreePath))
    if (next && !next.readError) {
      useAppStore.getState().setGitStatus(worktreeId, next)
    }
  } catch {
    // Ignore transient status refresh failures.
  }
}

export async function computeGitDiffStats(
  worktreeId: string,
  worktreePath: string,
  entries: readonly GitStatusEntry[]
): Promise<DiffStatsSummary> {
  const ctx = buildGitContext(worktreeId, worktreePath)
  const byPath = new Map<string, FileDiffStat>()
  let addedLines = 0
  let removedLines = 0
  for (const entry of entries.slice(0, 20)) {
    try {
      const diff = await getRuntimeGitDiff(ctx, {
        filePath: entry.path,
        staged: entry.area === 'staged',
        oldPath: entry.oldPath
      })
      if (diff.kind === 'text') {
        const stat = countChangedLines(diff.originalContent, diff.modifiedContent)
        const prev = byPath.get(entry.path)
        byPath.set(entry.path, {
          added: (prev?.added ?? 0) + stat.added,
          removed: (prev?.removed ?? 0) + stat.removed
        })
        addedLines += stat.added
        removedLines += stat.removed
      }
    } catch {
      // Skip unreadable/oversized entry.
    }
  }
  return { addedLines, removedLines, byPath }
}

export async function revertSingleFileChange(
  worktreeId: string,
  worktreePath: string,
  entry: GitStatusEntry
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await discardRuntimeGitPath(buildGitContext(worktreeId, worktreePath), entry.path)
    await refreshGitStatusForWorktree(worktreeId, worktreePath)
    return { ok: true }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

export async function stageAndCommitWorktreeChanges(
  worktreeId: string,
  worktreePath: string,
  entries: readonly GitStatusEntry[],
  commitMessage: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const ctx = buildGitContext(worktreeId, worktreePath)
    const paths = [...new Set(entries.map((e) => e.path))]
    if (paths.length > 0) {
      await bulkStageRuntimeGitPaths(ctx, paths)
      const res = await commitRuntimeGit(ctx, commitMessage)
      if (!res.success) {
        return {
          ok: false,
          message: res.error ?? translate('pelago.ide.review.commitFailed', 'Failed to commit isolated worktree changes.')
        }
      }
      await refreshGitStatusForWorktree(worktreeId, worktreePath)
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

export function notifyExternalFileReload(
  worktreeId: string,
  worktreePath: string,
  relativePaths: readonly string[]
): void {
  if (typeof window === 'undefined' || !worktreePath) {
    return
  }
  const runtimeEnvironmentId = runtimeEnvironmentIdOrLocalUnlessTwin(
    useAppStore.getState(),
    worktreeId
  )
  for (const relPath of relativePaths) {
    const clean = relPath.replaceAll('\\', '/').replace(/^\/+/, '')
    if (!clean) {
      continue
    }
    window.dispatchEvent(
      new CustomEvent<EditorPathMutationTarget>(ORCA_EDITOR_EXTERNAL_FILE_CHANGE_EVENT, {
        detail: {
          worktreeId,
          worktreePath,
          relativePath: clean,
          ...(runtimeEnvironmentId ? { runtimeEnvironmentId } : {})
        }
      })
    )
  }
}

export async function discardIsolatedWorktree(
  targetWorktreeId: string,
  hostId: ExecutionHostId,
  sessionControl?: { target: RuntimeClientTarget | null; sessionId: string | null }
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    if (sessionControl?.target && sessionControl?.sessionId) {
      await closeStructuredAgentSession(sessionControl.target, sessionControl.sessionId).catch(
        () => undefined
      )
    }
    const res = await useAppStore
      .getState()
      .removeWorktree({ id: targetWorktreeId, executionHostId: hostId }, true)
    if (!res.ok) {
      return {
        ok: false,
        message: translate(
          'pelago.ide.review.worktreeRemoveFailed',
          'Failed to remove isolated worktree'
        )
      }
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

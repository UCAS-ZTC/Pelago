// Company Mode inline fix helpers for blocked local branch merges (save main project changes & set repo-local Git identity).
import { useState, type RefObject } from 'react'
import type { useTranslate } from '@/i18n/use-translate'
import { getConnectionIdFromState } from '@/lib/workspace/ownership/connection-owner-resolution'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { getRuntimeGitStatus } from '@/runtime/source-control/git/runtime-git-status-client'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import type {
  LocalBranchMergePreviewResult,
  SetLocalGitIdentityResult
} from '../../../shared/git/local-branch-merge-types'
import { getRepoIdFromWorktreeId } from '../../../shared/worktree/id'
import { stageAndCommitWorktreeChanges } from './pelago-ide-transaction-review-ops'

const MAX_DISPLAYED_DIRTY_FILES = 5

export type MainTargetWorktree = {
  id: string
  path: string
}

export function normalizeMergePath(raw: string | null | undefined): string {
  if (!raw) {
    return ''
  }
  const cleaned = raw.trim().replaceAll('\\', '/').replace(/\/+$/, '')
  return /^[a-zA-Z]:\//.test(cleaned) ? cleaned.toLowerCase() : cleaned
}

export function sanitizeLocalIdentityInput(raw: string): string {
  return raw.replace(/[\r\n<>\0]/g, '').trim()
}

export function resolveMainTargetWorktreeFromState(
  state: AppState,
  worktreeId: string,
  repoId: string | undefined,
  targetCheckoutPath: string | null
): MainTargetWorktree | null {
  const normalizedTarget = normalizeMergePath(targetCheckoutPath)
  if (!normalizedTarget) {
    return null
  }
  const worktreesByRepo = selectWorktreesByRepo(state)
  let resolvedRepoId = repoId?.trim() || ''
  if (!resolvedRepoId) {
    for (const [candidateRepoId, list] of Object.entries(worktreesByRepo)) {
      if (list.some((w) => w.id === worktreeId)) {
        resolvedRepoId = candidateRepoId
        break
      }
    }
  }
  if (!resolvedRepoId) {
    resolvedRepoId = getRepoIdFromWorktreeId(worktreeId) || ''
  }
  const repoWorktrees = resolvedRepoId ? (worktreesByRepo[resolvedRepoId] ?? []) : []
  const matchedInRepo = repoWorktrees.find((w) => normalizeMergePath(w.path) === normalizedTarget)
  if (matchedInRepo) {
    return matchedInRepo.isMainWorktree && matchedInRepo.id !== worktreeId
      ? { id: matchedInRepo.id, path: matchedInRepo.path }
      : null
  }
  const mainInRepo = repoWorktrees.find((w) => w.isMainWorktree && w.id !== worktreeId)
  if (mainInRepo) {
    return normalizeMergePath(mainInRepo.path) === normalizedTarget
      ? { id: mainInRepo.id, path: mainInRepo.path }
      : null
  }
  if (!resolvedRepoId) {
    for (const list of Object.values(worktreesByRepo)) {
      const match = list.find((w) => normalizeMergePath(w.path) === normalizedTarget)
      if (match) {
        return match.isMainWorktree && match.id !== worktreeId
          ? { id: match.id, path: match.path }
          : null
      }
    }
  }
  return null
}

// Returns a primitive string from the selector so Zustand snapshots stay referentially stable.
export function useMainTargetWorktree(
  worktreeId: string,
  repoId: string | undefined,
  targetCheckoutPath: string | null
): MainTargetWorktree | null {
  const encoded = useAppStore((state) => {
    const resolved = resolveMainTargetWorktreeFromState(
      state,
      worktreeId,
      repoId,
      targetCheckoutPath
    )
    return resolved ? `${resolved.id}\u0000${resolved.path}` : ''
  })
  if (!encoded) {
    return null
  }
  const sep = encoded.indexOf('\u0000')
  return sep > 0 ? { id: encoded.slice(0, sep), path: encoded.slice(sep + 1) } : null
}

export function buildTargetDirtyDisplayList(
  preview: LocalBranchMergePreviewResult,
  fallbackPaths: readonly string[]
): { files: string[]; remainingCount: number } {
  const source =
    preview.targetDirtyFiles && preview.targetDirtyFiles.length > 0
      ? preview.targetDirtyFiles
      : fallbackPaths
  const unique: string[] = []
  const seen = new Set<string>()
  for (const raw of source) {
    const normalized = raw.replaceAll('\\', '/').trim()
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized)
      unique.push(normalized)
    }
  }
  const files = unique.slice(0, MAX_DISPLAYED_DIRTY_FILES)
  const total = Math.max(preview.targetDirtyCount, unique.length)
  const remainingCount = files.length > 0 ? Math.max(0, total - files.length) : 0
  return { files, remainingCount }
}

export async function saveMainProjectChanges({
  worktreeId,
  repoId,
  targetCheckoutPath,
  commitMessage,
  fallbackError
}: {
  worktreeId: string
  repoId?: string
  targetCheckoutPath: string | null
  commitMessage: string
  fallbackError: string
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const state = useAppStore.getState()
  const mainWt = resolveMainTargetWorktreeFromState(state, worktreeId, repoId, targetCheckoutPath)
  if (!mainWt) {
    return { ok: false, message: fallbackError }
  }
  try {
    const mainEnvId = runtimeEnvironmentIdOrLocalUnlessTwin(state, mainWt.id)
    const mainTarget = runtimeTargetForOwnerEnvironment(mainEnvId)
    const connectionId = getConnectionIdFromState(state, mainWt.id) ?? undefined
    const liveStatus = await getRuntimeGitStatus({
      target: mainTarget,
      worktreeId: mainWt.id,
      worktreePath: mainWt.path,
      connectionId
    })
    if (liveStatus.readError) {
      return { ok: false, message: liveStatus.readError }
    }
    state.setGitStatus?.(mainWt.id, liveStatus)
    if (liveStatus.entries.length === 0) {
      return { ok: true }
    }
    return await stageAndCommitWorktreeChanges(
      mainWt.id,
      mainWt.path,
      liveStatus.entries,
      commitMessage
    )
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : fallbackError }
  }
}

export async function setLocalGitIdentityForWorktree({
  worktreeId,
  name,
  fallbackError
}: {
  worktreeId: string
  name: string
  fallbackError: string
}): Promise<{ ok: true; result: SetLocalGitIdentityResult } | { ok: false; message: string }> {
  try {
    const envId = runtimeEnvironmentIdOrLocalUnlessTwin(useAppStore.getState(), worktreeId)
    const target = runtimeTargetForOwnerEnvironment(envId)
    const result = await callRuntimeRpc<SetLocalGitIdentityResult>(
      target,
      'git.setLocalIdentity',
      {
        worktree: `id:${worktreeId}`,
        name
      }
    )
    return { ok: true, result }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : fallbackError }
  }
}

export function useCompanyMergeFixActions({
  worktreeId,
  repoId,
  preview,
  merging,
  mountedRef,
  refreshPreview,
  t
}: {
  worktreeId: string
  repoId?: string
  preview: LocalBranchMergePreviewResult | null
  merging: boolean
  mountedRef: RefObject<boolean>
  refreshPreview: () => Promise<void>
  t: ReturnType<typeof useTranslate>
}) {
  const [fixing, setFixing] = useState(false)
  const [fixError, setFixError] = useState<string | null>(null)
  const busy = merging || fixing

  const runFix = async (action: () => Promise<{ ok: true } | { ok: false; message: string }>) => {
    if (!preview || busy) {
      return
    }
    setFixing(true)
    setFixError(null)
    const res = await action()
    if (!mountedRef.current) {
      return
    }
    if (res.ok) {
      await refreshPreview()
    } else {
      setFixError(res.message)
    }
    if (mountedRef.current) {
      setFixing(false)
    }
  }

  const handleSaveMainProjectChanges = () =>
    runFix(() =>
      saveMainProjectChanges({
        worktreeId,
        repoId,
        targetCheckoutPath: preview?.targetCheckoutPath ?? null,
        commitMessage: t(
          'pelago.acceptCode.saveMainProjectCommitMessage',
          'Save changes in main project'
        ),
        fallbackError: t(
          'pelago.acceptCode.saveMainProjectFailed',
          'Could not save the changes in your main project.'
        )
      })
    )

  const handleSetLocalIdentity = (name: string) =>
    runFix(() =>
      setLocalGitIdentityForWorktree({
        worktreeId,
        name,
        fallbackError: t(
          'pelago.acceptCode.identitySaveFailed',
          'Could not save this name for this project.'
        )
      })
    )

  return {
    fixing,
    fixError,
    setFixError,
    handleSaveMainProjectChanges,
    handleSetLocalIdentity
  }
}

// Lazy workspace option lookup for SOP Pipelines (no permanent Zustand hot-map subscriptions) + non-Git folder label deduplication.
import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStore } from '@/store/index'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  toSshExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { isFolderRepo } from '../../../../shared/repository/repo-kind'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { PelagoPipelinesRpcTarget } from './pelago-pipelines-client'

export const SHARED_EXPORTS_WORKTREE_VALUE = '__shared_exports__'

export type PelagoPipelineWorkspaceOption = {
  id: string
  label: string
}

type AppStoreSnapshot = ReturnType<typeof useAppStore.getState>

export function resolvePipelineTargetHostId(
  target: PelagoPipelinesRpcTarget | undefined,
  fallbackHostId: ExecutionHostId
): ExecutionHostId {
  return target ? getRuntimeTargetHostId(target) : fallbackHostId
}

function formatPipelineRepoWorktreeLabel(
  repo: AppStoreSnapshot['repos'][number],
  wt: NonNullable<AppStoreSnapshot['worktreesByRepo'][string]>[number],
  folderKindLabel: string
): string {
  const repoName = repo.displayName.trim()
  const wtName = (wt.displayName || wt.branch || wt.path || '').trim()
  if (isFolderRepo(repo)) {
    const baseName = repoName || wtName
    return `${baseName} (${folderKindLabel})`
  }
  if (!repoName) {
    return wtName
  }
  if (!wtName || wtName === repoName) {
    const cleanBranch = wt.branch?.replace(/^refs\/heads\//, '').trim() ?? ''
    return cleanBranch && cleanBranch !== repoName ? `${repoName} / ${cleanBranch}` : repoName
  }
  return `${repoName} / ${wtName}`
}

/** Reads workspace options lazily from Zustand getState() to avoid permanent hot-map subscriptions. */
export function readPelagoPipelineWorkspaceOptions(
  hostId: ExecutionHostId,
  folderKindLabel = 'Folder'
): PelagoPipelineWorkspaceOption[] {
  const state = useAppStore.getState?.()
  if (!state) {
    return []
  }
  const options: PelagoPipelineWorkspaceOption[] = []
  for (const repo of state.repos ?? []) {
    const repoHostId = getRepoExecutionHostId(repo)
    for (const wt of state.worktreesByRepo?.[repo.id] ?? []) {
      if (wt.isArchived) {
        continue
      }
      const wtHostId = wt.hostId ?? repoHostId
      if (wtHostId === hostId) {
        options.push({
          id: wt.id,
          label: formatPipelineRepoWorktreeLabel(repo, wt, folderKindLabel)
        })
      }
    }
  }
  for (const folder of state.folderWorkspaces ?? []) {
    if (folder.isArchived) {
      continue
    }
    const folderHostId =
      folder.executionHostId ??
      (folder.connectionId ? toSshExecutionHostId(folder.connectionId) : LOCAL_EXECUTION_HOST_ID)
    if (folderHostId === hostId) {
      const baseName = (folder.name || folder.folderPath).trim()
      options.push({
        id: folderWorkspaceKey(folder.id),
        label: `${baseName} (${folderKindLabel})`
      })
    }
  }
  return options
}

export function usePelagoPipelineWorkspaceOptions(hostId: ExecutionHostId): {
  options: PelagoPipelineWorkspaceOption[]
  defaultWorktreeId: string | null
} {
  const t = useTranslate()
  const folderKindLabel = t('pelago.repoKind.folder', 'Folder')

  return useMemo(() => {
    // Default to unbound (_shared/exports/) rather than auto-selecting the sidebar's active workspace (e.g. home dir `~`).
    return {
      options: readPelagoPipelineWorkspaceOptions(hostId, folderKindLabel),
      defaultWorktreeId: null
    }
  }, [folderKindLabel, hostId])
}

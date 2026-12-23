// One-click "Merge into main" toolbar action for local isolated worktree branches in Engineering Mode.
import { useState } from 'react'
import { GitMerge } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { findWorktreeById } from '@/store/github/refresh/worktree-refresh'
import { useAppStore } from '@/store/index'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../shared/execution-host/execution-host'
import { PelagoLocalBranchMergeDialog } from './PelagoLocalBranchMergeDialog'

/** Primitive selector returning the local Git repoId when `worktreeId` is a local isolated branch, else `null`. */
export function useLocalBranchMergeRepoId(worktreeId: string | null | undefined): string | null {
  return useAppStore((state) => {
    if (!worktreeId) {
      return null
    }
    const wt = findWorktreeById(state, worktreeId, LOCAL_EXECUTION_HOST_ID)
    if (!wt || wt.isMainWorktree || !wt.branch || wt.runtimeOwnerEnvironmentId) {
      return null
    }
    const hostId = wt.hostId ?? LOCAL_EXECUTION_HOST_ID
    if (hostId !== LOCAL_EXECUTION_HOST_ID) {
      return null
    }
    const repo = state.repos.find((r) => r.id === wt.repoId)
    if (
      !repo ||
      repo.connectionId ||
      repo.orcadRetained ||
      repo.kind === 'folder' ||
      getRepoExecutionHostId(repo) !== LOCAL_EXECUTION_HOST_ID
    ) {
      return null
    }
    return wt.repoId
  })
}

export function PelagoLocalBranchMergeButton({
  worktreeId,
  className
}: {
  worktreeId: string | null | undefined
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const repoId = useLocalBranchMergeRepoId(worktreeId)

  if (!worktreeId || !repoId) {
    return null
  }

  return (
    <>
      <Button
        type="button"
        size="xs"
        variant="default"
        data-pelago-local-merge-btn={worktreeId}
        className={className}
        onClick={() => setOpen(true)}
      >
        <GitMerge className="size-3 shrink-0" aria-hidden />
        <span>{t('pelago.ide.localMerge.mergeIntoMainBtn', 'Merge into main')}</span>
      </Button>
      <PelagoLocalBranchMergeDialog
        open={open}
        worktreeId={worktreeId}
        repoId={repoId}
        onOpenChange={setOpen}
      />
    </>
  )
}

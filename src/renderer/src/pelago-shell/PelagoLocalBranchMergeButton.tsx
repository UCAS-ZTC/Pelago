// One-click "Merge into <target>" toolbar action for local isolated worktree branches in Engineering Mode.
import { useState } from 'react'
import { GitMerge } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { findWorktreeById } from '@/store/github/refresh/worktree-refresh'
import { useAppStore } from '@/store/index'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../shared/execution-host/execution-host'
import { PelagoLocalBranchMergeDialog } from './PelagoLocalBranchMergeDialog'

function stripRemotePrefix(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim()
  if (!trimmed) {
    return ''
  }
  return trimmed
    .replace(/^refs\/remotes\/[^/]+\//, '')
    .replace(/^refs\/heads\//, '')
    .replace(/^origin\//, '')
    .trim()
}

/** Primitive selector returning `<repoId>|<targetBranch>|<detached:0|1>` for local isolated worktrees, else `null`. */
function useLocalBranchMergeMeta(worktreeId: string | null | undefined): string | null {
  return useAppStore((state) => {
    if (!worktreeId) {
      return null
    }
    const wt = findWorktreeById(state, worktreeId, LOCAL_EXECUTION_HOST_ID)
    if (!wt || wt.isMainWorktree || wt.runtimeOwnerEnvironmentId) {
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
    const mainWt = state.worktreesByRepo[wt.repoId]?.find((w) => w.isMainWorktree)
    const targetBranch =
      stripRemotePrefix(wt.baseRef) ||
      stripRemotePrefix(repo.worktreeBaseRef) ||
      stripRemotePrefix(mainWt?.branch) ||
      'main'
    const isDetached = !wt.branch?.trim() ? '1' : '0'
    return `${wt.repoId}\u0000${targetBranch}\u0000${isDetached}`
  })
}

/** Primitive selector returning the local Git repoId when `worktreeId` is a named local isolated branch, else `null`. */
export function useLocalBranchMergeRepoId(worktreeId: string | null | undefined): string | null {
  const encoded = useLocalBranchMergeMeta(worktreeId)
  if (!encoded) {
    return null
  }
  const [repoId, , detached] = encoded.split('\u0000')
  return detached === '0' && repoId ? repoId : null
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
  const encoded = useLocalBranchMergeMeta(worktreeId)

  if (!worktreeId || !encoded) {
    return null
  }
  const [repoId, targetBranch, detachedFlag] = encoded.split('\u0000')
  if (!repoId) {
    return null
  }
  const isDetached = detachedFlag === '1'
  const resolvedTarget = targetBranch || 'main'

  if (isDetached) {
    const reason = t(
      'pelago.ide.localMerge.detachedHeadTooltip',
      'Detached HEAD — switch to or create a named branch before merging locally.'
    )
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex" title={reason}>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled
                data-pelago-local-merge-btn={worktreeId}
                data-pelago-local-merge-detached="true"
                className={className}
              >
                <GitMerge className="size-3 shrink-0" aria-hidden />
                <span>
                  {t('pelago.ide.localMerge.mergeIntoBranchBtn', 'Merge into {{branch}}', {
                    branch: resolvedTarget
                  })}
                </span>
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {reason}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    )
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
        <span>
          {t('pelago.ide.localMerge.mergeIntoBranchBtn', 'Merge into {{branch}}', {
            branch: resolvedTarget
          })}
        </span>
      </Button>
      <PelagoLocalBranchMergeDialog
        open={open}
        worktreeId={worktreeId}
        repoId={repoId}
        defaultTargetBranch={resolvedTarget}
        onOpenChange={setOpen}
      />
    </>
  )
}

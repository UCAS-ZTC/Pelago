// Plain-language Company Mode actions ("Use these changes" + "See the changes") for isolated Git code deliveries.
import { useEffect, useRef, useState } from 'react'
import { Check, FileDiff, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { getConnectionIdFromState } from '@/lib/workspace/ownership/connection-owner-resolution'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { getRuntimeGitStatus } from '@/runtime/source-control/git/runtime-git-status-client'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../shared/execution-host/execution-host'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'
import { parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { getRepoIdFromWorktreeId } from '../../../shared/worktree/id'
import { isWorktreeRetiredByRemoval } from '../../../shared/worktree/removal/removal-visibility'
import type { Worktree } from '../../../shared/worktree/types'
import type {
  PelagoCodeDeliveryCheck,
  PelagoCodeDeliveryFileStat,
  PelagoCodeDeliverySummary
} from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import { openWorktreeDiffInEngineeringMode } from './pelago-engineering-review-jump'
import { PelagoLocalBranchMergeDialog } from './PelagoLocalBranchMergeDialog'

export type PelagoAcceptCodeDeliveryInput = {
  worktreeId: string
  repoId?: string | null
  repoName?: string | null
  worktreePath?: string | null
  branch?: string | null
  baseRef?: string | null
  changedFileCount?: number
  addedLines?: number
  removedLines?: number
  files?: readonly PelagoCodeDeliveryFileStat[]
  checks?: readonly PelagoCodeDeliveryCheck[]
  mergedIntoBranch?: string | null
  worktreeRemoved?: boolean
  collectedAt?: string
}

type PreparedDialogState = {
  worktreeId: string
  worktreePath: string | null
  pendingDirtyEntries: readonly GitStatusEntry[]
}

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

function basenameOfPath(rawPath: string | null | undefined): string {
  const cleaned = rawPath?.replace(/[\\/]+$/, '').trim()
  if (!cleaned) {
    return ''
  }
  return cleaned.split(/[\\/]/).at(-1)?.trim() ?? ''
}

function findWorktreeInState(state: AppState, worktreeId: string): Worktree | null {
  let fallbackMatch: Worktree | null = null
  for (const list of Object.values(state.worktreesByRepo ?? {})) {
    for (const wt of list) {
      if (wt.id !== worktreeId) {
        continue
      }
      const isLocalWt =
        !wt.runtimeOwnerEnvironmentId && (!wt.hostId || wt.hostId === LOCAL_EXECUTION_HOST_ID)
      if (isLocalWt) {
        return wt
      }
      fallbackMatch ??= wt
    }
  }
  if (fallbackMatch) {
    return fallbackMatch
  }
  return state.getKnownWorktreeById?.(worktreeId, LOCAL_EXECUTION_HOST_ID) ?? null
}

// Returns a primitive string so Zustand selector snapshots stay referentially stable.
function useStoreWorktreeMeta(worktreeId: string, repoIdHint?: string | null): string {
  return useAppStore((state) => {
    if (!worktreeId) {
      return ''
    }
    const wt = findWorktreeInState(state, worktreeId)
    const resolvedRepoId =
      repoIdHint?.trim() || wt?.repoId || getRepoIdFromWorktreeId(worktreeId) || ''
    const repo = resolvedRepoId
      ? (state.repos ?? []).find((r) => r.id === resolvedRepoId)
      : undefined
    const isRemoteWt = Boolean(
      wt &&
        (wt.runtimeOwnerEnvironmentId || (wt.hostId && wt.hostId !== LOCAL_EXECUTION_HOST_ID))
    )
    const isRemoteOrFolderRepo = Boolean(
      repo &&
        (repo.connectionId ||
          repo.orcadRetained ||
          repo.kind === 'folder' ||
          getRepoExecutionHostId(repo) !== LOCAL_EXECUTION_HOST_ID)
    )
    const isMainWt = Boolean(wt?.isMainWorktree)
    const isRetired = Boolean(wt && isWorktreeRetiredByRemoval(wt))
    const mainWt = resolvedRepoId
      ? (state.worktreesByRepo?.[resolvedRepoId] ?? []).find((w) => w.isMainWorktree)
      : undefined
    const targetBranch =
      stripRemotePrefix(wt?.baseRef) ||
      stripRemotePrefix(repo?.worktreeBaseRef) ||
      stripRemotePrefix(mainWt?.branch) ||
      ''
    const repoName = repo?.displayName?.trim() || basenameOfPath(repo?.path) || ''
    const flags = `${isRemoteWt || isRemoteOrFolderRepo ? '1' : '0'}${isMainWt ? '1' : '0'}${isRetired ? '1' : '0'}`
    return `${wt?.path ?? ''}\u0000${resolvedRepoId}\u0000${repoName}\u0000${targetBranch}\u0000${flags}`
  })
}

export function PelagoAcceptCodeActions({
  delivery,
  isLocal,
  isRunning = false,
  worktreeMissing = false,
  disabled = false,
  commitTitle,
  bindBotId = null,
  awaitingTaskAcceptance = false,
  onAccepted
}: {
  delivery: PelagoAcceptCodeDeliveryInput
  isLocal: boolean
  isRunning?: boolean
  worktreeMissing?: boolean
  disabled?: boolean
  commitTitle?: string | null
  bindBotId?: string | null
  awaitingTaskAcceptance?: boolean
  onAccepted?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const worktreeId = delivery.worktreeId.trim()
  const encodedMeta = useStoreWorktreeMeta(worktreeId, delivery.repoId)
  const [storeWtPath = '', storeRepoId = '', storeRepoName = '', storeTargetBranch = '', flags = '000'] =
    encodedMeta ? encodedMeta.split('\u0000') : []
  const isRemoteOrNonGit = flags[0] === '1'
  const isMainWorktree = flags[1] === '1'
  const isStoreRetired = flags[2] === '1'

  const [preparingMerge, setPreparingMerge] = useState(false)
  const [openingDiff, setOpeningDiff] = useState(false)
  const [mergeDialogOpen, setMergeDialogOpen] = useState(false)
  const [dialogPrep, setDialogPrep] = useState<PreparedDialogState | null>(null)
  const [acceptedWorktreeId, setAcceptedWorktreeId] = useState<string | null>(null)
  const [retiredWorktreeId, setRetiredWorktreeId] = useState<string | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  if (!worktreeId) {
    return null
  }

  const isFolderKey = parseWorkspaceKey(worktreeId)?.type === 'folder'
  const isGitLocalEligible = isLocal && !isFolderKey && !isRemoteOrNonGit && !isMainWorktree
  const isMerged = acceptedWorktreeId === worktreeId || Boolean(delivery.mergedIntoBranch?.trim())
  const isCleanedUp =
    retiredWorktreeId === worktreeId ||
    delivery.worktreeRemoved === true ||
    worktreeMissing ||
    isStoreRetired

  if (isMerged) {
    return (
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <Badge variant="success" data-pelago-accept-code-applied={worktreeId}>
          <Check className="size-3 shrink-0" aria-hidden />
          <span>{t('pelago.acceptCode.appliedBadge', 'Applied')}</span>
        </Badge>
      </div>
    )
  }

  // A removed copy does not tell whether its changes were used, so never call them applied.
  if (isCleanedUp && !isRunning) {
    return (
      <p className="text-3xs text-muted-foreground">
        {t('pelago.acceptCode.copyRemoved', 'The separate copy with these changes has been removed.')}
      </p>
    )
  }

  if (!isGitLocalEligible || isCleanedUp) {
    return null
  }

  const resolvedRepoId = storeRepoId || delivery.repoId?.trim() || undefined
  const resolvedProjectName = delivery.repoName?.trim() || storeRepoName || undefined
  const resolvedTargetBranch =
    stripRemotePrefix(delivery.baseRef) || storeTargetBranch || undefined
  const resolvedWorktreePath = delivery.worktreePath?.trim() || storeWtPath || null
  const cleanCommitTitle = commitTitle?.replace(/[\r\n]+/g, ' ').trim()
  const autoCommitMessage =
    cleanCommitTitle ||
    delivery.branch?.trim() ||
    t('pelago.acceptCode.defaultCommitMessage', 'Apply code changes')

  const handleOpenAcceptDialog = async () => {
    if (preparingMerge || disabled || isRunning) {
      return
    }
    setPreparingMerge(true)
    try {
      let wtPath = resolvedWorktreePath
      const initialState = useAppStore.getState()
      if (!wtPath && resolvedRepoId && typeof initialState.fetchWorktrees === 'function') {
        await initialState
          .fetchWorktrees(resolvedRepoId, {
            forceFresh: true,
            executionHostId: LOCAL_EXECUTION_HOST_ID
          })
          .catch(() => undefined)
        if (!mountedRef.current) {
          return
        }
        const refreshedWt = findWorktreeInState(useAppStore.getState(), worktreeId)
        if (refreshedWt && isWorktreeRetiredByRemoval(refreshedWt)) {
          setRetiredWorktreeId(worktreeId)
          onAccepted?.()
          return
        }
        wtPath = refreshedWt?.path ?? wtPath
      }

      const latestState = useAppStore.getState()
      let dirtyEntries: readonly GitStatusEntry[] =
        latestState.gitStatusByWorktree?.[worktreeId] ?? []
      if (wtPath) {
        const envId = runtimeEnvironmentIdOrLocalUnlessTwin(latestState, worktreeId)
        const runtimeTarget = runtimeTargetForOwnerEnvironment(envId)
        const connectionId = getConnectionIdFromState(latestState, worktreeId) ?? undefined
        const liveStatus = await getRuntimeGitStatus({
          target: runtimeTarget,
          worktreeId,
          worktreePath: wtPath,
          connectionId
        }).catch(() => null)
        if (!mountedRef.current) {
          return
        }
        if (liveStatus && !liveStatus.readError) {
          latestState.setGitStatus?.(worktreeId, liveStatus)
          dirtyEntries = liveStatus.entries
        }
      }

      setDialogPrep({
        worktreeId,
        worktreePath: wtPath,
        pendingDirtyEntries: dirtyEntries
      })
      setMergeDialogOpen(true)
    } finally {
      if (mountedRef.current) {
        setPreparingMerge(false)
      }
    }
  }

  const handleSeeChanges = async () => {
    if (openingDiff || disabled) {
      return
    }
    setOpeningDiff(true)
    try {
      const codeDelivery: PelagoCodeDeliverySummary = {
        worktreeId,
        ...(resolvedRepoId ? { repoId: resolvedRepoId } : {}),
        ...(resolvedProjectName ? { repoName: resolvedProjectName } : {}),
        ...(resolvedWorktreePath ? { worktreePath: resolvedWorktreePath } : {}),
        branch: delivery.branch?.trim() || 'HEAD',
        ...(delivery.baseRef?.trim() ? { baseRef: delivery.baseRef.trim() } : {}),
        changedFileCount: delivery.changedFileCount ?? 0,
        addedLines: delivery.addedLines ?? 0,
        removedLines: delivery.removedLines ?? 0,
        files: delivery.files ? [...delivery.files] : [],
        checks: delivery.checks ? [...delivery.checks] : [],
        collectedAt: delivery.collectedAt || new Date().toISOString()
      }
      const opened = await openWorktreeDiffInEngineeringMode({
        codeDelivery,
        bindBotId
      }).catch(() => false)
      if (!opened) {
        toast.error(
          t(
            'pelago.acceptCode.seeChangesFailed',
            'Could not open these changes — the copy may have been removed.'
          )
        )
      }
    } finally {
      if (mountedRef.current) {
        setOpeningDiff(false)
      }
    }
  }

  const activeDialogOpen = mergeDialogOpen && dialogPrep?.worktreeId === worktreeId
  const successToastMessage = awaitingTaskAcceptance
    ? t(
        'pelago.acceptCode.appliedWithAcceptanceToast',
        'The changes are now in your project. The task itself still waits for you to accept it.'
      )
    : t('pelago.acceptCode.appliedToast', 'The changes are now in your project.')

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
      {!isRunning ? (
        <Button
          type="button"
          size="xs"
          variant="default"
          disabled={disabled || preparingMerge}
          data-pelago-accept-code-use={worktreeId}
          onClick={() => void handleOpenAcceptDialog()}
          className="shrink-0"
        >
          {preparingMerge ? (
            <Loader2 className="size-3 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <Check className="size-3 shrink-0" aria-hidden />
          )}
          <span>{t('pelago.acceptCode.useChangesBtn', 'Use these changes')}</span>
        </Button>
      ) : null}
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={disabled || openingDiff}
        data-pelago-accept-code-view={worktreeId}
        onClick={() => void handleSeeChanges()}
        className="shrink-0"
      >
        <FileDiff className="size-3 shrink-0" aria-hidden />
        <span>{t('pelago.acceptCode.seeChangesBtn', 'See the changes')}</span>
      </Button>
      {activeDialogOpen ? (
        <PelagoLocalBranchMergeDialog
          open
          audience="company"
          worktreeId={worktreeId}
          worktreePath={dialogPrep.worktreePath}
          repoId={resolvedRepoId}
          defaultTargetBranch={resolvedTargetBranch}
          projectName={resolvedProjectName}
          changedFileCountHint={delivery.changedFileCount}
          pendingDirtyEntries={dialogPrep.pendingDirtyEntries}
          autoCommitMessage={autoCommitMessage}
          successToastMessage={successToastMessage}
          onMerged={() => {
            setAcceptedWorktreeId(worktreeId)
            onAccepted?.()
          }}
          onOpenChange={(next) => {
            if (!next) {
              setMergeDialogOpen(false)
            }
          }}
        />
      ) : null}
    </div>
  )
}

// Transactional multi-file review bar mounted above the Unified AI Composer (scoped to active thread's target worktree or workspace root).
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronDown, ChevronRight, FileDiff, GitBranch, GitMerge, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { openUncommittedEntry } from '@/components/right-sidebar/source-control/listing/open-uncommitted-entry'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { getFolderSnapshotStatusDiff, rollbackFolderSnapshot } from '@/runtime/filesystem/folder-snapshot-client'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { useAppStore } from '@/store/index'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'
import type { RuntimeClientTarget } from '../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import {
  openFolderSnapshotFileDiffTab,
  openPelagoIdeReviewChanges,
  type FolderSnapshotReviewEntry
} from './pelago-ide-agent-review'
import type { PelagoIdeAgentThreadRecord } from './pelago-ide-agent-session-registry'
import { PelagoIdeReviewFileList } from './PelagoIdeReviewFileList'
import {
  computeGitDiffStats,
  discardIsolatedWorktree,
  EMPTY_DIFF_STATS,
  notifyExternalFileReload,
  refreshGitStatusForWorktree,
  revertSingleFileChange,
  type DiffStatsSummary
} from './pelago-ide-transaction-review-ops'
import { PelagoLocalBranchMergeDialog } from './PelagoLocalBranchMergeDialog'
import { fetchLocalBranchMergePreview } from './pelago-local-merge-dialog-parts'

const EMPTY_GIT_ENTRIES: readonly GitStatusEntry[] = []

function MaybeTooltip({
  tip,
  children
}: {
  tip: string | null
  children: React.JSX.Element
}): React.JSX.Element {
  if (!tip) {
    return children
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">{children}</span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {tip}
      </TooltipContent>
    </Tooltip>
  )
}

export function PelagoIdeTransactionReviewBar({
  workspaceWorktreeId,
  hostId,
  target = null,
  activeThread,
  isGitWorkspace,
  onWorktreeCleared
}: {
  workspaceWorktreeId: string | null
  hostId: ExecutionHostId
  target?: RuntimeClientTarget | null
  activeThread: PelagoIdeAgentThreadRecord | null
  isGitWorkspace: boolean
  onWorktreeCleared: (threadId: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const isWorktreeThread =
    activeThread?.executionTarget === 'worktree' && Boolean(activeThread.targetWorktreeId)
  const effectiveWorktreeId = isWorktreeThread
    ? (activeThread?.targetWorktreeId ?? workspaceWorktreeId)
    : workspaceWorktreeId

  const rawGitEntries = useAppStore((s) =>
    effectiveWorktreeId ? s.gitStatusByWorktree[effectiveWorktreeId] : undefined
  )
  const gitEntries = rawGitEntries ?? EMPTY_GIT_ENTRIES
  const effectiveWorktree = useAppStore((s) =>
    effectiveWorktreeId ? (s.getKnownWorktreeById?.(effectiveWorktreeId, hostId) ?? null) : null
  )
  const folderPath = useAppStore((s) => {
    if (!effectiveWorktreeId) { return null }
    const parsed = parseWorkspaceKey(effectiveWorktreeId)
    return parsed?.type === 'folder'
      ? (selectFolderWorkspaces(s)?.find((f) => f.id === parsed.folderWorkspaceId)?.folderPath ?? null)
      : null
  })
  const effectiveWorktreePath = effectiveWorktree?.path ?? folderPath ?? null
  const effectiveRepoId = effectiveWorktree?.repoId ?? effectiveWorktreeId?.split('::')[0] ?? undefined

  const [expanded, setExpanded] = useState(false)
  const [confirmDiscardWorktree, setConfirmDiscardWorktree] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [mergeDialogOpen, setMergeDialogOpen] = useState(false)
  const [diffStats, setDiffStats] = useState<DiffStatsSummary>(EMPTY_DIFF_STATS)
  const [worktreeAheadCount, setWorktreeAheadCount] = useState<number>(0)
  const [folderSnapSummary, setFolderSnapSummary] = useState<{
    changedCount: number
    addedLines: number
    removedLines: number
    paths: readonly FolderSnapshotReviewEntry[]
  } | null>(null)
  const statsSeqRef = useRef(0)
  const aheadSeqRef = useRef(0)

  const entriesKey = useMemo(() => gitEntries.map((e) => `${e.area}:${e.status}:${e.path}`).join('\n'), [gitEntries])
  const sessionId = activeThread?.sessionId ?? null
  const statusFeed = useMemo(
    () => (target ? getStructuredAgentSessionStatusFeed(target) : null),
    [target]
  )
  useEffect(() => (statusFeed ? statusFeed.activate() : undefined), [statusFeed])
  const subscribeSessionStatus = useCallback(
    (listener: () => void) =>
      statusFeed && sessionId ? statusFeed.subscribeSession(sessionId, listener) : () => {},
    [sessionId, statusFeed]
  )
  const sessionStatus = useSyncExternalStore(
    subscribeSessionStatus,
    () => (statusFeed && sessionId ? (statusFeed.getSnapshot().get(sessionId)?.status ?? null) : null),
    () => null
  )
  const isSessionRunning = sessionStatus === 'working' || sessionStatus === 'attention'
  const actionsDisabled = busyAction !== null || isSessionRunning
  const runningLockTip = isSessionRunning
    ? t('pelago.ide.worktree.runningLockedTooltip', 'AI is currently running in this isolated branch. Wait for completion or stop generation before merging or discarding.')
    : null
  const prevSessionStatusRef = useRef<{ sessionId: string | null; status: string | null }>({
    sessionId: null,
    status: null
  })
  const [turnRefreshNonce, setTurnRefreshNonce] = useState(0)
  const showDiscardConfirm = confirmDiscardWorktree && !isSessionRunning

  useEffect(() => {
    const prev = prevSessionStatusRef.current
    prevSessionStatusRef.current = { sessionId, status: sessionStatus }
    if (prev.sessionId === sessionId && prev.status === 'working' && sessionStatus !== 'working') {
      if (effectiveWorktreeId && effectiveWorktreePath && isGitWorkspace) {
        void refreshGitStatusForWorktree(effectiveWorktreeId, effectiveWorktreePath)
      }
      setTurnRefreshNonce((n) => n + 1)
    }
  }, [effectiveWorktreeId, effectiveWorktreePath, isGitWorkspace, sessionId, sessionStatus])

  useEffect(() => {
    if (effectiveWorktreeId && effectiveWorktreePath && isGitWorkspace) {
      void refreshGitStatusForWorktree(effectiveWorktreeId, effectiveWorktreePath)
    }
  }, [activeThread?.sessionId, effectiveWorktreeId, effectiveWorktreePath, isGitWorkspace, isWorktreeThread])

  useEffect(() => {
    const seq = ++statsSeqRef.current
    if (!effectiveWorktreeId || !effectiveWorktreePath) {
      setDiffStats(EMPTY_DIFF_STATS)
      setFolderSnapSummary(null)
      return
    }
    if (!isGitWorkspace) {
      void getFolderSnapshotStatusDiff({ workspaceId: effectiveWorktreeId, sourceDir: effectiveWorktreePath, executionHostId: hostId })
        .then((snap) => {
          if (seq !== statsSeqRef.current) { return }
          setFolderSnapSummary(
            snap.summary.available && snap.changedFileCount > 0
              ? {
                  changedCount: snap.changedFileCount,
                  addedLines: snap.addedLines,
                  removedLines: snap.removedLines,
                  paths: snap.changes.map(({ path, status, sensitive, addedLines, removedLines }) => ({
                    path, status, sensitive, addedLines, removedLines
                  }))
                }
              : null
          )
        })
        .catch(() => undefined)
      return
    }
    if (gitEntries.length === 0) { setDiffStats(EMPTY_DIFF_STATS); return }
    void computeGitDiffStats(effectiveWorktreeId, effectiveWorktreePath, gitEntries).then((res) => {
      if (seq === statsSeqRef.current) { setDiffStats(res) }
    })
  }, [effectiveWorktreeId, effectiveWorktreePath, entriesKey, gitEntries, hostId, isGitWorkspace, turnRefreshNonce])

  useEffect(() => {
    const seq = ++aheadSeqRef.current
    if (!isWorktreeThread || !effectiveWorktreeId || !isGitWorkspace) {
      setWorktreeAheadCount(0)
      return
    }
    if (gitEntries.length > 0) {
      return
    }
    void fetchLocalBranchMergePreview(effectiveWorktreeId, '').then((outcome) => {
      if (seq !== aheadSeqRef.current) { return }
      setWorktreeAheadCount(outcome.ok ? outcome.preview.aheadCount : 0)
    })
  }, [effectiveWorktreeId, gitEntries.length, isGitWorkspace, isWorktreeThread, turnRefreshNonce])

  const changedCount = isGitWorkspace ? gitEntries.length : (folderSnapSummary?.changedCount ?? 0)
  const totalAdded = isGitWorkspace ? diffStats.addedLines : (folderSnapSummary?.addedLines ?? 0)
  const totalRemoved = isGitWorkspace ? diffStats.removedLines : (folderSnapSummary?.removedLines ?? 0)
  const hasNoWorktreeChanges = isWorktreeThread && changedCount === 0 && worktreeAheadCount <= 0
  const applyDisabled = actionsDisabled || hasNoWorktreeChanges
  const applyTooltip =
    runningLockTip ??
    (hasNoWorktreeChanges
      ? t('pelago.ide.worktree.noChangesTooltip', 'No changes ready to merge yet.')
      : null)

  if (changedCount === 0 && !isWorktreeThread) {
    return null
  }

  const handleOpenAllDiff = (): void => {
    if (!effectiveWorktreeId) { return }
    openPelagoIdeReviewChanges({
      worktreeId: effectiveWorktreeId, worktreePath: effectiveWorktreePath, gitEntries,
      placementWorkspaceId: workspaceWorktreeId, isGitWorkspace, hostId, folderSnapshotEntries: folderSnapSummary?.paths
    })
  }

  const handleJumpFileDiff = (entry: GitStatusEntry): void => {
    if (!effectiveWorktreeId || !effectiveWorktreePath) { return }
    const placementOptions = workspaceWorktreeId && workspaceWorktreeId !== effectiveWorktreeId ? { placementWorkspaceId: workspaceWorktreeId } : undefined
    openUncommittedEntry(
      useAppStore.getState(), effectiveWorktreeId, effectiveWorktreePath,
      { ...entry, path: entry.path.replaceAll('\\', '/'), ...(entry.oldPath ? { oldPath: entry.oldPath.replaceAll('\\', '/') } : {}) },
      placementOptions
    )
  }

  const handleJumpFolderDiff = (entry: FolderSnapshotReviewEntry): void => {
    if (!effectiveWorktreeId || !effectiveWorktreePath) { return }
    openFolderSnapshotFileDiffTab({
      worktreeId: effectiveWorktreeId, worktreePath: effectiveWorktreePath, entry,
      placementWorkspaceId: workspaceWorktreeId, preview: true
    })
  }

  const handleRevertEntry = (entry: GitStatusEntry): void => {
    if (!effectiveWorktreeId || !effectiveWorktreePath || actionsDisabled) { return }
    setBusyAction(`revert:${entry.path}`)
    void revertSingleFileChange(effectiveWorktreeId, effectiveWorktreePath, entry).then((res) => {
      setBusyAction(null); if (!res.ok) { toast.error(res.message) }
    })
  }

  const handleRollbackFolderEntry = (entry: FolderSnapshotReviewEntry): void => {
    if (!effectiveWorktreeId || !effectiveWorktreePath || actionsDisabled) { return }
    setBusyAction(`rollback-file:${entry.path}`)
    void rollbackFolderSnapshot({
      workspaceId: effectiveWorktreeId, sourceDir: effectiveWorktreePath, executionHostId: hostId, relativePaths: [entry.path]
    }).then(
      () => {
        setBusyAction(null)
        notifyExternalFileReload(effectiveWorktreeId, effectiveWorktreePath, [entry.path])
        setTurnRefreshNonce((n) => n + 1)
        toast.success(t('pelago.ide.review.folderFileRolledBack', 'Rolled back {{path}}', { path: entry.path }))
      },
      (err) => { setBusyAction(null); toast.error(err instanceof Error ? err.message : String(err)) }
    )
  }

  const handleApplyWorktree = (): void => {
    if (effectiveWorktreeId && effectiveWorktreePath && !applyDisabled) { setMergeDialogOpen(true) }
  }

  const handleConfirmDiscardWorktree = (): void => {
    if (!effectiveWorktreeId || !activeThread || actionsDisabled) { return }
    setBusyAction('discard-worktree')
    void discardIsolatedWorktree(effectiveWorktreeId, hostId, { target, sessionId }).then((res) => {
      setBusyAction(null); setConfirmDiscardWorktree(false)
      if (!res.ok) { toast.error(res.message); return }
      onWorktreeCleared(activeThread.threadId)
      toast.success(t('pelago.ide.review.worktreeDiscarded', 'Discarded and cleaned up isolated worktree'))
    })
  }

  const handleRollbackFolder = (): void => {
    if (!effectiveWorktreeId || !effectiveWorktreePath || actionsDisabled) { return }
    const affectedPaths = (folderSnapSummary?.paths ?? []).map((item) => item.path)
    setBusyAction('rollback-folder')
    void rollbackFolderSnapshot({ workspaceId: effectiveWorktreeId, sourceDir: effectiveWorktreePath, executionHostId: hostId }).then(
      () => {
        setBusyAction(null); setFolderSnapSummary(null)
        notifyExternalFileReload(effectiveWorktreeId, effectiveWorktreePath, affectedPaths)
        toast.success(t('pelago.ide.review.folderRolledBack', 'Rolled back to workspace baseline snapshot'))
      },
      (err) => { setBusyAction(null); toast.error(err instanceof Error ? err.message : String(err)) }
    )
  }

  const autoCommitMessage = `AI: ${activeThread?.title.trim() || 'AI task changes'}`

  return (
    <div
      data-pelago-ide-transaction-review-bar=""
      data-pelago-ide-review-worktree={effectiveWorktreeId ?? ''}
      data-pelago-ide-session-running={isSessionRunning ? 'true' : undefined}
      className="rounded-lg border border-border/80 bg-card/90 text-2xs shadow-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-1.5">
        <button
          type="button"
          onClick={() => changedCount > 0 && setExpanded((prev) => !prev)}
          disabled={changedCount === 0}
          className="inline-flex min-w-0 cursor-pointer items-center gap-1 font-medium text-foreground disabled:cursor-default"
        >
          {changedCount > 0 ? (
            expanded ? <ChevronDown className="size-3 shrink-0 text-muted-foreground" aria-hidden /> : <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden />
          ) : (
            <GitBranch className="size-3 shrink-0 text-primary" aria-hidden />
          )}
          <FileDiff className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="truncate tabular-nums">
            {changedCount > 0
              ? t('pelago.ide.changedFilesCount', '{{count}} files changed', { count: changedCount })
              : t('pelago.ide.review.worktreeBranchBadge', 'Worktree: {{branch}}', { branch: activeThread?.targetBranch || 'worktree' })}
          </span>
          {totalAdded > 0 || totalRemoved > 0 ? (
            <span className="flex shrink-0 items-center gap-1 font-mono text-3xs tabular-nums">
              <span className="text-status-success">+{totalAdded}</span>
              <span className="text-destructive">-{totalRemoved}</span>
            </span>
          ) : null}
        </button>

        <div className="flex shrink-0 flex-wrap items-center gap-1">
          {changedCount > 0 ? (
            <button type="button" data-pelago-ide-review-btn="" data-pelago-ide-review-all-diff="" onClick={handleOpenAllDiff} className="cursor-pointer rounded border border-border bg-background px-1.5 py-0.5 text-3xs font-medium text-foreground transition-colors hover:bg-accent">
              {t('pelago.ide.review.viewAllDiff', 'View All Diff')}
            </button>
          ) : null}
          {!isGitWorkspace && changedCount > 0 ? (
            <MaybeTooltip tip={runningLockTip}>
              <button type="button" data-pelago-ide-rollback-snapshot="" disabled={actionsDisabled} onClick={handleRollbackFolder} className="cursor-pointer rounded border border-border bg-background px-1.5 py-0.5 text-3xs font-medium text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50">
                {t('pelago.ide.review.rollbackSnapshot', 'Rollback Snapshot')}
              </button>
            </MaybeTooltip>
          ) : null}
          {isWorktreeThread ? (
            showDiscardConfirm ? (
              <div className="flex items-center gap-1">
                <MaybeTooltip tip={runningLockTip}>
                  <button type="button" data-pelago-ide-worktree-discard-confirm="" disabled={actionsDisabled} onClick={handleConfirmDiscardWorktree} className="cursor-pointer rounded bg-destructive px-1.5 py-0.5 text-3xs font-medium text-destructive-foreground disabled:cursor-not-allowed disabled:opacity-50">
                    {t('pelago.ide.review.confirmDiscard', 'Confirm Discard')}
                  </button>
                </MaybeTooltip>
                <button type="button" onClick={() => setConfirmDiscardWorktree(false)} className="cursor-pointer rounded px-1.5 py-0.5 text-3xs text-muted-foreground hover:bg-accent">
                  {t('pelago.common.cancel', 'Cancel')}
                </button>
              </div>
            ) : (
              <>
                <MaybeTooltip tip={applyTooltip}>
                  <button type="button" data-pelago-ide-worktree-apply="" disabled={applyDisabled} onClick={handleApplyWorktree} className="inline-flex cursor-pointer items-center gap-1 rounded bg-primary px-1.5 py-0.5 text-3xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50">
                    <GitMerge className="size-2.5" aria-hidden />
                    <span>{t('pelago.ide.review.applyToMain', 'Apply to Main')}</span>
                  </button>
                </MaybeTooltip>
                <MaybeTooltip tip={runningLockTip}>
                  <button type="button" data-pelago-ide-worktree-discard="" disabled={actionsDisabled} onClick={() => setConfirmDiscardWorktree(true)} className="inline-flex cursor-pointer items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 text-3xs font-medium text-destructive transition-colors hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-50">
                    <Trash2 className="size-2.5" aria-hidden />
                    <span>{t('pelago.ide.review.discardCleanup', 'Discard & Clean')}</span>
                  </button>
                </MaybeTooltip>
              </>
            )
          ) : null}
        </div>
      </div>

      {expanded && changedCount > 0 ? (
        <PelagoIdeReviewFileList
          isGitWorkspace={isGitWorkspace}
          gitEntries={gitEntries}
          diffStats={diffStats}
          folderEntries={folderSnapSummary?.paths ?? []}
          actionsDisabled={actionsDisabled}
          disabledTooltip={runningLockTip ?? undefined}
          onJumpGitDiff={handleJumpFileDiff}
          onRevertGitEntry={handleRevertEntry}
          onJumpFolderDiff={handleJumpFolderDiff}
          onRollbackFolderEntry={handleRollbackFolderEntry}
        />
      ) : null}

      {mergeDialogOpen && effectiveWorktreeId && activeThread ? (
        <PelagoLocalBranchMergeDialog
          open
          worktreeId={effectiveWorktreeId}
          worktreePath={effectiveWorktreePath}
          hostId={hostId}
          repoId={effectiveRepoId}
          pendingDirtyEntries={gitEntries}
          autoCommitMessage={autoCommitMessage}
          onMergedAndCleaned={() => onWorktreeCleared(activeThread.threadId)}
          onOpenChange={(next) => {
            if (!next) {
              setMergeDialogOpen(false)
              setTurnRefreshNonce((n) => n + 1)
            }
          }}
        />
      ) : null}
    </div>
  )
}

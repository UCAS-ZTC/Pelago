// Isolated workspace diff preview & 1-click Apply / Rollback / Discard controls for SOP Pipeline runs.
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  FolderGit2,
  GitBranch,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { PelagoPipelineRun } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  applyPelagoPipelineRunChanges,
  discardPelagoPipelineRunChanges,
  getPelagoPipelineRunDiff,
  rollbackPelagoPipelineRunChanges,
  type PelagoPipelineRunDiffResponse,
  type PelagoPipelinesRpcTarget
} from './pelago-pipelines-client'

export function PelagoRunWorkspaceChangesCard({
  run,
  target,
  offline,
  busy,
  onRunAction
}: {
  run: PelagoPipelineRun
  target: PelagoPipelinesRpcTarget
  offline: boolean
  busy: boolean
  onRunAction: (fn: () => Promise<unknown>, okMsg: string) => Promise<void>
}): React.JSX.Element | null {
  const t = useTranslate()
  const hasSnapshot = Boolean(run.cursor.folderSnapshot)
  const hasIsoBranch = Boolean(run.cursor.isolatedWorktreeId)
  const [diff, setDiff] = useState<PelagoPipelineRunDiffResponse | null>(null)
  const [diffError, setDiffError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [expanded, setExpanded] = useState(true)
  const reqIdRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const loadDiff = useCallback(async () => {
    if (offline || (!hasSnapshot && !hasIsoBranch)) {
      return
    }
    const reqId = reqIdRef.current + 1
    reqIdRef.current = reqId
    setLoading(true)
    setDiffError(null)
    await runWithFinally(
      async () => {
        try {
          const res = await getPelagoPipelineRunDiff(run.runId, target)
          if (mountedRef.current && reqIdRef.current === reqId) {
            setDiff(res)
          }
        } catch (err) {
          if (mountedRef.current && reqIdRef.current === reqId) {
            setDiffError(
              err instanceof Error
                ? err.message
                : t('pelago.pipelines.diffLoadFailed', 'Could not load workspace diff preview.')
            )
          }
        }
      },
      () => {
        if (mountedRef.current && reqIdRef.current === reqId) {
          setLoading(false)
        }
      }
    )
  }, [hasIsoBranch, hasSnapshot, offline, run.runId, t, target])

  useEffect(() => {
    void loadDiff()
  }, [loadDiff, run.status, run.updatedAt])

  if (!hasSnapshot && !hasIsoBranch) {
    return null
  }
  const activeDiff = diff?.runId === run.runId ? diff : null
  if (diffError && !activeDiff) {
    return (
      <div
        role="alert"
        className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-2xs text-destructive"
      >
        <span className="min-w-0 truncate">{diffError}</span>
        <Button type="button" size="xs" variant="outline" disabled={loading || offline} onClick={() => void loadDiff()}>
          <RefreshCw className="size-3" aria-hidden />
          {t('pelago.common.retry', 'Retry')}
        </Button>
      </div>
    )
  }
  if (!activeDiff || activeDiff.kind === 'none') {
    return null
  }

  const isRunSettled = run.status === 'completed' || run.status === 'failed' || run.status === 'canceled'
  const controlsDisabled = offline || busy || loading || !isRunSettled

  if (activeDiff.kind === 'folder_snapshot') {
    const statusBadge =
      activeDiff.status === 'applied'
        ? { variant: 'success' as const, label: t('pelago.pipelines.snapshotApplied', 'Applied to Live Folder') }
        : activeDiff.status === 'partial_apply'
          ? { variant: 'destructive' as const, label: t('pelago.pipelines.snapshotPartialApply', 'Partial Apply (Rollback Available)') }
          : activeDiff.status === 'rolled_back'
            ? { variant: 'secondary' as const, label: t('pelago.pipelines.snapshotRolledBack', 'Rolled Back') }
            : activeDiff.status === 'discarded'
              ? { variant: 'outline' as const, label: t('pelago.pipelines.snapshotDiscarded', 'Discarded') }
              : {
                  variant: 'warning' as const,
                  label: t('pelago.pipelines.snapshotStaged', 'Isolated Snapshot (Live Folder Untouched)')
                }

    const isInheritedSnapshot = Boolean(
      run.cursor.folderSnapshot && run.cursor.folderSnapshot.runId !== run.runId
    )
    const canApply =
      !isInheritedSnapshot &&
      (activeDiff.status === 'staged' || activeDiff.status === 'rolled_back') &&
      activeDiff.changedFileCount > 0
    const canRollback =
      !isInheritedSnapshot &&
      (activeDiff.status === 'applied' || activeDiff.status === 'partial_apply')
    const canDiscard =
      !isInheritedSnapshot &&
      (activeDiff.status === 'staged' || activeDiff.status === 'rolled_back')
    const canCleanupBackup = !isInheritedSnapshot && activeDiff.status === 'applied'

    return (
      <div
        data-pelago-folder-snapshot-card=""
        className="flex flex-col gap-2.5 rounded-lg border border-border/80 bg-muted/20 p-3"
      >
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <FolderGit2 className="size-3.5 shrink-0 text-primary" aria-hidden />
              <span className="truncate text-xs font-semibold text-foreground">
                {t('pelago.pipelines.folderSnapshotTitle', 'Non-Git Folder Snapshot')}
              </span>
            </div>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="shrink-0"
              disabled={loading || offline}
              onClick={() => void loadDiff()}
              aria-label={t('pelago.pipelines.refresh', 'Refresh')}
            >
              <RefreshCw
                className={`size-3 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`}
                aria-hidden
              />
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={statusBadge.variant}>
              <span>{statusBadge.label}</span>
            </Badge>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-3xs text-muted-foreground tabular-nums">
          <span>
            {t('pelago.pipelines.changedFilesCount', '{{n}} changed file(s)', {
              n: activeDiff.changedFileCount
            })}
          </span>
          {activeDiff.changedFileCount > 0 ? (
            <span>
              +{activeDiff.addedLines} / -{activeDiff.removedLines}
            </span>
          ) : null}
        </div>

        {activeDiff.conflicts.length > 0 && (canApply || canRollback) ? (
          <div
            role="alert"
            className="flex items-start gap-1.5 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2.5 py-1.5 text-3xs text-foreground"
          >
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              {canRollback
                ? t(
                    'pelago.pipelines.snapshotRollbackConflicts',
                    'Live folder was edited after Apply in {{n}} file(s): {{files}}. Force rollback will overwrite those edits.',
                    {
                      n: activeDiff.conflicts.length,
                      files: activeDiff.conflicts.slice(0, 3).join(', ')
                    }
                  )
                : t(
                    'pelago.pipelines.snapshotConflicts',
                    'Live folder changed externally in {{n}} file(s): {{files}}',
                    {
                      n: activeDiff.conflicts.length,
                      files: activeDiff.conflicts.slice(0, 3).join(', ')
                    }
                  )}
            </span>
          </div>
        ) : null}

        {activeDiff.files.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="inline-flex items-center gap-1 self-start text-3xs font-medium text-muted-foreground hover:text-foreground"
            >
              {expanded ? (
                <ChevronDown className="size-3" aria-hidden />
              ) : (
                <ChevronRight className="size-3" aria-hidden />
              )}
              {expanded
                ? t('pelago.pipelines.hideDiff', 'Hide Diff Preview')
                : t('pelago.pipelines.showDiff', 'Show Diff Preview')}
            </button>
            {expanded ? (
              <>
                <div className="flex flex-wrap gap-1">
                  {activeDiff.files.map((f) => (
                    <Badge key={f.path} variant="outline">
                      <span className="font-mono">
                        {f.status === 'added' ? '+' : f.status === 'deleted' ? '-' : '~'} {f.path}
                      </span>
                    </Badge>
                  ))}
                </div>
                <pre className="scrollbar-sleek max-h-52 overflow-auto rounded-md border border-border/70 bg-background/80 p-2 font-mono text-3xs leading-relaxed text-foreground whitespace-pre-wrap break-words">
                  {activeDiff.diffPreview}
                </pre>
              </>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {canApply ? (
            <Button
              type="button"
              size="xs"
              disabled={controlsDisabled}
              onClick={() =>
                void onRunAction(
                  async () =>
                    runWithFinally(
                      () =>
                        applyPelagoPipelineRunChanges(
                          run.runId,
                          { force: activeDiff.conflicts.length > 0 },
                          target
                        ),
                      () => {
                        void loadDiff()
                      }
                    ),
                  t('pelago.pipelines.snapshotAppliedToast', 'Applied staged changes to live folder.')
                )
              }
            >
              {busy ? (
                <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : (
                <Check className="size-3" aria-hidden />
              )}
              {activeDiff.conflicts.length > 0
                ? t('pelago.pipelines.forceApplySnapshot', 'Force Apply to Folder')
                : t('pelago.pipelines.applySnapshot', 'Apply to Live Folder')}
            </Button>
          ) : null}
          {canRollback ? (
            <Button
              type="button"
              size="xs"
              variant={activeDiff.conflicts.length > 0 ? 'destructive' : 'outline'}
              disabled={controlsDisabled}
              onClick={() =>
                void onRunAction(
                  async () =>
                    runWithFinally(
                      () =>
                        rollbackPelagoPipelineRunChanges(
                          run.runId,
                          target,
                          activeDiff.conflicts.length > 0 ? { force: true } : undefined
                        ),
                      () => {
                        void loadDiff()
                      }
                    ),
                  t('pelago.pipelines.snapshotRolledBackToast', 'Rolled back live folder to pre-apply backup.')
                )
              }
            >
              <RotateCcw className="size-3" aria-hidden />
              {activeDiff.conflicts.length > 0
                ? t('pelago.pipelines.forceRollbackSnapshot', 'Force Rollback (Overwrite)')
                : t('pelago.pipelines.rollbackSnapshot', '1-Click Rollback')}
            </Button>
          ) : null}
          {canDiscard || canCleanupBackup ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={controlsDisabled}
              onClick={() =>
                void onRunAction(
                  async () =>
                    runWithFinally(
                      () => discardPelagoPipelineRunChanges(run.runId, target),
                      () => {
                        void loadDiff()
                      }
                    ),
                  canCleanupBackup
                    ? t('pelago.pipelines.snapshotCleanedToast', 'Cleaned up pre-apply backup storage.')
                    : t('pelago.pipelines.snapshotDiscardedToast', 'Discarded isolated folder snapshot.')
                )
              }
            >
              <Trash2 className="size-3" aria-hidden />
              {canCleanupBackup
                ? t('pelago.pipelines.cleanupSnapshot', 'Clean Up Backup')
                : t('pelago.pipelines.discardSnapshot', 'Discard')}
            </Button>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div
      data-pelago-git-worktree-card=""
      className="flex flex-col gap-2 rounded-lg border border-border/80 bg-muted/20 p-3"
    >
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <GitBranch className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span className="truncate text-xs font-semibold text-foreground">
              {t('pelago.pipelines.isolatedBranchTitle', 'Isolated Git Branch')}
            </span>
          </div>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="shrink-0"
            disabled={loading || offline}
            onClick={() => void loadDiff()}
            aria-label={t('pelago.pipelines.refresh', 'Refresh')}
          >
            <RefreshCw
              className={`size-3 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`}
              aria-hidden
            />
          </Button>
        </div>
        {activeDiff.branch ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="secondary">
              <span className="font-mono">{activeDiff.branch}</span>
            </Badge>
          </div>
        ) : null}
      </div>
      {activeDiff.missing ? (
        <p className="text-3xs text-muted-foreground">
          {t(
            'pelago.pipelines.missingWorktreeNotice',
            'The isolated Git worktree for this run has been archived or removed.'
          )}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 font-mono text-3xs text-muted-foreground tabular-nums">
            <span>
              {t('pelago.pipelines.changedFilesCount', '{{n}} changed file(s)', {
                n: activeDiff.changedFileCount
              })}
            </span>
            {activeDiff.changedFileCount > 0 ? (
              <span>
                +{activeDiff.addedLines} / -{activeDiff.removedLines}
              </span>
            ) : null}
          </div>
          {activeDiff.files.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                className="inline-flex items-center gap-1 self-start text-3xs font-medium text-muted-foreground hover:text-foreground"
              >
                {expanded ? (
                  <ChevronDown className="size-3" aria-hidden />
                ) : (
                  <ChevronRight className="size-3" aria-hidden />
                )}
                {expanded
                  ? t('pelago.pipelines.hideDiff', 'Hide Diff Preview')
                  : t('pelago.pipelines.showDiff', 'Show Diff Preview')}
              </button>
              {expanded ? (
                <pre className="scrollbar-sleek max-h-48 overflow-auto rounded-md border border-border/70 bg-background/80 p-2 font-mono text-3xs leading-relaxed text-foreground whitespace-pre-wrap break-words">
                  {activeDiff.diffPreview}
                </pre>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}

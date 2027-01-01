// Isolated workspace diff preview & 1-click Apply / Rollback / Discard controls for SOP Pipeline runs.
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, GitBranch, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { PelagoAcceptCodeActions } from '@/pelago-shell/PelagoAcceptCodeActions'
import type { PelagoPipelineRun } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoRunFolderSnapshotCard } from './PelagoRunFolderSnapshotCard'
import {
  getPelagoPipelineRunDiff,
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
  const [acceptedWorktreeId, setAcceptedWorktreeId] = useState<string | null>(null)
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
    return (
      <PelagoRunFolderSnapshotCard
        run={run}
        activeDiff={activeDiff}
        target={target}
        offline={offline}
        busy={busy}
        loading={loading}
        controlsDisabled={controlsDisabled}
        expanded={expanded}
        onToggleExpanded={() => setExpanded((prev) => !prev)}
        onRefresh={() => void loadDiff()}
        onRunAction={onRunAction}
      />
    )
  }

  const displayBranch = activeDiff.branch
    ? activeDiff.branch.replace(/^refs\/heads\//, '')
    : ''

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
              {t('pelago.pipelines.isolatedBranchTitle', 'Code changes')}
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
        {displayBranch ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="referenceLabel">
              <span className="font-mono">{displayBranch}</span>
            </Badge>
          </div>
        ) : null}
      </div>
      {activeDiff.missing ? (
        isRunSettled && target.kind === 'local' ? (
          <PelagoAcceptCodeActions
            delivery={{
              worktreeId: activeDiff.worktreeId,
              repoId: activeDiff.repoId ?? undefined,
              branch: activeDiff.branch ?? undefined,
              mergedIntoBranch:
                // The branch goes with the copy, so its name is no longer known then.
                acceptedWorktreeId === activeDiff.worktreeId
                  ? (activeDiff.branch ?? 'main')
                  : undefined
            }}
            isLocal
            isRunning={false}
            worktreeMissing
            commitTitle={run.pipelineName}
          />
        ) : (
          <p className="text-3xs text-muted-foreground">
            {t(
              'pelago.pipelines.missingWorktreeNotice',
              'The temporary copy of the code from this run has been archived or removed.'
            )}
          </p>
        )
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 font-mono text-3xs text-muted-foreground tabular-nums">
            <span>
              {t('pelago.pipelines.changedFilesCount', '{{count}} files changed', {
                count: activeDiff.changedFileCount,
                defaultValue_one: '{{count}} file changed'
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
          <PelagoAcceptCodeActions
            delivery={{
              worktreeId: activeDiff.worktreeId,
              repoId: activeDiff.repoId ?? undefined,
              branch: activeDiff.branch ?? undefined,
              changedFileCount: activeDiff.changedFileCount,
              addedLines: activeDiff.addedLines,
              removedLines: activeDiff.removedLines,
              files: activeDiff.files
            }}
            isLocal={target.kind === 'local'}
            isRunning={!isRunSettled}
            worktreeMissing={false}
            disabled={offline || busy || loading}
            commitTitle={run.pipelineName}
            onAccepted={() => {
              setAcceptedWorktreeId(activeDiff.worktreeId)
              void loadDiff()
            }}
          />
        </>
      )}
    </div>
  )
}

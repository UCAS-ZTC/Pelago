// Local isolated branch merge preview & confirmation dialog supporting both Engineering Mode and plain-language Company Mode.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, GitMerge, RefreshCw, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { toast } from 'sonner'
import { LOCAL_EXECUTION_HOST_ID, type ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type {
  LocalBranchMergeExecuteResult,
  LocalBranchMergePreviewResult
} from '../../../shared/git/local-branch-merge-types'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'
import {
  collectCompanyMergeDisplayFiles,
  countUniquePendingDirtyFiles,
  formatCompanyMergeDescription,
  PelagoCompanyMergeDialogBody,
  resolveMergeProjectName
} from './PelagoCompanyMergeDialogBody'
import { PelagoEngineeringMergeDialogBody } from './PelagoEngineeringMergeDialogBody'
import { useCompanyMergeFixActions } from './pelago-company-merge-fixes'
import { stageAndCommitWorktreeChanges } from './pelago-ide-transaction-review-ops'
import {
  fetchLocalBranchMergePreview,
  formatLocalMergeBlockedReason,
  runLocalBranchMergeAndCleanup,
  type LocalMergeDialogAudience
} from './pelago-local-merge-dialog-parts'

export function PelagoLocalBranchMergeDialog({
  open,
  worktreeId,
  worktreePath,
  hostId,
  repoId,
  defaultTargetBranch,
  pendingDirtyEntries,
  autoCommitMessage,
  audience = 'engineering',
  projectName,
  changedFileCountHint,
  successToastMessage,
  onMerged,
  onMergedAndCleaned,
  onOpenChange
}: {
  open: boolean
  worktreeId: string
  worktreePath?: string | null
  hostId?: ExecutionHostId
  repoId?: string
  defaultTargetBranch?: string
  pendingDirtyEntries?: readonly GitStatusEntry[]
  autoCommitMessage?: string
  audience?: LocalMergeDialogAudience
  projectName?: string
  changedFileCountHint?: number
  successToastMessage?: string
  onMerged?: (result?: LocalBranchMergeExecuteResult) => void
  onMergedAndCleaned?: () => void
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const isCompanyMode = audience === 'company'
  const resolvedHostId = hostId ?? LOCAL_EXECUTION_HOST_ID
  const [loading, setLoading] = useState(false)
  const [merging, setMerging] = useState(false)
  const [cleanupAfterMerge, setCleanupAfterMerge] = useState(true)
  const [preview, setPreview] = useState<LocalBranchMergePreviewResult | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const dialogKey = open ? worktreeId : ''
  const [prevDialogKey, setPrevDialogKey] = useState(dialogKey)
  const previewSeqRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const refreshPreview = useCallback(async () => {
    const seq = ++previewSeqRef.current
    setLoading(true)
    setLoadError(null)
    const fallback = isCompanyMode
      ? t(
          'pelago.acceptCode.previewFailed',
          'Could not check whether these changes are ready to use.'
        )
      : t('pelago.ide.localMerge.previewFailed', 'Failed to inspect merge readiness.')
    const outcome = await fetchLocalBranchMergePreview(worktreeId, fallback)
    if (!mountedRef.current || seq !== previewSeqRef.current) {
      return
    }
    if (outcome.ok) {
      setPreview(outcome.preview)
    } else {
      setPreview(null)
      setLoadError(outcome.errorMessage)
    }
    setLoading(false)
  }, [isCompanyMode, t, worktreeId])

  const {
    fixing,
    fixError,
    setFixError,
    handleSaveMainProjectChanges,
    handleSetLocalIdentity
  } = useCompanyMergeFixActions({
    worktreeId,
    repoId,
    preview,
    merging,
    mountedRef,
    refreshPreview,
    t
  })

  if (prevDialogKey !== dialogKey) {
    setPrevDialogKey(dialogKey)
    setPreview(null)
    setLoadError(null)
    setFixError(null)
  }

  useEffect(() => {
    if (open) {
      void refreshPreview()
    } else {
      previewSeqRef.current += 1
    }
  }, [open, worktreeId, refreshPreview])

  const hasPendingAutoCommit = Boolean(
    worktreePath && pendingDirtyEntries && pendingDirtyEntries.length > 0
  )
  const autoCommitReady = Boolean(
    preview &&
      hasPendingAutoCommit &&
      preview.blockedCode === 'source_dirty' &&
      preview.targetClean &&
      !preview.hasConflicts
  )
  const canConfirmMerge = Boolean(
    preview && preview.worktreeId === worktreeId && (preview.canMerge || autoCommitReady)
  )

  const busy = merging || fixing

  const handleConfirmMerge = async () => {
    if (!preview || !canConfirmMerge || busy) {
      return
    }
    setMerging(true)
    if (autoCommitReady && worktreePath && pendingDirtyEntries && pendingDirtyEntries.length > 0) {
      const commitRes = await stageAndCommitWorktreeChanges(
        worktreeId,
        worktreePath,
        pendingDirtyEntries,
        autoCommitMessage?.trim() || 'AI: task changes'
      )
      if (!commitRes.ok) {
        toast.error(commitRes.message)
        if (mountedRef.current) {
          await refreshPreview()
          setMerging(false)
        }
        return
      }
    }
    const fallbackFailed = isCompanyMode
      ? t(
          'pelago.acceptCode.applyFailed',
          'Could not apply changes. Your main project was not modified.'
        )
      : t(
          'pelago.ide.localMerge.mergeFailed',
          'Merge was aborted safely without modifying the target branch.'
        )
    const outcome = await runLocalBranchMergeAndCleanup({
      worktreeId,
      targetBranch: preview.targetBranch,
      cleanupAfterMerge,
      resolvedHostId,
      repoId,
      fallbackMergeFailed: fallbackFailed,
      onDialogClose: () => onOpenChange(false),
      onMergeSuccessToast: (res) => {
        if (isCompanyMode) {
          toast.success(
            successToastMessage || t('pelago.acceptCode.appliedToast', 'The changes are now in your project.')
          )
          return
        }
        const shortSha = res.mergedCommitSha ? res.mergedCommitSha.slice(0, 7) : ''
        toast.success(
          t('pelago.ide.localMerge.mergeSuccess', 'Merged "{{source}}" into "{{target}}"{{sha}}.', {
            source: res.sourceBranch,
            target: res.targetBranch,
            sha: shortSha ? ` (${shortSha})` : ''
          })
        )
      },
      onCleanupSkippedToast: () => {
        toast.info(
          isCompanyMode
            ? t(
                'pelago.acceptCode.cleanupSkipped',
                'Changes applied, but the temporary copy could not be removed automatically.'
              )
            : t(
                'pelago.ide.localMerge.cleanupSkipped',
                'Branch merged cleanly. You can remove the isolated worktree manually when ready.'
              )
        )
      }
    })
    if (outcome.merged || outcome.cleanedUp) {
      onMerged?.(outcome.result)
    }
    if (outcome.cleanedUp) {
      onMergedAndCleaned?.()
    }
    if (mountedRef.current) {
      if (outcome.needsRefresh) {
        await refreshPreview()
      }
      setMerging(false)
    }
  }

  const blockedMessage =
    preview && !autoCommitReady ? formatLocalMergeBlockedReason(preview, t, audience) : null

  const resolvedProjectName = resolveMergeProjectName(projectName, preview?.repoPath)
  const effectiveCompanyFileCount = preview
    ? Math.max(
        collectCompanyMergeDisplayFiles(preview, pendingDirtyEntries).length,
        preview.changedFileCount
      )
    : Math.max(changedFileCountHint ?? 0, countUniquePendingDirtyFiles(pendingDirtyEntries))

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent
        data-pelago-local-merge-dialog=""
        data-pelago-local-merge-audience={audience}
        className="max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>
            <span className="inline-flex items-center gap-2">
              {isCompanyMode ? (
                <Check className="size-4 text-primary" aria-hidden />
              ) : (
                <GitMerge className="size-4 text-primary" aria-hidden />
              )}
              <span>
                {isCompanyMode
                  ? t('pelago.acceptCode.dialogTitle', 'Use these changes')
                  : t('pelago.ide.localMerge.dialogTitleBranch', 'Merge into {{branch}}', {
                      branch: preview?.targetBranch || defaultTargetBranch || 'main'
                    })}
              </span>
            </span>
          </DialogTitle>
          <DialogDescription>
            {isCompanyMode
              ? formatCompanyMergeDescription({
                  t,
                  fileCount: effectiveCompanyFileCount,
                  projectName: resolvedProjectName
                })
              : t(
                  'pelago.ide.localMerge.dialogDesc',
                  'Pre-checks working tree cleanliness and merge conflicts before merging your isolated branch locally.'
                )}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
            <LoadingSpinner className="size-4" />
            <span>
              {isCompanyMode
                ? t(
                    'pelago.acceptCode.checking',
                    'Checking whether these changes can be added safely…'
                  )
                : t(
                    'pelago.ide.localMerge.checking',
                    'Running cleanliness and conflict pre-check…'
                  )}
            </span>
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{loadError}</span>
          </div>
        ) : preview ? (
          isCompanyMode ? (
            <PelagoCompanyMergeDialogBody
              preview={preview}
              repoId={repoId}
              defaultTargetBranch={defaultTargetBranch}
              pendingDirtyEntries={pendingDirtyEntries}
              autoCommitReady={autoCommitReady}
              blockedMessage={blockedMessage}
              cleanupAfterMerge={cleanupAfterMerge}
              merging={merging}
              fixing={fixing}
              fixError={fixError}
              onSaveMainProjectChanges={handleSaveMainProjectChanges}
              onSetLocalIdentity={handleSetLocalIdentity}
              onCleanupChange={setCleanupAfterMerge}
              t={t}
            />
          ) : (
            <PelagoEngineeringMergeDialogBody
              preview={preview}
              pendingDirtyEntries={pendingDirtyEntries}
              autoCommitReady={autoCommitReady}
              blockedMessage={blockedMessage}
              cleanupAfterMerge={cleanupAfterMerge}
              merging={merging}
              onCleanupChange={setCleanupAfterMerge}
              t={t}
            />
          )
        ) : null}

        <DialogFooter>
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={loading || busy}
              onClick={() => {
                setFixError(null)
                void refreshPreview()
              }}
            >
              <RefreshCw className="size-3.5" aria-hidden />
              <span>
                {isCompanyMode
                  ? t('pelago.acceptCode.recheck', 'Check again')
                  : t('pelago.ide.localMerge.recheck', 'Re-check')}
              </span>
            </Button>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => onOpenChange(false)}
              >
                {t('ztc.cards.cancel', 'Cancel')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="default"
                disabled={loading || busy || !canConfirmMerge}
                data-pelago-local-merge-confirm=""
                onClick={() => void handleConfirmMerge()}
              >
                {merging ? (
                  <LoadingSpinner className="size-3.5" />
                ) : isCompanyMode ? (
                  <Check className="size-3.5" aria-hidden />
                ) : (
                  <GitMerge className="size-3.5" aria-hidden />
                )}
                <span>
                  {isCompanyMode
                    ? merging
                      ? t('pelago.acceptCode.applying', 'Applying…')
                      : t('pelago.acceptCode.confirmApplyBtn', 'Use these changes')
                    : merging
                      ? t('pelago.ide.localMerge.merging', 'Merging…')
                      : t('pelago.ide.localMerge.confirmMergeBtn', 'Merge into {{branch}}', {
                          branch: preview?.targetBranch || 'main'
                        })}
                </span>
              </Button>
            </div>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

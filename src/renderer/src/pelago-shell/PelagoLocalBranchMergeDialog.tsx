// Engineering Mode local isolated branch merge preview & confirmation dialog (conflict pre-check + optional cleanup).
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  FileCode2,
  GitBranch,
  GitMerge,
  RefreshCw,
  XCircle
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { activateWorktreeFromSidebar } from '@/lib/workspace/activation/sidebar-worktree-activation'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type {
  LocalBranchMergeExecuteResult,
  LocalBranchMergePreviewResult
} from '../../../shared/git/local-branch-merge-types'
import {
  formatLocalMergeBlockedReason,
  LocalMergeCheckRow
} from './pelago-local-merge-dialog-parts'

export function PelagoLocalBranchMergeDialog({
  open,
  worktreeId,
  repoId,
  onOpenChange
}: {
  open: boolean
  worktreeId: string
  repoId?: string
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [loading, setLoading] = useState(false)
  const [merging, setMerging] = useState(false)
  const [cleanupAfterMerge, setCleanupAfterMerge] = useState(true)
  const [preview, setPreview] = useState<LocalBranchMergePreviewResult | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const dialogKey = open ? worktreeId : ''
  const [prevDialogKey, setPrevDialogKey] = useState(dialogKey)
  const previewSeqRef = useRef(0)
  const mountedRef = useRef(true)

  if (prevDialogKey !== dialogKey) {
    setPrevDialogKey(dialogKey)
    setPreview(null)
    setLoadError(null)
  }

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
    try {
      const result = await callRuntimeRpc<LocalBranchMergePreviewResult>(
        { kind: 'local' },
        'git.previewLocalBranchMerge',
        { worktree: `id:${worktreeId}` }
      )
      if (!mountedRef.current || seq !== previewSeqRef.current) {
        return
      }
      setPreview(result)
    } catch (err) {
      if (!mountedRef.current || seq !== previewSeqRef.current) {
        return
      }
      setPreview(null)
      setLoadError(
        err instanceof Error
          ? err.message
          : t('pelago.ide.localMerge.previewFailed', 'Failed to inspect merge readiness.')
      )
    } finally {
      if (mountedRef.current && seq === previewSeqRef.current) {
        setLoading(false)
      }
    }
  }, [worktreeId, t])

  useEffect(() => {
    if (open) {
      void refreshPreview()
    } else {
      previewSeqRef.current += 1
    }
  }, [open, worktreeId, refreshPreview])

  const handleConfirmMerge = async () => {
    if (!preview?.canMerge || preview.worktreeId !== worktreeId || merging) {
      return
    }
    setMerging(true)
    try {
      const res = await callRuntimeRpc<LocalBranchMergeExecuteResult>(
        { kind: 'local' },
        'git.mergeLocalBranch',
        {
          worktree: `id:${worktreeId}`,
          targetBranch: preview.targetBranch,
          strategy: 'merge'
        }
      )
      if (!res.ok || !res.merged) {
        const msg =
          res.error ??
          t('pelago.ide.localMerge.mergeFailed', 'Merge was aborted safely without modifying the target branch.')
        toast.error(msg)
        if (mountedRef.current) {
          await refreshPreview()
        }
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

      const store = useAppStore.getState()
      const mainWt = (repoId ? store.worktreesByRepo[repoId] : undefined)?.find(
        (w) => w.isMainWorktree
      )
      onOpenChange(false)

      if (cleanupAfterMerge) {
        const cleanupRes = await store
          .removeWorktree({ id: worktreeId, executionHostId: LOCAL_EXECUTION_HOST_ID }, false)
          .catch(() => ({ ok: false }))
        if (!cleanupRes.ok) {
          toast.info(
            t(
              'pelago.ide.localMerge.cleanupSkipped',
              'Branch merged cleanly. You can remove the isolated worktree manually when ready.'
            )
          )
        }
        if (repoId) {
          await store
            .fetchWorktrees(repoId, {
              forceFresh: true,
              executionHostId: LOCAL_EXECUTION_HOST_ID
            })
            .catch(() => undefined)
        }
        if (mainWt && useAppStore.getState().activeWorktreeId === null) {
          await activateWorktreeFromSidebar(mainWt.id, LOCAL_EXECUTION_HOST_ID).catch(() => undefined)
        }
        if (mainWt?.path && typeof window.api?.git?.status === 'function') {
          const freshMain = await window.api.git.status({ worktreePath: mainWt.path }).catch(() => null)
          if (freshMain && !freshMain.readError) {
            useAppStore.getState().setGitStatus(mainWt.id, freshMain)
          }
        }
      } else if (repoId) {
        await store
          .fetchWorktrees(repoId, {
            forceFresh: true,
            executionHostId: LOCAL_EXECUTION_HOST_ID
          })
          .catch(() => undefined)
        if (mainWt?.path && typeof window.api?.git?.status === 'function') {
          const freshMain = await window.api.git.status({ worktreePath: mainWt.path }).catch(() => null)
          if (freshMain && !freshMain.readError) {
            useAppStore.getState().setGitStatus(mainWt.id, freshMain)
          }
        }
      }
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : t('pelago.ide.localMerge.mergeFailed', 'Merge was aborted safely without modifying the target branch.')
      )
      if (mountedRef.current) {
        await refreshPreview()
      }
    } finally {
      if (mountedRef.current) {
        setMerging(false)
      }
    }
  }

  const blockedMessage = preview ? formatLocalMergeBlockedReason(preview, t) : null

  return (
    <Dialog open={open} onOpenChange={(next) => !merging && onOpenChange(next)}>
      <DialogContent data-pelago-local-merge-dialog="" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <span className="inline-flex items-center gap-2">
              <GitMerge className="size-4 text-primary" aria-hidden />
              <span>{t('pelago.ide.localMerge.dialogTitle', 'Merge into main branch')}</span>
            </span>
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.ide.localMerge.dialogDesc',
              'Pre-checks working tree cleanliness and merge conflicts before merging your isolated branch locally.'
            )}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
            <LoadingSpinner className="size-4" />
            <span>{t('pelago.ide.localMerge.checking', 'Running cleanliness and conflict pre-check…')}</span>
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
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5 font-mono text-xs">
                <GitBranch className="size-3.5 shrink-0 text-primary" aria-hidden />
                <span className="max-w-44 truncate font-medium text-foreground">
                  {preview.sourceBranch || '—'}
                </span>
                <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <Badge variant="secondary">
                  <span className="font-mono">{preview.targetBranch || 'main'}</span>
                </Badge>
              </div>
              <div className="flex shrink-0 items-center gap-2 text-2xs tabular-nums text-muted-foreground">
                <span>
                  {t('pelago.ide.localMerge.commitsAhead', '{{count}} commit(s)', {
                    count: preview.aheadCount
                  })}
                </span>
                <span className="font-mono text-status-success">+{preview.addedLines}</span>
                <span className="font-mono text-destructive">-{preview.removedLines}</span>
              </div>
            </div>

            <div className="flex flex-col gap-1.5 text-xs">
              <LocalMergeCheckRow
                ok={preview.sourceClean}
                label={t('pelago.ide.localMerge.sourceCleanLabel', 'Isolated branch working tree')}
                detail={
                  preview.sourceClean
                    ? t('pelago.ide.localMerge.cleanStatus', 'Clean')
                    : t('pelago.ide.localMerge.dirtyStatus', '{{count}} uncommitted change(s)', {
                        count: preview.sourceDirtyCount
                      })
                }
              />
              <LocalMergeCheckRow
                ok={preview.targetClean}
                label={t('pelago.ide.localMerge.targetCleanLabel', 'Target branch working tree')}
                detail={
                  preview.targetClean
                    ? t('pelago.ide.localMerge.cleanStatus', 'Clean')
                    : t('pelago.ide.localMerge.dirtyStatus', '{{count}} uncommitted change(s)', {
                        count: preview.targetDirtyCount
                      })
                }
              />
              <LocalMergeCheckRow
                ok={!preview.hasConflicts}
                label={t('pelago.ide.localMerge.conflictCheckLabel', 'Merge conflict pre-check')}
                detail={
                  preview.hasConflicts
                    ? t('pelago.ide.localMerge.conflictsFound', '{{count}} conflicting file(s)', {
                        count: Math.max(1, preview.conflictFiles.length)
                      })
                    : t('pelago.ide.localMerge.noConflicts', 'No conflicts detected')
                }
              />
            </div>

            {blockedMessage ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="break-words">{blockedMessage}</div>
                  {preview.conflictFiles.length > 0 ? (
                    <ul className="list-disc space-y-0.5 pl-4 font-mono text-2xs">
                      {preview.conflictFiles.slice(0, 8).map((file) => (
                        <li key={file} className="truncate">
                          {file}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </div>
            ) : null}

            {preview.files.length > 0 ? (
              <div className="flex flex-col gap-1">
                <div className="text-2xs font-medium text-muted-foreground">
                  {t('pelago.ide.localMerge.changedFilesHeading', 'Changed files ({{count}})', {
                    count: preview.changedFileCount
                  })}
                </div>
                <div className="max-h-36 overflow-y-auto rounded-lg border border-border bg-muted/20 p-1.5">
                  {preview.files.map((file) => (
                    <div
                      key={file.path}
                      className="flex items-center justify-between gap-2 rounded px-1.5 py-1 text-2xs"
                    >
                      <span className="flex min-w-0 items-center gap-1.5 font-mono text-foreground/90">
                        <FileCode2 className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                        <span className="truncate">{file.path}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5 font-mono tabular-nums">
                        <span className="text-status-success">+{file.addedLines}</span>
                        <span className="text-destructive">-{file.removedLines}</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/80 bg-muted/20 px-3 py-2 text-xs">
              <Checkbox
                checked={cleanupAfterMerge}
                disabled={merging}
                onCheckedChange={(v) => setCleanupAfterMerge(v === true)}
              />
              <span className="text-foreground">
                {t(
                  'pelago.ide.localMerge.cleanupAfterMerge',
                  'Archive and clean up this isolated branch worktree after merge'
                )}
              </span>
            </label>
          </div>
        ) : null}

        <DialogFooter>
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={loading || merging}
              onClick={() => void refreshPreview()}
            >
              <RefreshCw className="size-3.5" aria-hidden />
              <span>{t('pelago.ide.localMerge.recheck', 'Re-check')}</span>
            </Button>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={merging}
                onClick={() => onOpenChange(false)}
              >
                {t('ztc.cards.cancel', 'Cancel')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="default"
                disabled={loading || merging || !preview?.canMerge || preview.worktreeId !== worktreeId}
                data-pelago-local-merge-confirm=""
                onClick={() => void handleConfirmMerge()}
              >
                {merging ? (
                  <LoadingSpinner className="size-3.5" />
                ) : (
                  <GitMerge className="size-3.5" aria-hidden />
                )}
                <span>
                  {merging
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

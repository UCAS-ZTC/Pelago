// Two-step conflict preview & backup-then-restore dialog for Execution Audit file rollbacks.
import { AlertTriangle, FileDiff, Loader2, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoAuditRollbackPreview } from '../../../../shared/ztc-bots/pelago-governance-contract'

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B'
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${bytes} B`
}

export function PelagoAuditRollbackConflictDialog({
  preview,
  busy,
  refreshing = false,
  onClose,
  onRefreshPreview,
  onConfirmBackupAndRestore
}: {
  preview: PelagoAuditRollbackPreview | null
  busy: boolean
  refreshing?: boolean
  onClose: () => void
  onRefreshPreview?: () => void
  onConfirmBackupAndRestore: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const isOversized = preview?.conflictKind === 'oversized'
  const isBusyOrRefreshing = busy || refreshing
  const liveExists = preview?.liveExists !== false
  const isDeleteTarget = preview?.targetOp === 'delete'

  const conflictDesc =
    preview?.conflictKind === 'recreated'
      ? t(
          'ztc.org.audit.conflict.recreatedDesc',
          'A new file now exists at this path after the audited deletion.'
        )
      : preview?.conflictKind === 'missing_on_disk'
        ? t(
            'ztc.org.audit.conflict.missingDesc',
            'The file was removed or moved after this audited change.'
          )
        : preview?.conflictKind === 'oversized'
          ? t(
              'ztc.org.audit.conflict.oversizedDesc',
              'The current file exceeds the 2 MB safety backup limit and must be reviewed manually.'
            )
          : t(
              'ztc.org.audit.conflict.modifiedDesc',
              'This file has been modified again since the audited change.'
            )

  const promiseText = !liveExists
    ? t(
        'ztc.org.audit.conflict.restoreMissingPromise',
        'Because no file currently exists at this path, Pelago will restore the previous snapshot directly AND record a reversible audit snapshot so you can always undo.'
      )
    : isDeleteTarget
      ? t(
          'ztc.org.audit.conflict.backupDeletePromise',
          'Before removing this file, Pelago will save a private (0600) backup copy of the current file outside your Git worktree AND record a reversible audit snapshot so you can always undo.'
        )
      : t(
          'ztc.org.audit.conflict.backupPromise',
          'Before restoring, Pelago will save a private (0600) backup copy of the current file outside your Git worktree AND record a reversible audit snapshot so you can always undo.'
        )

  const confirmLabel = !liveExists
    ? t('ztc.org.audit.conflict.restoreMissingBtn', 'Restore historical snapshot')
    : isDeleteTarget
      ? t('ztc.org.audit.conflict.backupAndDeleteBtn', 'Back up current copy & remove file')
      : t('ztc.org.audit.conflict.backupAndRestoreBtn', 'Back up current copy & restore')

  return (
    <Dialog
      open={preview !== null}
      onOpenChange={(open) => {
        if (!open && !isBusyOrRefreshing) {
          onClose()
        }
      }}
    >
      <DialogContent
        size="form"
        busy={isBusyOrRefreshing}
        initialFocus="cancel"
        data-pelago-rollback-conflict-dialog=""
        className="flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>
            <span className="flex items-center gap-2">
              <AlertTriangle className="size-4 shrink-0 text-status-warning-text" aria-hidden />
              <span className="truncate">
                {t('ztc.org.audit.conflict.title', 'The file was changed again since then')}
              </span>
            </span>
          </DialogTitle>
          <DialogDescription>{conflictDesc}</DialogDescription>
        </DialogHeader>

        {preview ? (
          <div className="scrollbar-sleek min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border/80 bg-muted/20 px-3 py-2 text-2xs">
              <FileDiff className="size-3.5 shrink-0 text-primary" aria-hidden />
              <span
                className="min-w-0 flex-1 basis-48 truncate font-mono text-foreground"
                title={preview.relativePath}
              >
                {preview.relativePath}
              </span>
              <Badge variant="outline">
                {t('ztc.org.audit.conflict.liveSize', 'Current: {{size}}', {
                  size: preview.liveExists
                    ? formatBytes(preview.liveByteLength)
                    : t('ztc.org.audit.conflict.absent', 'Missing')
                })}
              </Badge>
              <Badge variant="secondary">
                {preview.targetOp === 'delete'
                  ? t('ztc.org.audit.conflict.targetDelete', 'Target: Remove file')
                  : t('ztc.org.audit.conflict.targetSize', 'Target: {{size}}', {
                      size: formatBytes(preview.targetByteLength)
                    })}
              </Badge>
            </div>

            {preview.diffText ? (
              <div className="space-y-1">
                <div className="text-3xs font-medium text-muted-foreground">
                  {t(
                    'ztc.org.audit.conflict.diffLabel',
                    'Changes if restored (Current on disk → Target snapshot)'
                  )}
                </div>
                <pre
                  data-pelago-rollback-conflict-diff=""
                  className="scrollbar-sleek max-h-60 overflow-x-auto overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-border/80 bg-background p-2.5 font-mono text-3xs leading-relaxed text-foreground"
                >
                  {preview.diffText}
                </pre>
                {preview.diffTruncated ? (
                  <p className="text-3xs text-muted-foreground">
                    {t(
                      'ztc.org.audit.conflict.diffTruncatedHint',
                      'Preview truncated for readability; the full file will still be backed up before restoring.'
                    )}
                  </p>
                ) : null}
              </div>
            ) : (
              <div className="rounded-lg border border-border/70 bg-muted/15 px-3 py-2.5 text-2xs text-muted-foreground">
                {preview.isBinary
                  ? t(
                      'ztc.org.audit.conflict.binaryDiffUnavailable',
                      'Binary file — inline text diff is unavailable.'
                    )
                  : t(
                      'ztc.org.audit.conflict.diffUnavailable',
                      'Diff preview exceeded the display size limit.'
                    )}
              </div>
            )}

            {!isOversized ? (
              <div className="flex items-start gap-2 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-2xs text-foreground">
                <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
                <p className="leading-relaxed">{promiseText}</p>
              </div>
            ) : null}
          </div>
        ) : null}

        <DialogFooter className="shrink-0">
          <DialogCancel disabled={isBusyOrRefreshing} onClick={onClose}>
            {t('ztc.cards.cancel', 'Cancel')}
          </DialogCancel>
          {onRefreshPreview ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isBusyOrRefreshing}
              onClick={onRefreshPreview}
            >
              <RefreshCw
                className={
                  refreshing
                    ? 'size-3.5 animate-spin motion-reduce:animate-none'
                    : 'size-3.5'
                }
                aria-hidden
              />
              <span>{t('ztc.org.audit.conflict.refreshDiffBtn', 'Refresh diff')}</span>
            </Button>
          ) : null}
          {!isOversized ? (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={isBusyOrRefreshing}
              data-pelago-rollback-confirm-backup-restore=""
              onClick={onConfirmBackupAndRestore}
            >
              {busy ? (
                <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : (
                <RotateCcw className="size-3.5" aria-hidden />
              )}
              <span>{confirmLabel}</span>
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

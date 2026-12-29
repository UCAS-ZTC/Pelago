// Engineering Mode body component extracted from PelagoLocalBranchMergeDialog to stay within the file size budget.
import { AlertTriangle, ArrowRight, FileCode2, GitBranch } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import type { useTranslate } from '@/i18n/use-translate'
import type { LocalBranchMergePreviewResult } from '../../../shared/git/local-branch-merge-types'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'
import { LocalMergeCheckRow } from './pelago-local-merge-dialog-parts'

export function PelagoEngineeringMergeDialogBody({
  preview,
  pendingDirtyEntries,
  autoCommitReady,
  blockedMessage,
  cleanupAfterMerge,
  merging,
  onCleanupChange,
  t
}: {
  preview: LocalBranchMergePreviewResult
  pendingDirtyEntries?: readonly GitStatusEntry[]
  autoCommitReady: boolean
  blockedMessage: string | null
  cleanupAfterMerge: boolean
  merging: boolean
  onCleanupChange: (checked: boolean) => void
  t: ReturnType<typeof useTranslate>
}): React.JSX.Element {
  return (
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

      {autoCommitReady ? (
        <div
          role="status"
          data-pelago-local-merge-autocommit-note=""
          className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-xs text-foreground"
        >
          <GitBranch className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 break-words">
            {t(
              'pelago.ide.worktree.autoCommitPreviewNote',
              'Confirming will auto-commit {{count}} modified file(s) as "AI: …" before merging into {{target}}.',
              {
                count: pendingDirtyEntries?.length ?? preview.sourceDirtyCount,
                target: preview.targetBranch || 'main'
              }
            )}
          </span>
        </div>
      ) : null}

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
          <div className="scrollbar-sleek max-h-36 overflow-y-auto rounded-lg border border-border bg-muted/20 p-1.5">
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
          onCheckedChange={(v) => onCleanupChange(v === true)}
        />
        <span className="text-foreground">
          {t(
            'pelago.ide.localMerge.cleanupAfterMerge',
            'Archive and clean up this isolated branch worktree after merge'
          )}
        </span>
      </label>
    </div>
  )
}

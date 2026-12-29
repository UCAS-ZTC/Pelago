// Plain-language Company Mode body & description helpers for PelagoLocalBranchMergeDialog.
import { AlertTriangle, FileCode2, GitBranch } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import type { useTranslate } from '@/i18n/use-translate'
import type { LocalBranchMergePreviewResult } from '../../../shared/git/local-branch-merge-types'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'
import { LocalMergeCheckRow } from './pelago-local-merge-dialog-parts'

type DisplayFileItem = {
  path: string
  addedLines?: number
  removedLines?: number
}

export function resolveMergeProjectName(
  projectName: string | undefined,
  repoPath: string | undefined
): string {
  const explicit = projectName?.trim()
  if (explicit) {
    return explicit
  }
  const cleanedPath = repoPath?.replace(/[\\/]+$/, '').trim()
  if (!cleanedPath) {
    return ''
  }
  const segments = cleanedPath.split(/[\\/]/)
  return segments.at(-1)?.trim() ?? ''
}

export function collectCompanyMergeDisplayFiles(
  preview: LocalBranchMergePreviewResult | null,
  pendingDirtyEntries: readonly GitStatusEntry[] | undefined
): DisplayFileItem[] {
  const byPath = new Map<string, DisplayFileItem>()
  for (const file of preview?.files ?? []) {
    byPath.set(file.path, {
      path: file.path,
      addedLines: file.addedLines,
      removedLines: file.removedLines
    })
  }
  for (const entry of pendingDirtyEntries ?? []) {
    const normalized = entry.path.replaceAll('\\', '/')
    if (normalized && !byPath.has(normalized)) {
      byPath.set(normalized, { path: normalized })
    }
  }
  return [...byPath.values()]
}

export function countUniquePendingDirtyFiles(
  pendingDirtyEntries: readonly GitStatusEntry[] | undefined
): number {
  const unique = new Set<string>()
  for (const entry of pendingDirtyEntries ?? []) {
    const normalized = entry.path.replaceAll('\\', '/')
    if (normalized) {
      unique.add(normalized)
    }
  }
  return unique.size
}

export function formatCompanyMergeDescription({
  t,
  fileCount,
  projectName
}: {
  t: ReturnType<typeof useTranslate>
  fileCount: number
  projectName: string
}): string {
  if (fileCount > 0 && projectName) {
    return t(
      'pelago.acceptCode.dialogDescWithFilesProject',
      'Put changes from {{count}} file(s) into project {{project}}. Pelago will check for conflicts first.',
      { count: fileCount, project: projectName }
    )
  }
  if (fileCount > 0) {
    return t(
      'pelago.acceptCode.dialogDescWithFiles',
      'Put changes from {{count}} file(s) into your project. Pelago will check for conflicts first.',
      { count: fileCount }
    )
  }
  if (projectName) {
    return t(
      'pelago.acceptCode.dialogDescProject',
      'Put these changes into project {{project}}. Pelago will check for conflicts first.',
      { project: projectName }
    )
  }
  return t(
    'pelago.acceptCode.dialogDescGeneric',
    'Put these changes into your project. Pelago will check for conflicts first.'
  )
}

export function PelagoCompanyMergeDialogBody({
  preview,
  defaultTargetBranch,
  pendingDirtyEntries,
  autoCommitReady,
  blockedMessage,
  cleanupAfterMerge,
  merging,
  onCleanupChange,
  t
}: {
  preview: LocalBranchMergePreviewResult
  defaultTargetBranch?: string
  pendingDirtyEntries?: readonly GitStatusEntry[]
  autoCommitReady: boolean
  blockedMessage: string | null
  cleanupAfterMerge: boolean
  merging: boolean
  onCleanupChange: (checked: boolean) => void
  t: ReturnType<typeof useTranslate>
}): React.JSX.Element {
  const displayFiles = collectCompanyMergeDisplayFiles(preview, pendingDirtyEntries)
  const displayFileCount = Math.max(displayFiles.length, preview.changedFileCount)
  const pendingUniqueCount = countUniquePendingDirtyFiles(pendingDirtyEntries)

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-1.5 text-xs">
        <LocalMergeCheckRow
          ok={preview.targetClean}
          label={t('pelago.acceptCode.checkMainProject', 'Main project status')}
          detail={
            preview.targetClean
              ? t('pelago.acceptCode.checkReady', 'Ready')
              : t('pelago.acceptCode.checkUnsavedCount', '{{count}} unsaved change(s)', {
                  count: preview.targetDirtyCount
                })
          }
        />
        <LocalMergeCheckRow
          ok={!preview.hasConflicts}
          label={t('pelago.acceptCode.checkConflicts', 'Conflict check')}
          detail={
            preview.hasConflicts
              ? t('pelago.acceptCode.checkConflictsFound', '{{count}} conflicting file(s)', {
                  count: Math.max(1, preview.conflictFiles.length)
                })
              : t('pelago.acceptCode.checkNoConflicts', 'No conflicts')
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
              'pelago.acceptCode.autoSaveNote',
              '{{count}} edited file(s) in this copy will be saved and added to your project automatically.',
              { count: pendingUniqueCount > 0 ? pendingUniqueCount : preview.sourceDirtyCount }
            )}
          </span>
        </div>
      ) : null}

      {blockedMessage ? (
        <div
          role="alert"
          data-pelago-local-merge-blocked=""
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

      {displayFiles.length > 0 ? (
        <div className="flex flex-col gap-1">
          <div className="text-2xs font-medium text-muted-foreground">
            {t('pelago.acceptCode.changedFilesHeading', 'Files to update ({{count}})', {
              count: displayFileCount
            })}
          </div>
          <div className="scrollbar-sleek max-h-36 overflow-y-auto rounded-lg border border-border bg-muted/20 p-1.5">
            {displayFiles.map((file) => (
              <div
                key={file.path}
                className="flex items-center justify-between gap-2 rounded px-1.5 py-1 text-2xs"
              >
                <span className="flex min-w-0 items-center gap-1.5 font-mono text-foreground/90">
                  <FileCode2 className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="truncate">{file.path}</span>
                </span>
                {file.addedLines !== undefined && file.removedLines !== undefined ? (
                  <span className="flex shrink-0 items-center gap-1.5 font-mono tabular-nums">
                    <span className="text-status-success">+{file.addedLines}</span>
                    <span className="text-destructive">-{file.removedLines}</span>
                  </span>
                ) : null}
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
            'pelago.acceptCode.cleanupAfterApply',
            'Clean up the temporary copy after applying'
          )}
        </span>
      </label>

      <div
        data-pelago-accept-code-tech-details=""
        className="truncate font-mono text-3xs text-muted-foreground"
      >
        {t('pelago.acceptCode.technicalBranchInfo', 'Branch: {{source}} → {{target}}', {
          source: preview.sourceBranch || '—',
          target: preview.targetBranch || defaultTargetBranch || 'main'
        })}
      </div>
    </div>
  )
}

// Expanded Git / non-Git folder snapshot file list with clickable Diff jumps and per-file rollback controls.
import { RotateCcw } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'
import type { FolderSnapshotReviewEntry } from './pelago-ide-agent-review'
import type { DiffStatsSummary } from './pelago-ide-transaction-review-ops'

function statusBadgeLetter(status: string): string {
  if (status === 'added' || status === 'untracked') {
    return 'A'
  }
  if (status === 'deleted') {
    return 'D'
  }
  return status[0]?.toUpperCase() || 'M'
}

function statusBadgeColor(status: string): string {
  if (status === 'deleted') {
    return 'text-destructive'
  }
  if (status === 'added' || status === 'untracked') {
    return 'text-status-success'
  }
  return 'text-primary'
}

export function PelagoIdeReviewFileList({
  isGitWorkspace,
  gitEntries,
  diffStats,
  folderEntries,
  actionsDisabled,
  disabledTooltip,
  onJumpGitDiff,
  onRevertGitEntry,
  onJumpFolderDiff,
  onRollbackFolderEntry
}: {
  isGitWorkspace: boolean
  gitEntries: readonly GitStatusEntry[]
  diffStats: DiffStatsSummary
  folderEntries: readonly FolderSnapshotReviewEntry[]
  actionsDisabled: boolean
  disabledTooltip?: string
  onJumpGitDiff: (entry: GitStatusEntry) => void
  onRevertGitEntry: (entry: GitStatusEntry) => void
  onJumpFolderDiff: (entry: FolderSnapshotReviewEntry) => void
  onRollbackFolderEntry: (entry: FolderSnapshotReviewEntry) => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="scrollbar-sleek max-h-36 overflow-y-auto border-t border-border/60 px-1.5 py-1">
      {isGitWorkspace
        ? gitEntries.map((entry) => {
            const stat = diffStats.byPath.get(entry.path)
            const revertTip =
              disabledTooltip ?? t('pelago.ide.review.revertFile', 'Revert {{path}}', { path: entry.path })
            return (
              <div
                key={`${entry.area}:${entry.path}`}
                className="group flex items-center justify-between gap-1.5 rounded px-1.5 py-0.5 hover:bg-accent/50"
              >
                <button
                  type="button"
                  onClick={() => onJumpGitDiff(entry)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                >
                  <span
                    className={cn(
                      'w-3 shrink-0 font-mono text-3xs font-semibold uppercase',
                      statusBadgeColor(entry.status)
                    )}
                  >
                    {entry.status[0]}
                  </span>
                  <span className="truncate font-mono text-3xs text-foreground">{entry.path}</span>
                </button>
                {stat ? (
                  <span className="shrink-0 font-mono text-3xs tabular-nums">
                    <span className="text-status-success">+{stat.added}</span>{' '}
                    <span className="text-destructive">-{stat.removed}</span>
                  </span>
                ) : null}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex">
                      <button
                        type="button"
                        data-pelago-ide-git-revert={entry.path}
                        aria-label={t('pelago.ide.review.revertFile', 'Revert {{path}}', {
                          path: entry.path
                        })}
                        disabled={actionsDisabled}
                        onClick={() => onRevertGitEntry(entry)}
                        className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-background hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <RotateCcw className="size-2.5" aria-hidden />
                      </button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="left" sideOffset={4}>
                    {revertTip}
                  </TooltipContent>
                </Tooltip>
              </div>
            )
          })
        : folderEntries.map((item) => {
            const revertTip =
              disabledTooltip ?? t('pelago.ide.review.revertFile', 'Revert {{path}}', { path: item.path })
            return (
              <div
                key={item.path}
                className="group flex items-center justify-between gap-1.5 rounded px-1.5 py-0.5 hover:bg-accent/50"
              >
                <button
                  type="button"
                  data-pelago-ide-snapshot-file={item.path}
                  onClick={() => onJumpFolderDiff(item)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                >
                  <span
                    className={cn(
                      'w-3 shrink-0 font-mono text-3xs font-semibold uppercase',
                      statusBadgeColor(item.status)
                    )}
                  >
                    {statusBadgeLetter(item.status)}
                  </span>
                  <span className="truncate font-mono text-3xs text-foreground">{item.path}</span>
                </button>
                {(item.addedLines ?? 0) > 0 || (item.removedLines ?? 0) > 0 ? (
                  <span className="shrink-0 font-mono text-3xs tabular-nums">
                    <span className="text-status-success">+{item.addedLines ?? 0}</span>{' '}
                    <span className="text-destructive">-{item.removedLines ?? 0}</span>
                  </span>
                ) : (
                  <span className="shrink-0 text-3xs text-muted-foreground">{item.status}</span>
                )}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex">
                      <button
                        type="button"
                        data-pelago-ide-snapshot-revert={item.path}
                        aria-label={t('pelago.ide.review.revertFile', 'Revert {{path}}', {
                          path: item.path
                        })}
                        disabled={actionsDisabled}
                        onClick={() => onRollbackFolderEntry(item)}
                        className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-background hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <RotateCcw className="size-2.5" aria-hidden />
                      </button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="left" sideOffset={4}>
                    {revertTip}
                  </TooltipContent>
                </Tooltip>
              </div>
            )
          })}
    </div>
  )
}

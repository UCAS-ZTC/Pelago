// Engineering Mode bottom dock Problems panel: aggregates Git conflicts, check failures, and active Monaco diagnostics.
import { AlertTriangle, CheckCircle2, FileWarning, GitMerge, ShieldAlert, XCircle } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { detectLanguage } from '../../../shared/editor-language/editor-language-detect'
import { setPelagoIdeBottomTab, setPelagoIdeLeftTab } from './pelago-ide-layout-store'
import {
  usePelagoIdeProblems,
  usePelagoIdeProblemsBadgeCount,
  type PelagoIdeProblemItem
} from './use-pelago-ide-problems'

export { usePelagoIdeProblems, usePelagoIdeProblemsBadgeCount, type PelagoIdeProblemItem }

export function PelagoIdeProblemsPanel(): React.JSX.Element {
  const t = useTranslate()
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const { items, errorCount, warningCount, worktreePath } = usePelagoIdeProblems(activeWorktreeId)

  const handleOpenProblem = (item: PelagoIdeProblemItem): void => {
    const store = useAppStore.getState()
    if (item.source === 'check') {
      setPelagoIdeBottomTab('checks')
      return
    }
    if (item.source === 'git-status') {
      setPelagoIdeLeftTab('source-control')
      return
    }
    if (item.source === 'git-conflict' && item.conflictEntry && activeWorktreeId && worktreePath) {
      store.openConflictFile(
        activeWorktreeId,
        worktreePath,
        item.conflictEntry,
        detectLanguage(item.conflictEntry.path)
      )
      return
    }
    if (item.fileId && item.filePath) {
      store.setActiveFile(item.fileId, activeWorktreeId ?? undefined)
      if (item.line) {
        store.setPendingEditorReveal({
          fileId: item.fileId,
          filePath: item.filePath,
          line: item.line,
          column: item.column ?? 1,
          matchLength: 0
        })
      }
      return
    }
    if (item.filePath && activeWorktreeId) {
      const rel = item.relativePath ?? item.filePath
      store.openFile({
        filePath: item.filePath,
        relativePath: rel,
        worktreeId: activeWorktreeId,
        language: detectLanguage(item.filePath),
        mode: 'edit'
      })
    }
  }

  if (items.length === 0) {
    return (
      <div
        data-pelago-ide-problems-empty=""
        className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-6 text-center select-none"
      >
        <CheckCircle2 className="size-6 text-workspace-status-review/80" aria-hidden />
        <p className="text-xs font-medium text-foreground">
          {t('pelago.ide.noProblemsTitle', 'No problems detected')}
        </p>
        <p className="text-3xs text-muted-foreground">
          {t(
            'pelago.ide.noProblemsDesc',
            'No merge conflicts, check failures, or editor diagnostics in this workspace.'
          )}
        </p>
      </div>
    )
  }

  return (
    <div data-pelago-ide-problems-panel="" className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex h-6 shrink-0 items-center gap-3 border-b border-border/60 bg-sidebar/30 px-3 text-3xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <XCircle className="size-3 text-destructive" aria-hidden />
          {t('pelago.ide.problemsErrorsCount', '{{count}} errors', { count: errorCount })}
        </span>
        <span className="inline-flex items-center gap-1">
          <AlertTriangle className="size-3 text-status-warning-text" aria-hidden />
          {t('pelago.ide.problemsWarningsCount', '{{count}} warnings', { count: warningCount })}
        </span>
      </div>
      <ul className="scrollbar-sleek flex-1 divide-y divide-border/50 overflow-y-auto">
        {items.map((item) => {
          const isError = item.severity === 'error'
          const Icon =
            item.source === 'git-conflict'
              ? GitMerge
              : item.source === 'check'
                ? ShieldAlert
                : isError
                  ? XCircle
                  : FileWarning
          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => handleOpenProblem(item)}
                className="flex w-full cursor-pointer items-start gap-2.5 px-3 py-1.5 text-left transition-colors hover:bg-accent/55 focus-visible:bg-accent/55 focus-visible:outline-none"
              >
                <Icon
                  className={cn(
                    'mt-0.5 size-3.5 shrink-0',
                    isError ? 'text-destructive' : 'text-status-warning-text'
                  )}
                  aria-hidden
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs text-foreground">{item.title}</div>
                  {item.detail ? (
                    <div className="truncate font-mono text-3xs text-muted-foreground">
                      {item.detail}
                    </div>
                  ) : null}
                </div>
                {item.line ? (
                  <span className="shrink-0 font-mono text-3xs text-muted-foreground tabular-nums">
                    [{item.line}, {item.column ?? 1}]
                  </span>
                ) : null}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export default PelagoIdeProblemsPanel

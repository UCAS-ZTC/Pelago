// Presentational view for Briefing Home Card 2 ("Yesterday to Today"): responsive 5-col / 2-line layout and 3 states.
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  FolderCheck,
  Loader2,
  RefreshCw,
  XCircle
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { BriefingRecentResultRow } from './pelago-briefing-recent-results-model'

const HOME_RESULTS_MAX_VISIBLE = 5

function isSpreadsheetFile(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')
}

export function PelagoBriefingRecentResultsCardView({
  rows,
  doneCount,
  failedCount,
  loading,
  error,
  partialError,
  onOpenAllResults,
  onOpenRow,
  onOpenDeliverable,
  onRetry
}: {
  rows: readonly BriefingRecentResultRow[]
  doneCount: number
  failedCount: number
  loading: boolean
  error: string | null
  partialError?: string | null
  onOpenAllResults: () => void
  onOpenRow: (row: BriefingRecentResultRow) => void
  onOpenDeliverable: (row: BriefingRecentResultRow) => void
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const visible = rows.slice(0, HOME_RESULTS_MAX_VISIBLE)
  const title = t('pelago.briefing.results.title', 'Yesterday to today')
  const totalCount = doneCount + failedCount

  return (
    <section
      aria-label={title}
      data-pelago-briefing-card="recent-results"
      className="pelago-surface-card @container flex min-w-0 flex-col rounded-xl border border-border bg-card px-5 shadow-xs"
    >
      <div className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <div className="flex items-center gap-2">
            <FolderCheck className="size-4.5 shrink-0 text-primary" aria-hidden />
            <h3 className="text-base font-semibold tracking-tight text-foreground">{title}</h3>
          </div>
          {totalCount > 0 ? (
            <div
              data-pelago-briefing-results-summary=""
              className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums"
            >
              <span>
                {t('pelago.briefing.results.doneCount', '{{count}} completed', { count: doneCount })}
              </span>
              <span aria-hidden>·</span>
              <span className={failedCount > 0 ? 'text-destructive' : undefined}>
                {t('pelago.briefing.results.failedCount', '{{count}} failed', { count: failedCount })}
              </span>
            </div>
          ) : null}
        </div>

        {!error ? (
          <button
            type="button"
            data-pelago-results-view-all=""
            onClick={onOpenAllResults}
            className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span>{t('pelago.briefing.results.allResults', 'All results')}</span>
            <ChevronRight className="size-3.5" aria-hidden />
          </button>
        ) : null}
      </div>

      {partialError && visible.length > 0 ? (
        <div
          role="status"
          className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/[0.06] px-3 py-1.5 text-xs text-destructive"
        >
          <span className="min-w-0 truncate">
            {t('pelago.briefing.results.partialLoadFailed', 'Some task results could not be loaded.')}
          </span>
          <Button type="button" size="xs" variant="outline" onClick={onRetry}>
            {t('ztc.commandCenter.retry', 'Retry')}
          </Button>
        </div>
      ) : null}

      {loading && visible.length === 0 && !error ? (
        <div
          data-pelago-briefing-card-state="loading"
          aria-busy="true"
          className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center text-muted-foreground"
        >
          <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
          <p className="text-xs">
            {t('pelago.briefing.results.loading', 'Loading task results…')}
          </p>
        </div>
      ) : error && visible.length === 0 ? (
        <div
          role="alert"
          data-pelago-briefing-card-state="error"
          className="flex flex-1 flex-col items-center justify-center gap-2.5 py-10 text-center text-muted-foreground"
        >
          <AlertTriangle className="size-6 text-destructive" aria-hidden />
          <p className="text-sm font-semibold text-foreground">
            {t('pelago.briefing.results.loadFailed', 'Could not load task results')}
          </p>
          <Button type="button" size="xs" variant="outline" onClick={onRetry}>
            <RefreshCw className="size-3.5" aria-hidden />
            <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
          </Button>
        </div>
      ) : visible.length === 0 ? (
        <div
          data-pelago-briefing-card-state="empty"
          className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center text-muted-foreground"
        >
          <FolderCheck className="size-6" aria-hidden />
          <p className="text-sm font-semibold text-foreground">
            {t('pelago.briefing.results.empty', 'No task results yet')}
          </p>
          <p className="text-xs text-muted-foreground">
            {t('pelago.briefing.results.emptyHint', 'Finished files will appear here to open directly.')}
          </p>
        </div>
      ) : (
        <div data-pelago-briefing-card-state="ready" className="flex flex-1 flex-col pb-2">
          <div className="hidden grid-cols-[minmax(0,1.33fr)_minmax(0,0.57fr)_minmax(0,0.67fr)_minmax(0,0.53fr)_minmax(0,1.2fr)] items-center gap-3 pb-1.5 text-xs text-muted-foreground @[42rem]:grid">
            <span>{t('pelago.briefing.results.col.task', 'Task')}</span>
            <span>{t('pelago.briefing.results.col.employee', 'Employee')}</span>
            <span>{t('pelago.briefing.results.col.time', 'Time')}</span>
            <span>{t('pelago.briefing.results.col.outcome', 'Result')}</span>
            <span>{t('pelago.briefing.results.col.file', 'Deliverable')}</span>
          </div>

          <ul className="flex flex-1 flex-col divide-y divide-border border-t border-border">
            {visible.map((row) => {
              const done = row.outcome === 'done'
              const FileIcon = row.deliverable && isSpreadsheetFile(row.deliverable.name)
                ? FileSpreadsheet
                : FileText
              return (
                <li
                  key={row.id}
                  data-pelago-briefing-result-row={row.id}
                  className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 py-2.5 @[42rem]:grid-cols-[minmax(0,1.33fr)_minmax(0,0.57fr)_minmax(0,0.67fr)_minmax(0,0.53fr)_minmax(0,1.2fr)] @[42rem]:gap-3"
                >
                  <button
                    type="button"
                    onClick={() => onOpenRow(row)}
                    className="min-w-0 cursor-pointer truncate text-left text-sm font-medium text-foreground transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
                    title={row.title}
                  >
                    {row.title}
                  </button>

                  <span className="hidden truncate text-xs text-muted-foreground @[42rem]:block">
                    {row.who}
                  </span>

                  <span className="hidden truncate text-xs text-muted-foreground tabular-nums @[42rem]:block">
                    {row.timeText}
                  </span>

                  <span
                    className={
                      done
                        ? 'inline-flex items-center justify-end gap-1 whitespace-nowrap text-xs text-status-success @[42rem]:justify-start'
                        : 'inline-flex items-center justify-end gap-1 whitespace-nowrap text-xs text-destructive @[42rem]:justify-start'
                    }
                  >
                    {done ? (
                      <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
                    ) : (
                      <XCircle className="size-3.5 shrink-0" aria-hidden />
                    )}
                    <span>
                      {done
                        ? t('pelago.briefing.results.statusDone', 'Done')
                        : t('pelago.briefing.results.statusFailed', 'Failed')}
                    </span>
                  </span>

                  <span className="truncate text-xs text-muted-foreground tabular-nums @[42rem]:hidden">
                    {row.who} · {row.timeText}
                  </span>

                  <div className="flex min-w-0 justify-end @[42rem]:justify-start">
                    {row.deliverable ? (
                      <button
                        type="button"
                        data-pelago-briefing-result-file={row.deliverable.name}
                        aria-label={t('pelago.briefing.results.openFileAria', 'Open {{name}}', {
                          name: row.deliverable.name
                        })}
                        title={row.deliverable.path ?? row.deliverable.name}
                        onClick={() => onOpenDeliverable(row)}
                        className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-left text-xs text-primary transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <FileIcon className="size-3.5 shrink-0" aria-hidden />
                        <span className="truncate">{row.deliverable.name}</span>
                      </button>
                    ) : (
                      <span
                        className="text-xs text-muted-foreground"
                        aria-label={t('pelago.briefing.results.noFileAria', 'No file')}
                      >
                        —
                      </span>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </section>
  )
}

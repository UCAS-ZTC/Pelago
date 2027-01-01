// Presentational view for Briefing Home Card 2 ("Yesterday to Today"): responsive 5-col / 2-line layout, multi-file turn label, honest counts, offline states, and design4 visual parity.
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  FileSpreadsheet,
  FileText,
  FolderCheck,
  Loader2,
  RefreshCw,
  WifiOff,
  XCircle
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { INLINE_TEXT_SOURCE_LABEL } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { BriefingRecentResultRow } from './pelago-briefing-recent-results-model'

const HOME_RESULTS_MAX_VISIBLE = 5

/** Names, times and states take what they need; the task's title gets the rest. */
const RESULT_COLUMNS =
  '@[45.625rem]:grid-cols-[minmax(0,2fr)_6.5rem_7rem_5rem_minmax(0,1fr)]'

const OUTCOME_LOOK = {
  done: { tone: 'text-status-success', Icon: CheckCircle2 },
  failed: { tone: 'text-destructive', Icon: XCircle },
  review: { tone: 'text-primary', Icon: CircleDot }
} as const

function isSpreadsheetFile(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')
}

export function PelagoBriefingRecentResultsCardView({
  rows,
  doneCount,
  failedCount,
  countsExact = true,
  offline = false,
  hasLoaded = true,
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
  countsExact?: boolean
  offline?: boolean
  hasLoaded?: boolean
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
  const title = t('pelago.briefing.results.title', 'Recent results')
  const totalCount = doneCount + failedCount
  const showOfflineEmpty = offline && !hasLoaded && visible.length === 0
  const showOfflineCached = offline && (hasLoaded || visible.length > 0)
  const effectiveEmptyError = visible.length === 0 ? (error ?? partialError ?? null) : null

  return (
    <section
      aria-label={title}
      data-pelago-briefing-card="recent-results"
      className="pelago-surface-card @container flex min-w-0 flex-col rounded-[14px] border border-border bg-card px-3.5 shadow-xs @[64rem]/briefing-board:px-4 @[80rem]/briefing-board:px-[21px]"
    >
      <div className="flex min-h-[50px] shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2.5 @[64rem]/briefing-board:min-h-[62px]">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <div className="flex items-center gap-2.5">
            <FolderCheck className="size-5 shrink-0 text-primary" aria-hidden />
            <h3 className="text-base font-semibold tracking-tight text-foreground @[64rem]/briefing-board:text-[17px] @[80rem]/briefing-board:text-[18px]">
              {title}
            </h3>
          </div>
          {countsExact && totalCount > 0 ? (
            <div
              data-pelago-briefing-results-summary=""
              className="flex items-center gap-2.5 text-xs text-muted-foreground tabular-nums @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm"
            >
              <span>
                {t('pelago.briefing.results.doneCount', '{{count}} completed', { count: doneCount })}
              </span>
              {failedCount > 0 ? (
                <>
                  <span className="h-3.5 w-px bg-border" aria-hidden />
                  <span className="text-destructive">
                    {t('pelago.briefing.results.failedCount', '{{count}} failed', {
                      count: failedCount
                    })}
                  </span>
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        {!effectiveEmptyError && !showOfflineEmpty ? (
          <button
            type="button"
            data-pelago-results-view-all=""
            onClick={onOpenAllResults}
            className="inline-flex min-h-[30px] shrink-0 cursor-pointer items-center gap-0.5 rounded-[7px] px-1.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm"
          >
            <span>{t('pelago.briefing.results.allResults', 'All results')}</span>
            <ChevronRight className="size-3.5" aria-hidden />
          </button>
        ) : null}
      </div>

      {showOfflineCached ? (
        <div
          role="status"
          data-pelago-briefing-offline-cached=""
          className="mb-2 flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
        >
          <WifiOff className="size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 truncate">
            {t('pelago.briefing.offline.cachedNotice', 'Offline — showing last loaded data')}
          </span>
        </div>
      ) : null}

      {partialError && visible.length > 0 ? (
        <div
          role="status"
          data-pelago-briefing-results-partial-error=""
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

      {showOfflineEmpty ? (
        <div
          data-pelago-briefing-card-state="offline"
          className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center text-muted-foreground"
        >
          <WifiOff className="size-6" aria-hidden />
          <p className="text-sm font-semibold text-foreground">
            {t('pelago.briefing.offline.empty', 'Offline — will appear when reconnected')}
          </p>
        </div>
      ) : loading && visible.length === 0 && !effectiveEmptyError ? (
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
      ) : effectiveEmptyError ? (
        <div
          role="alert"
          data-pelago-briefing-card-state="error"
          className="flex flex-1 flex-col items-center justify-center gap-2.5 py-10 text-center text-muted-foreground"
        >
          <AlertTriangle className="size-6 text-destructive" aria-hidden />
          <p className="text-sm font-semibold text-foreground">
            {partialError && !error
              ? t(
                  'pelago.briefing.results.partialLoadFailed',
                  'Some task results could not be loaded.'
                )
              : t('pelago.briefing.results.loadFailed', 'Could not load task results')}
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
        <div data-pelago-briefing-card-state="ready" className="flex flex-1 flex-col pb-1.5">
          <div
            className={cn(
              'hidden min-h-[34px] items-center gap-3 text-xs text-muted-foreground @[45.625rem]:grid @[80rem]/briefing-board:text-[13px]',
              RESULT_COLUMNS
            )}
          >
            <span>{t('pelago.briefing.results.col.task', 'Task')}</span>
            <span>{t('pelago.briefing.results.col.employee', 'Employee')}</span>
            <span>{t('pelago.briefing.results.col.time', 'Time')}</span>
            <span>{t('pelago.briefing.results.col.outcome', 'Result')}</span>
            <span>{t('pelago.briefing.results.col.file', 'Deliverable')}</span>
          </div>

          <ul className="flex flex-1 flex-col divide-y divide-border border-t border-border">
            {visible.map((row) => {
              const { tone, Icon: OutcomeIcon } = OUTCOME_LOOK[row.outcome]
              const isText = row.deliverable?.name === INLINE_TEXT_SOURCE_LABEL
              const FileIcon =
                row.deliverable && isSpreadsheetFile(row.deliverable.name)
                  ? FileSpreadsheet
                  : FileText
              const fileName = isText
                ? t('pelago.briefing.results.inlineText', 'Text')
                : (row.deliverable?.name ?? '')
              const deliverableLabel = row.deliverable
                ? row.deliverable.fileCount && row.deliverable.fileCount > 1
                  ? t('pelago.briefing.results.multiFileLabel', '{{name}} ({{count}} files)', {
                      name: fileName,
                      count: row.deliverable.fileCount
                    })
                  : fileName
                : null
              return (
                <li
                  key={row.id}
                  data-pelago-briefing-result-row={row.id}
                  className={cn(
                    'grid min-h-[56px] min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 py-2.5 @[45.625rem]:gap-3',
                    RESULT_COLUMNS
                  )}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenRow(row)}
                      className="min-w-0 cursor-pointer truncate text-left text-sm font-medium text-foreground transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-ring @[80rem]/briefing-board:text-[15px]"
                      title={row.title}
                    >
                      {row.title}
                    </button>
                    {row.fineRuns ? (
                      <span data-pelago-fine-runs={row.fineRuns} className="shrink-0 text-xs text-muted-foreground">
                        {t('pelago.matter.runsFine', 'last {{count}} fine', { count: row.fineRuns })}
                      </span>
                    ) : null}
                    {row.unifiedRun?.isCorrectedReport ? (
                      <Badge variant="referenceLabel" className="shrink-0">
                        {t('pelago.org.delegation.correctedShort', 'Corrected')}
                      </Badge>
                    ) : null}
                  </span>

                  <span className="hidden truncate text-xs text-muted-foreground @[45.625rem]:block @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm">
                    {row.who}
                  </span>

                  <span className="hidden truncate text-xs text-muted-foreground tabular-nums @[45.625rem]:block @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm">
                    {row.timeText}
                  </span>

                  <span
                    data-pelago-briefing-result-outcome={row.outcome}
                    className={cn(
                      'inline-flex items-center justify-end gap-1 whitespace-nowrap text-xs @[45.625rem]:justify-start @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm',
                      tone
                    )}
                  >
                    <OutcomeIcon className="size-3.5 shrink-0" aria-hidden />
                    <span>
                      {row.outcome === 'done'
                        ? t('pelago.briefing.results.statusDone', 'Done')
                        : row.outcome === 'failed'
                          ? t('pelago.briefing.results.statusFailed', 'Failed')
                          : t('pelago.briefing.results.statusReview', 'To accept')}
                    </span>
                  </span>

                  <span className="truncate text-xs text-muted-foreground tabular-nums @[45.625rem]:hidden">
                    {row.who} · {row.timeText}
                  </span>

                  <div className="flex min-w-0 justify-end @[45.625rem]:justify-start">
                    {row.deliverable && deliverableLabel ? (
                      <button
                        type="button"
                        data-pelago-briefing-result-file={row.deliverable.name}
                        aria-label={t('pelago.briefing.results.openFileAria', 'Open {{name}}', {
                          name: deliverableLabel
                        })}
                        title={row.deliverable.path ?? deliverableLabel}
                        onClick={() => onOpenDeliverable(row)}
                        className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-left text-xs text-primary transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-ring @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm"
                      >
                        {isText ? null : <FileIcon className="size-4 shrink-0" aria-hidden />}
                        <span className="truncate">{deliverableLabel}</span>
                      </button>
                    ) : (
                      <span
                        className="text-xs text-muted-foreground @[64rem]/briefing-board:text-[13px]"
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

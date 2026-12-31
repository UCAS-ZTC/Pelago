// Filter & multi-page/multi-sheet selector bar for PelagoEvidenceSection (PDF pages, PPTX slides, XLSX sheets).
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

export type EvidenceFilterMode = 'all' | 'grounded' | 'ungrounded'

const EMPTY_SHEETS: readonly string[] = []

export function PelagoEvidenceFilterBar({
  filter,
  counts,
  availablePages,
  effectiveSelectedPage,
  pagePrefix = 'P.',
  availableSheets = EMPTY_SHEETS,
  effectiveSelectedSheet = null,
  onSelectFilter,
  onSelectPage,
  onSelectSheet
}: {
  filter: EvidenceFilterMode
  counts: { all: number; grounded: number; ungrounded: number }
  availablePages: readonly number[]
  effectiveSelectedPage: number | null
  pagePrefix?: 'P.' | 'S.'
  availableSheets?: readonly string[]
  effectiveSelectedSheet?: string | null
  onSelectFilter: (next: EvidenceFilterMode) => void
  onSelectPage: (next: number | null) => void
  onSelectSheet?: (next: string | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-wrap items-center gap-1">
      {(
        [
          ['all', t('ztc.commandCenter.filterAll', 'All'), counts.all],
          ['grounded', t('pelago.evidence.filterGrounded', 'In the source'), counts.grounded],
          ['ungrounded', t('pelago.evidence.filterUngrounded', 'Not in the source'), counts.ungrounded]
        ] as const
      ).map(([id, label, count]) => (
        <button
          key={id}
          type="button"
          aria-pressed={filter === id}
          onClick={() => onSelectFilter(id)}
          className={cn(
            'rounded-full border px-2 py-0.5 text-3xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            filter === id
              ? 'border-primary/60 bg-accent text-accent-foreground'
              : 'border-border bg-card text-muted-foreground hover:text-foreground'
          )}
        >
          {`${label} (${count})`}
        </button>
      ))}
      {availablePages.length > 1 ? (
        <>
          <button
            type="button"
            aria-pressed={effectiveSelectedPage === null}
            onClick={() => onSelectPage(null)}
            className={cn(
              'ml-1 rounded-full border px-2 py-0.5 font-mono text-3xs transition-colors',
              effectiveSelectedPage === null
                ? 'border-primary/60 bg-primary/10 text-foreground'
                : 'border-border bg-card text-muted-foreground hover:text-foreground'
            )}
          >
            {pagePrefix === 'S.'
              ? t('pelago.evidence.allSlides', 'All slides')
              : t('pelago.evidence.allPages', 'All pages')}
          </button>
          {availablePages.length <= 12 ? (
            availablePages.map((pg) => (
              <button
                key={pg}
                type="button"
                aria-pressed={effectiveSelectedPage === pg}
                onClick={() => onSelectPage(effectiveSelectedPage === pg ? null : pg)}
                className={cn(
                  'rounded-full border px-2 py-0.5 font-mono text-3xs tabular-nums transition-colors',
                  effectiveSelectedPage === pg
                    ? 'border-primary/60 bg-primary/10 text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground'
                )}
              >
                {`${pagePrefix}${pg}`}
              </button>
            ))
          ) : (
            <select
              aria-label={t('pelago.evidence.selectPage', 'Filter by page')}
              value={effectiveSelectedPage === null ? '' : String(effectiveSelectedPage)}
              onChange={(e) => onSelectPage(e.target.value ? Number(e.target.value) : null)}
              className="h-6 rounded-full border border-border bg-card px-2 font-mono text-3xs tabular-nums text-foreground"
            >
              <option value="">
                {pagePrefix === 'S.'
                  ? t('pelago.evidence.allSlides', 'All slides')
                  : t('pelago.evidence.allPages', 'All pages')}
              </option>
              {availablePages.map((pg) => (
                <option key={pg} value={String(pg)}>
                  {`${pagePrefix}${pg}`}
                </option>
              ))}
            </select>
          )}
        </>
      ) : null}
      {availableSheets.length > 1 && onSelectSheet ? (
        <>
          <button
            type="button"
            aria-pressed={effectiveSelectedSheet === null}
            onClick={() => onSelectSheet(null)}
            className={cn(
              'ml-1 rounded-full border px-2 py-0.5 font-mono text-3xs transition-colors',
              effectiveSelectedSheet === null
                ? 'border-primary/60 bg-primary/10 text-foreground'
                : 'border-border bg-card text-muted-foreground hover:text-foreground'
            )}
          >
            {t('pelago.evidence.allSheets', 'All sheets')}
          </button>
          {availableSheets.length <= 10 ? (
            availableSheets.map((sheet) => (
              <button
                key={sheet}
                type="button"
                aria-pressed={effectiveSelectedSheet === sheet}
                onClick={() => onSelectSheet(effectiveSelectedSheet === sheet ? null : sheet)}
                className={cn(
                  'max-w-44 truncate rounded-full border px-2 py-0.5 font-mono text-3xs transition-colors',
                  effectiveSelectedSheet === sheet
                    ? 'border-primary/60 bg-primary/10 text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground'
                )}
              >
                {sheet}
              </button>
            ))
          ) : (
            <select
              aria-label={t('pelago.evidence.selectSheet', 'Filter by worksheet')}
              value={effectiveSelectedSheet ?? ''}
              onChange={(e) => onSelectSheet(e.target.value || null)}
              className="h-6 rounded-full border border-border bg-card px-2 font-mono text-3xs text-foreground"
            >
              <option value="">{t('pelago.evidence.allSheets', 'All sheets')}</option>
              {availableSheets.map((sheet) => (
                <option key={sheet} value={sheet}>
                  {sheet}
                </option>
              ))}
            </select>
          )}
        </>
      ) : null}
    </div>
  )
}

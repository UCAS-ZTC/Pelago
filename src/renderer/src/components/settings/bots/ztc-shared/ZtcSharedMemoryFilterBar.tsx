// Search, source, and provenance filter toolbar for Shared Brain memory entries.
import { useRef } from 'react'
import { Search, X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

export type SharedMemoryProvenanceFilter = 'all' | 'grounded' | 'manual'

export function ZtcSharedMemoryFilterBar({
  totalCount,
  query,
  sources,
  activeSource,
  groundedFactCount,
  activeProvenance,
  onQueryChange,
  onSourceChange,
  onProvenanceChange
}: {
  totalCount: number
  query: string
  sources: readonly string[]
  activeSource: string
  groundedFactCount: number
  activeProvenance: SharedMemoryProvenanceFilter
  onQueryChange: (next: string) => void
  onSourceChange: (next: string) => void
  onProvenanceChange: (next: SharedMemoryProvenanceFilter) => void
}): React.JSX.Element {
  const t = useTranslate()
  const searchInputRef = useRef<HTMLInputElement>(null)

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative flex h-7 min-w-44 flex-1 items-center rounded-md border border-border bg-card px-2.5 focus-within:ring-2 focus-within:ring-ring sm:max-w-xs">
        <Search
          className="pointer-events-none mr-1.5 size-3.5 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <input
          ref={searchInputRef}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && query.length > 0) {
              event.stopPropagation()
              onQueryChange('')
            }
          }}
          placeholder={t('pelago.shared.memory.searchPlaceholder', 'Search memory…')}
          aria-label={t('pelago.shared.memory.searchAria', 'Search shared memory')}
          className="min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
        />
        {query.length > 0 ? (
          <button
            type="button"
            aria-label={t('pelago.briefing.filterClearSearch', 'Clear search')}
            onClick={() => {
              onQueryChange('')
              searchInputRef.current?.focus()
            }}
            className="ml-1 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <X className="size-3" aria-hidden />
          </button>
        ) : null}
      </div>

      {sources.length > 0 ? (
        <div
          role="group"
          aria-label={t('pelago.shared.memory.sourceFilterAria', 'Filter by source')}
          className="flex flex-wrap items-center gap-1"
        >
          <button
            type="button"
            aria-pressed={activeSource === 'all'}
            onClick={() => onSourceChange('all')}
            className={cn(
              'rounded-full border px-2.5 py-1 text-3xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              activeSource === 'all'
                ? 'border-primary/60 bg-accent text-accent-foreground'
                : 'border-border bg-card text-muted-foreground hover:text-foreground'
            )}
          >
            {t('ztc.commandCenter.filterAll', 'All')} ({totalCount})
          </button>
          {sources.map((src) => (
            <button
              key={src}
              type="button"
              title={src}
              aria-pressed={activeSource === src}
              onClick={() => onSourceChange(src)}
              className={cn(
                'max-w-36 truncate rounded-full border px-2.5 py-1 text-3xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                activeSource === src
                  ? 'border-primary/60 bg-accent text-accent-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
              )}
            >
              {src}
            </button>
          ))}
        </div>
      ) : null}

      {groundedFactCount > 0 ? (
        <div
          role="group"
          aria-label={t('pelago.evidence.memoryFilterAria', 'Filter by provenance')}
          className="flex flex-wrap items-center gap-1"
        >
          {(
            [
              ['all', t('ztc.commandCenter.filterAll', 'All')],
              ['grounded', t('pelago.evidence.memoryGrounded', 'Source verified')],
              ['manual', t('pelago.evidence.memoryUnverified', 'Manual')]
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={activeProvenance === id}
              onClick={() => onProvenanceChange(id)}
              className={cn(
                'rounded-full border px-2.5 py-1 text-3xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                activeProvenance === id
                  ? 'border-primary/60 bg-accent text-accent-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
              )}
            >
              {id === 'grounded' ? `${label} (${groundedFactCount})` : label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

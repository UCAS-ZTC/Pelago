// Search, source, and provenance filter toolbar for Shared Brain memory entries.
import { useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { memorySourceWords } from '@/lib/pelago-memory-source'
import { ImeInput } from '@/lib/text-input/ime/ime-text-field'

const MAX_INLINE_SOURCES = 8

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
  const [moreOpen, setMoreOpen] = useState(false)
  const [sourceQuery, setSourceQuery] = useState('')

  const { inlineSources, overflowSources } = useMemo(() => {
    if (sources.length <= MAX_INLINE_SOURCES) {
      return { inlineSources: sources, overflowSources: [] as readonly string[] }
    }
    const base = sources.slice(0, MAX_INLINE_SOURCES)
    const inline =
      activeSource !== 'all' && sources.includes(activeSource) && !base.includes(activeSource)
        ? [...sources.slice(0, MAX_INLINE_SOURCES - 1), activeSource]
        : base
    const inlineSet = new Set(inline)
    return {
      inlineSources: inline,
      overflowSources: sources.filter((src) => !inlineSet.has(src))
    }
  }, [activeSource, sources])

  const filteredPopoverSources = useMemo(() => {
    const normalized = sourceQuery.trim().toLowerCase()
    const pool = normalized ? sources : overflowSources
    return normalized
      ? pool.filter((src) =>
          `${src}\n${memorySourceWords(src, t)}`.toLowerCase().includes(normalized)
        )
      : pool
  }, [overflowSources, sourceQuery, sources, t])

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative flex h-7 min-w-44 flex-1 items-center rounded-md border border-border bg-card px-2.5 focus-within:ring-2 focus-within:ring-ring sm:max-w-md">
        <Search
          className="pointer-events-none mr-1.5 size-3.5 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <ImeInput
          ref={searchInputRef}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !isImeOwnedKeyboardEvent(event) && query.length > 0) {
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
          {inlineSources.map((src) => (
            <button
              key={src}
              type="button"
              title={memorySourceWords(src, t)}
              aria-pressed={activeSource === src}
              onClick={() => onSourceChange(src)}
              className={cn(
                'max-w-48 truncate rounded-full border px-2.5 py-1 text-3xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                activeSource === src
                  ? 'border-primary/60 bg-accent text-accent-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
              )}
            >
              {memorySourceWords(src, t)}
            </button>
          ))}
          {overflowSources.length > 0 ? (
            <Popover
              open={moreOpen}
              onOpenChange={(open) => {
                setMoreOpen(open)
                if (!open) {
                  setSourceQuery('')
                }
              }}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-expanded={moreOpen}
                  className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-3xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span>
                    {t('pelago.shared.memory.moreSources', 'More (+{{count}})', {
                      count: overflowSources.length
                    })}
                  </span>
                  <ChevronDown className="size-3 shrink-0" aria-hidden />
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" wheelScroll tone="panel" className="w-60">
                <div className="p-2">
                  <div className="mb-1.5 flex h-7 items-center rounded-md border border-border bg-background px-2 focus-within:ring-2 focus-within:ring-ring">
                    <Search
                      className="pointer-events-none mr-1.5 size-3 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <ImeInput
                      value={sourceQuery}
                      onChange={(event) => setSourceQuery(event.target.value)}
                      onKeyDown={(event) => {
                        if (
                          event.key === 'Escape' &&
                          !isImeOwnedKeyboardEvent(event) &&
                          sourceQuery.length > 0
                        ) {
                          event.preventDefault()
                          event.stopPropagation()
                          setSourceQuery('')
                        }
                      }}
                      placeholder={t('pelago.shared.memory.filterSourcesPlaceholder', 'Filter sources…')}
                      aria-label={t('pelago.shared.memory.filterSourcesAria', 'Filter sources')}
                      className="min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
                    />
                  </div>
                  <div className="scrollbar-sleek max-h-56 overflow-y-auto">
                    {filteredPopoverSources.length === 0 ? (
                      <p className="px-2 py-2 text-center text-2xs text-muted-foreground">
                        {t('pelago.shared.memory.noMatchingSources', 'No matching sources')}
                      </p>
                    ) : (
                      filteredPopoverSources.map((src) => (
                        <button
                          key={src}
                          type="button"
                          title={memorySourceWords(src, t)}
                          onClick={() => {
                            onSourceChange(src)
                            setMoreOpen(false)
                            setSourceQuery('')
                          }}
                          className={cn(
                            'flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                            activeSource === src
                              ? 'bg-accent/70 font-medium text-accent-foreground'
                              : 'text-foreground'
                          )}
                        >
                          <span className="truncate">{memorySourceWords(src, t)}</span>
                          {activeSource === src ? (
                            <Check className="size-3.5 shrink-0" aria-hidden />
                          ) : null}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          ) : null}
        </div>
      ) : null}

      {groundedFactCount > 0 ? (
        <div
          role="group"
          aria-label={t('pelago.evidence.memoryFilterAria', 'Filter by source')}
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

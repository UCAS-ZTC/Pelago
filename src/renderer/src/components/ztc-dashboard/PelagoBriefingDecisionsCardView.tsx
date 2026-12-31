// Presentational view for Briefing Home Card 1 ("Needs your decision"): 4 tabs, max 4 rows, and 3 explicit states.
import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  CirclePause,
  Inbox,
  Loader2,
  MessageCircleQuestion,
  RefreshCw,
  ShieldCheck
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { PelagoNeedsYouQuietFold } from './PelagoNeedsYouQuietFold'
import {
  filterBriefingDecisionEntries,
  type BriefingDecisionCategory,
  type BriefingDecisionCounts,
  type BriefingDecisionEntry,
  type BriefingDecisionFilter
} from './pelago-briefing-decisions-model'
import type { PelagoNeedsYouItem } from './pelago-needs-you-inbox-items'

const HOME_DECISIONS_MAX_VISIBLE = 4
const EMPTY_QUIET_ITEMS: readonly PelagoNeedsYouItem[] = []

function CategoryIcon({ category }: { category: BriefingDecisionCategory }): React.JSX.Element {
  if (category === 'stuck') {
    return <CirclePause className="size-4.5 shrink-0 text-destructive" aria-hidden />
  }
  if (category === 'reply') {
    return <MessageCircleQuestion className="size-4.5 shrink-0 text-primary" aria-hidden />
  }
  return <ShieldCheck className="size-4.5 shrink-0 text-muted-foreground" aria-hidden />
}

export function PelagoBriefingDecisionsCardView({
  entries,
  counts,
  quietItems = EMPTY_QUIET_ITEMS,
  filter,
  loading,
  error,
  partialError,
  onSelectFilter,
  onOpenAll,
  onOpenItem,
  onRetry,
  onActivateQuietItem
}: {
  entries: readonly BriefingDecisionEntry[]
  counts: BriefingDecisionCounts
  quietItems?: readonly PelagoNeedsYouItem[]
  filter: BriefingDecisionFilter
  loading: boolean
  error: string | null
  partialError?: string | null
  onSelectFilter: (next: BriefingDecisionFilter) => void
  onOpenAll: () => void
  onOpenItem: (item: PelagoNeedsYouItem) => void
  onRetry: () => void
  onActivateQuietItem?: (item: PelagoNeedsYouItem) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [quietExpanded, setQuietExpanded] = useState(false)
  const filtered = useMemo(
    () => filterBriefingDecisionEntries(entries, filter),
    [entries, filter]
  )
  const visible = filtered.slice(0, HOME_DECISIONS_MAX_VISIBLE)
  const title = t('pelago.briefing.decisions.title', 'Needs your decision')

  const tabs: { id: BriefingDecisionFilter; label: string; count?: number }[] = [
    { id: 'all', label: t('pelago.briefing.decisions.tab.all', 'All') },
    { id: 'stuck', label: t('pelago.briefing.decisions.category.stuck', 'Stuck'), count: counts.stuck },
    { id: 'reply', label: t('pelago.briefing.decisions.category.reply', 'Waiting for reply'), count: counts.reply },
    { id: 'approve', label: t('pelago.briefing.decisions.category.approve', 'Needs approval'), count: counts.approve }
  ]

  return (
    <section
      aria-label={title}
      data-pelago-briefing-card="decisions"
      className="pelago-surface-card @container flex min-w-0 flex-col rounded-xl border border-border bg-card px-5 shadow-xs"
    >
      <div className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5">
        <div className="flex items-center gap-2">
          <Inbox className="size-4.5 shrink-0 text-primary" aria-hidden />
          <h3 className="text-base font-semibold tracking-tight text-foreground">{title}</h3>
          {counts.all > 0 ? (
            <Badge variant="default" data-pelago-briefing-decisions-total={counts.all}>
              {counts.all}
            </Badge>
          ) : null}
        </div>

        {counts.all > 0 ? (
          <div className="flex w-full items-center justify-between gap-2 @[38rem]:w-auto @[38rem]:justify-end">
            <div
              role="group"
              aria-label={t('pelago.briefing.decisions.filterAria', 'Filter by category')}
              className="flex flex-wrap items-center gap-1"
            >
              {tabs.map((tab) => {
                const active = filter === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    data-pelago-decisions-tab={tab.id}
                    onClick={() => onSelectFilter(tab.id)}
                    className={cn(
                      'inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-ring',
                      active
                        ? 'bg-secondary font-semibold text-secondary-foreground'
                        : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground'
                    )}
                  >
                    <span>{tab.label}</span>
                    {tab.count !== undefined ? (
                      <span className="text-2xs tabular-nums">{tab.count}</span>
                    ) : null}
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              data-pelago-decisions-view-all=""
              onClick={onOpenAll}
              className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span>{t('pelago.briefing.decisions.viewAll', 'View all')}</span>
              <ChevronRight className="size-3.5" aria-hidden />
            </button>
          </div>
        ) : null}
      </div>

      {partialError && counts.all > 0 ? (
        <div
          role="status"
          data-pelago-briefing-decisions-partial-error=""
          className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/[0.06] px-3 py-1.5 text-xs text-destructive"
        >
          <span className="min-w-0 truncate">
            {t('pelago.briefing.decisions.partialLoadFailed', 'Some pending items could not be loaded.')}
          </span>
          <Button type="button" size="xs" variant="outline" onClick={onRetry}>
            {t('ztc.commandCenter.retry', 'Retry')}
          </Button>
        </div>
      ) : null}

      {loading && counts.all === 0 && !error ? (
        <div
          data-pelago-briefing-card-state="loading"
          aria-busy="true"
          className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center text-muted-foreground"
        >
          <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
          <p className="text-xs">
            {t('pelago.briefing.decisions.loading', 'Loading pending decisions…')}
          </p>
        </div>
      ) : error && counts.all === 0 ? (
        <div
          role="alert"
          data-pelago-briefing-card-state="error"
          className="flex flex-1 flex-col items-center justify-center gap-2.5 py-10 text-center text-muted-foreground"
        >
          <AlertTriangle className="size-6 text-destructive" aria-hidden />
          <p className="text-sm font-semibold text-foreground">
            {t('pelago.briefing.decisions.loadFailed', 'Could not load pending decisions')}
          </p>
          <Button type="button" size="xs" variant="outline" onClick={onRetry}>
            <RefreshCw className="size-3.5" aria-hidden />
            <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
          </Button>
        </div>
      ) : counts.all === 0 ? (
        <div
          data-pelago-briefing-card-state="empty"
          className="flex flex-1 flex-col justify-between pb-3"
        >
          <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center text-muted-foreground">
            <CheckCircle2 className="size-6 text-status-success" aria-hidden />
            <p className="text-sm font-semibold text-foreground">
              {t('pelago.briefing.decisions.empty', 'Nothing waiting on your decision')}
            </p>
          </div>
          {quietItems.length > 0 && onActivateQuietItem ? (
            <PelagoNeedsYouQuietFold
              quietItems={quietItems}
              expanded={quietExpanded}
              onToggle={() => setQuietExpanded((prev) => !prev)}
              onActivateItem={onActivateQuietItem}
            />
          ) : null}
        </div>
      ) : visible.length === 0 ? (
        <div
          data-pelago-briefing-card-state="filter-empty"
          className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center text-muted-foreground"
        >
          <Inbox className="size-6" aria-hidden />
          <p className="text-sm font-semibold text-foreground">
            {t('pelago.briefing.decisions.categoryEmpty', 'All caught up in this category')}
          </p>
        </div>
      ) : (
        <div data-pelago-briefing-card-state="ready" className="flex flex-1 flex-col justify-between pb-2">
          <ul className="flex flex-1 flex-col divide-y divide-border">
            {visible.map((entry) => {
              const toneClass =
                entry.category === 'stuck'
                  ? 'text-destructive font-medium'
                  : entry.category === 'reply'
                    ? 'text-primary font-medium'
                    : 'text-muted-foreground font-medium'
              return (
                <li
                  key={entry.item.id}
                  data-pelago-briefing-decision-row={entry.item.id}
                  data-pelago-decision-category={entry.category}
                  className="flex min-w-0 flex-1 items-center gap-3 py-2.5"
                >
                  <CategoryIcon category={entry.category} />
                  <button
                    type="button"
                    onClick={() => onOpenItem(entry.item)}
                    className="min-w-0 flex-1 cursor-pointer rounded-sm text-left focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <div
                      className="truncate text-sm font-semibold text-foreground"
                      title={entry.item.title}
                    >
                      {entry.item.title}
                    </div>
                    <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <span className={cn('shrink-0', toneClass)}>{entry.categoryLabel}</span>
                      <span aria-hidden>·</span>
                      <span className="truncate">{entry.who}</span>
                      <span aria-hidden>·</span>
                      <span className="shrink-0 tabular-nums">{entry.ago}</span>
                    </div>
                  </button>
                  <Button
                    type="button"
                    size="xs"
                    variant={entry.category === 'stuck' ? 'secondary' : 'outline'}
                    className="shrink-0"
                    aria-label={`${entry.primaryActionLabel}, ${entry.item.title}`}
                    onClick={() => onOpenItem(entry.item)}
                  >
                    {entry.primaryActionLabel}
                  </Button>
                </li>
              )
            })}
          </ul>
          {quietItems.length > 0 && onActivateQuietItem ? (
            <div className="pt-1">
              <PelagoNeedsYouQuietFold
                quietItems={quietItems}
                expanded={quietExpanded}
                onToggle={() => setQuietExpanded((prev) => !prev)}
                onActivateItem={onActivateQuietItem}
              />
            </div>
          ) : null}
        </div>
      )}
    </section>
  )
}

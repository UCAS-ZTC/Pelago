// Presentational view for Briefing Home Card 1 ("Needs your decision"): 4 tabs, max 4 rows, offline/loading/error/empty states, and design4 visual parity.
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
  ShieldCheck,
  WifiOff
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
  type BriefingDecisionFilter,
  type BriefingDecisionsLeft
} from './pelago-briefing-decisions-model'
import type { PelagoNeedsYouItem } from './pelago-needs-you-inbox-items'

const HOME_DECISIONS_MAX_VISIBLE = 4
const EMPTY_QUIET_ITEMS: readonly PelagoNeedsYouItem[] = []

function CategoryIcon({ category }: { category: BriefingDecisionCategory }): React.JSX.Element {
  if (category === 'stuck') {
    return <CirclePause className="size-5 shrink-0 text-destructive" aria-hidden />
  }
  if (category === 'reply') {
    return <MessageCircleQuestion className="size-5 shrink-0 text-primary" aria-hidden />
  }
  return <ShieldCheck className="size-5 shrink-0 text-muted-foreground" aria-hidden />
}

export function PelagoBriefingDecisionsCardView({
  entries,
  counts,
  quietItems = EMPTY_QUIET_ITEMS,
  filter,
  left,
  offline = false,
  hasLoaded = true,
  loading,
  error,
  partialError,
  onSelectFilter,
  onOpenAll,
  onOpenItem,
  onOpenMatter = onOpenItem,
  onRetry,
  onActivateQuietItem
}: {
  entries: readonly BriefingDecisionEntry[]
  counts: BriefingDecisionCounts
  quietItems?: readonly PelagoNeedsYouItem[]
  filter: BriefingDecisionFilter
  left?: BriefingDecisionsLeft
  offline?: boolean
  hasLoaded?: boolean
  loading: boolean
  error: string | null
  partialError?: string | null
  onSelectFilter: (next: BriefingDecisionFilter) => void
  onOpenAll: () => void
  onOpenItem: (item: PelagoNeedsYouItem) => void
  /** The name of a row opens the whole matter; its button, what it asks for. */
  onOpenMatter?: (item: PelagoNeedsYouItem) => void
  onRetry: () => void
  onActivateQuietItem?: (item: PelagoNeedsYouItem) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [quietExpanded, setQuietExpanded] = useState(false)
  const filtered = useMemo(
    () => filterBriefingDecisionEntries(entries, filter, left),
    [entries, filter, left]
  )
  const visible = filtered.slice(0, HOME_DECISIONS_MAX_VISIBLE)
  const title = t('pelago.briefing.decisions.title', 'Needs your action')
  const showOfflineEmpty = offline && !hasLoaded && counts.all === 0
  const showOfflineCached = offline && (hasLoaded || counts.all > 0)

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
      className="pelago-surface-card @container flex min-w-0 flex-col rounded-[14px] border border-border bg-card px-3.5 shadow-xs @[64rem]/briefing-board:px-4 @[80rem]/briefing-board:px-[21px]"
    >
      <div className="flex min-h-[50px] shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5 @[64rem]/briefing-board:min-h-[62px]">
        <div className="flex items-center gap-2.5">
          <Inbox className="size-5 shrink-0 text-primary" aria-hidden />
          <h3 className="text-base font-semibold tracking-tight text-foreground @[64rem]/briefing-board:text-[17px] @[80rem]/briefing-board:text-[18px]">
            {title}
          </h3>
          {counts.all > 0 ? (
            <Badge variant="default" data-pelago-briefing-decisions-total={counts.all}>
              {counts.all}
            </Badge>
          ) : null}
        </div>

        {counts.all > 0 ? (
          <div className="flex w-full items-center justify-between gap-2 @[40rem]:w-auto @[40rem]:justify-end">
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
                      'inline-flex min-h-[30px] cursor-pointer items-center gap-1.5 rounded-[7px] px-2 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-ring @[40rem]:px-2.5 @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm',
                      active
                        ? 'bg-secondary font-semibold text-secondary-foreground'
                        : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground'
                    )}
                  >
                    <span>{tab.label}</span>
                    {tab.count !== undefined ? (
                      <span className="text-xs font-medium tabular-nums">{tab.count}</span>
                    ) : null}
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              data-pelago-decisions-view-all=""
              onClick={onOpenAll}
              className="inline-flex min-h-[30px] shrink-0 cursor-pointer items-center gap-0.5 rounded-[7px] px-1.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm"
            >
              <span>{t('pelago.briefing.decisions.viewAll', 'View all')}</span>
              <ChevronRight className="size-3.5" aria-hidden />
            </button>
          </div>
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
      ) : loading && counts.all === 0 && !error ? (
        <div
          data-pelago-briefing-card-state="loading"
          aria-busy="true"
          className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center text-muted-foreground"
        >
          <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
          <p className="text-xs">
            {t('pelago.briefing.decisions.loading', 'Loading what needs your action…')}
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
              {t('pelago.briefing.decisions.empty', 'Nothing needs your action')}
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
        <div data-pelago-briefing-card-state="ready" className="flex flex-1 flex-col justify-between pb-1.5">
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
                  className="flex min-h-[64px] min-w-0 flex-1 items-center gap-2.5 py-2.5 @[64rem]/briefing-board:gap-3.5"
                >
                  <CategoryIcon category={entry.category} />
                  <button
                    type="button"
                    onClick={() => onOpenMatter(entry.item)}
                    className="min-w-0 flex-1 cursor-pointer rounded-sm text-left focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <div
                      className="truncate text-sm leading-snug font-semibold text-foreground @[64rem]/briefing-board:text-[15px] @[80rem]/briefing-board:text-base"
                      title={entry.item.title}
                    >
                      {entry.item.title}
                    </div>
                    <div className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm">
                      <span className={cn('shrink-0', toneClass)}>{entry.categoryLabel}</span>
                      {entry.who ? (
                        <>
                          <span aria-hidden>·</span>
                          <span className="truncate">{entry.who}</span>
                        </>
                      ) : null}
                      <span aria-hidden>·</span>
                      <span className="shrink-0 tabular-nums">{entry.ago}</span>
                    </div>
                  </button>
                  <Button
                    type="button"
                    size="sm"
                    variant={entry.category === 'stuck' ? 'accent' : 'outline'}
                    className="min-h-[34px] shrink-0 @[40rem]:min-w-[80px]"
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

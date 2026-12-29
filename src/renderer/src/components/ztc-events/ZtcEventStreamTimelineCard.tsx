// Sticky vertical timeline card showing the Live Event Stream with 60s relative-time refresh & search/status filters.
import { useEffect, useMemo, useState } from 'react'
import { Play, Radio, RefreshCw, Search, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ZtcEventEnvelope } from '../../../../shared/ztc-events/ztc-event-types'
import { formatRelativeCardTime } from '../ztc-dashboard/ztc-cards-client'
import {
  eventResultPreview,
  eventSourceName,
  eventTaskTitles,
  readableEventSubject,
  type EventEmployeeNames
} from './ztc-event-row-text'
import { translateEventTriggerLabel } from './ZtcEventRulePresets'

const RELATIVE_TIME_TICK_MS = 60_000

type StreamStatusFilter = 'all' | 'errors' | 'normal'

function isAlertEventType(type: string): boolean {
  return (
    type.endsWith('.failed') ||
    type.endsWith('.escalated') ||
    type.endsWith('.stalled') ||
    type.endsWith('.rejected')
  )
}

function eventDotClass(type: string, isLatest: boolean): string {
  if (type.endsWith('.failed') || type.endsWith('.escalated')) {
    return 'bg-destructive'
  }
  if (type.endsWith('.stalled') || type.endsWith('.rejected')) {
    return 'bg-[var(--status-warning-text)]'
  }
  return isLatest ? 'bg-primary' : 'bg-muted-foreground/75'
}

export function ZtcEventStreamTimelineCard({
  events,
  employees,
  totalEvents,
  loading,
  offline = false,
  isCompanyDesk,
  inShell,
  fillHeight = false,
  ruleCount,
  webhookEnabled,
  emitDisabled = false,
  onEmitTest,
  onRefresh,
  onSelectEvent
}: {
  events: readonly ZtcEventEnvelope[]
  employees: EventEmployeeNames
  totalEvents?: number
  loading: boolean
  offline?: boolean
  isCompanyDesk: boolean
  inShell: boolean
  fillHeight?: boolean
  ruleCount?: number
  webhookEnabled?: boolean
  emitDisabled?: boolean
  onEmitTest?: () => void
  onRefresh: () => void
  onSelectEvent: (correlationId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<StreamStatusFilter>('all')
  const [relativeTick, setRelativeTick] = useState(0)

  useEffect(() => {
    if (events.length === 0) {
      return
    }
    const id = window.setInterval(() => setRelativeTick((n) => n + 1), RELATIVE_TIME_TICK_MS)
    return () => window.clearInterval(id)
  }, [events.length])

  const previews = useMemo(
    () => new Map(events.map((ev) => [ev.eventId, eventResultPreview(ev, t)])),
    [events, t]
  )
  const taskTitles = useMemo(() => eventTaskTitles(events), [events])

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase()
    return events.filter((ev) => {
      const alert = isAlertEventType(ev.type)
      if (statusFilter === 'errors' && !alert) {
        return false
      }
      if (statusFilter === 'normal' && alert) {
        return false
      }
      if (!q) {
        return true
      }
      const triggerLabel = translateEventTriggerLabel(t, ev.type).toLowerCase()
      const preview = (previews.get(ev.eventId) ?? '').toLowerCase()
      return (
        ev.type.toLowerCase().includes(q) ||
        triggerLabel.includes(q) ||
        ev.source.toLowerCase().includes(q) ||
        eventSourceName(ev, employees, t).toLowerCase().includes(q) ||
        (readableEventSubject(ev, taskTitles)?.toLowerCase().includes(q) ?? false) ||
        (ev.subject?.toLowerCase().includes(q) ?? false) ||
        ev.correlationId.toLowerCase().includes(q) ||
        preview.includes(q)
      )
    })
  }, [employees, events, previews, search, statusFilter, t, taskTitles])

  const isFiltered = search.trim().length > 0 || statusFilter !== 'all'
  const heightClass = isCompanyDesk
    ? '@[56rem]:max-h-[calc(100dvh-5.75rem-var(--pelago-status-bar-height,0px)-var(--pelago-floating-bar-reserve,0px))]'
    : inShell
      ? '@[56rem]:max-h-[calc(100dvh-2.5rem-var(--pelago-status-bar-height,0px)-var(--pelago-floating-bar-reserve,0px))]'
      : '@[56rem]:max-h-[calc(100dvh-11.5rem-var(--pelago-status-bar-height,0px)-var(--pelago-floating-bar-reserve,0px))]'

  return (
    <aside
      data-pelago-event-stream-timeline=""
      data-relative-tick={relativeTick}
      aria-label={t('ztc.events.streamTitle', 'Event history')}
      className={cn(
        'flex min-h-0 flex-col',
        !fillHeight && 'pelago-surface-card overflow-hidden rounded-xl border border-border bg-card shadow-xs @[56rem]:sticky @[56rem]:top-0',
        !fillHeight && heightClass
      )}
    >
      <div
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-hidden',
          fillHeight &&
            'pelago-surface-card rounded-xl border border-border bg-card shadow-xs @[56rem]:sticky @[56rem]:top-0',
          fillHeight && heightClass
        )}
      >
      <div className="flex items-center justify-between gap-2 border-b border-border/80 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 className="truncate text-xs font-semibold text-foreground">
            {t('ztc.events.streamTitle', 'Event history')}
          </h2>
          {events.length > 0 ? (
            <Badge variant="secondary">
              <span className="tabular-nums">
                {isFiltered ? `${filteredEvents.length} / ${events.length}` : events.length}
              </span>
            </Badge>
          ) : null}
        </div>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={loading || offline}
          onClick={onRefresh}
          title={t('ztc.events.refreshStreamAria', 'Refresh event history')}
          aria-label={t('ztc.events.refreshStreamAria', 'Refresh event history')}
        >
          <RefreshCw
            className={cn('size-3.5', loading && 'animate-spin motion-reduce:animate-none')}
            aria-hidden
          />
        </Button>
      </div>

      {ruleCount !== undefined ? (
        <div className="grid grid-cols-3 gap-2 border-b border-border/60 px-3 py-2.5">
          <div className="pelago-inset-well rounded-lg px-2 py-1.5 text-center">
            <div className="font-mono text-xs font-semibold text-foreground tabular-nums">
              {ruleCount}
            </div>
            <div className="truncate text-3xs text-muted-foreground">
              {t('ztc.events.summaryRules', 'Rules')}
            </div>
          </div>
          <div className="pelago-inset-well rounded-lg px-2 py-1.5 text-center">
            <div className="font-mono text-xs font-semibold text-foreground">
              {webhookEnabled
                ? t('ztc.events.webhookOn', 'ON')
                : t('ztc.events.webhookOff', 'OFF')}
            </div>
            <div className="truncate text-3xs text-muted-foreground">
              {t('ztc.events.summaryWebhook', 'Incoming')}
            </div>
          </div>
          <div className="pelago-inset-well rounded-lg px-2 py-1.5 text-center">
            <div className="font-mono text-xs font-semibold text-foreground tabular-nums">
              {totalEvents ?? events.length}
            </div>
            <div className="truncate text-3xs text-muted-foreground">
              {totalEvents === undefined
                ? t('ztc.events.recentEvents', 'Recent events')
                : t('ztc.events.summaryEvents', 'Events on record')}
            </div>
          </div>
        </div>
      ) : null}

      {events.length > 0 ? (
        <div className="flex flex-col gap-1.5 border-b border-border/60 bg-muted/15 px-3 py-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              density="compact"
              inset="leadingIcon"
              adornment="trailing"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('ztc.events.searchStreamPlaceholder', 'Filter recent events…')}
              aria-label={t('ztc.events.searchStreamPlaceholder', 'Filter recent events…')}
            />
            {search ? (
              <button
                type="button"
                aria-label={t('pelago.briefing.filterClearSearch', 'Clear search')}
                onClick={() => setSearch('')}
                className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" aria-hidden />
              </button>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ['all', t('ztc.commandCenter.filterAll', 'All')],
                ['errors', t('ztc.events.filterAlerts', 'Alerts & Failures')],
                ['normal', t('ztc.events.filterNormal', 'Normal')]
              ] as const
            ).map(([id, label]) => (
              <Button
                key={id}
                type="button"
                size="xs"
                variant={statusFilter === id ? 'secondary' : 'ghost'}
                onClick={() => setStatusFilter(id)}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
        {events.length === 0 ? (
          loading ? (
            <div className="pelago-empty-stage flex flex-1 flex-col items-center justify-center gap-2 rounded-lg px-4 py-10 text-center text-xs text-muted-foreground">
              {t('ztc.events.loadingEvents', 'Loading events…')}
            </div>
          ) : (
          <div className="pelago-empty-stage flex flex-1 flex-col items-center justify-center gap-3 rounded-lg px-4 py-10 text-center">
            <div className="flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/15">
              <Radio className="size-4.5" aria-hidden />
            </div>
            <div className="space-y-1">
              <div className="text-xs font-semibold text-foreground">
                {t('ztc.events.noEventsTitle', 'No events yet')}
              </div>
              <p className="mx-auto max-w-[34ch] text-2xs leading-relaxed text-muted-foreground">
                {t(
                  'ztc.events.noEvents',
                  'Run a scheduled task, click a button on a card or click Send test event. The record appears here.'
                )}
              </p>
            </div>
            {onEmitTest ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={emitDisabled}
                onClick={onEmitTest}
              >
                <Play className="size-3" aria-hidden />
                <span>{t('ztc.events.emitTest', 'Send test event')}</span>
              </Button>
            ) : null}
          </div>
          )
        ) : filteredEvents.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center text-xs text-muted-foreground">
            <p>{t('ztc.events.noEventsForFilter', 'No matching events among the latest {{count}}.', { count: events.length })}</p>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                setSearch('')
                setStatusFilter('all')
              }}
            >
              {t('pelago.briefing.filterReset', 'Reset')}
            </Button>
          </div>
        ) : (
          <ol className="flex flex-col gap-0.5">
            {filteredEvents.map((ev, index) => {
              const triggerLabel = translateEventTriggerLabel(t, ev.type)
              const preview = previews.get(ev.eventId) ?? ''
              const subject = readableEventSubject(ev, taskTitles)
              const hasNext = index < filteredEvents.length - 1
              return (
                <li key={ev.eventId} className="relative">
                  {hasNext ? (
                    <span
                      aria-hidden
                      className="pointer-events-none absolute top-[21px] bottom-[-14px] left-[8.5px] w-px bg-border"
                    />
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onSelectEvent(ev.correlationId)}
                    className="group flex w-full items-start gap-2.5 rounded-lg px-1 py-2 text-left transition-colors hover:bg-accent/55 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        'relative z-10 mt-1 size-2.5 shrink-0 rounded-full ring-2 ring-card group-hover:ring-accent/55',
                        eventDotClass(ev.type, index === 0)
                      )}
                    />
                    <span className="min-w-0 flex-1 space-y-0.5">
                      <span className="flex items-center justify-between gap-2">
                        <span
                          className="truncate text-2xs font-semibold text-foreground"
                        >
                          {triggerLabel}
                        </span>
                        <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">
                          {formatRelativeCardTime(ev.occurredAt, t)}
                        </span>
                      </span>
                      <span className="flex min-w-0 flex-wrap items-center gap-1 text-3xs text-muted-foreground">
                        <span className="max-w-full truncate">
                          {eventSourceName(ev, employees, t)}
                        </span>
                        {subject ? (
                          <span
                            title={subject}
                            className="max-w-[min(18rem,100%)] truncate rounded bg-muted px-1 py-0.5 text-3xs"
                          >
                            {subject}
                          </span>
                        ) : null}
                        {ev.depth > 0 ? (
                          <span className="rounded bg-muted px-1 py-0.5 tabular-nums">
                            {t('ztc.events.depthBadge', 'chain level {{depth}}', { depth: ev.depth })}
                          </span>
                        ) : null}
                      </span>
                      {preview ? (
                        <span
                          title={preview}
                          className="block truncate text-3xs text-muted-foreground"
                        >
                          {preview}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
        )}
      </div>

      {events.length > 0 ? (
        <div className="border-t border-border/70 bg-muted/20 px-3.5 py-2 text-3xs text-muted-foreground">
          {t(
            'pelago.events.timelineHint',
            'Click an event to see its details or run it again.'
          )}
        </div>
      ) : null}
      </div>
    </aside>
  )
}

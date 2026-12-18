// Sticky vertical timeline card showing the Live Event Stream beside visual event rule flow cards.
import { useMemo } from 'react'
import { RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { ellipsizeCodeUnits } from '../../../../shared/text/surrogate-safe-text-slice'
import type { ZtcEventEnvelope } from '../../../../shared/ztc-events/ztc-event-types'
import { formatRelativeCardTime } from '../ztc-dashboard/ztc-cards-client'
import { translateEventTriggerLabel } from './ZtcEventRulePresets'

const PREVIEW_MAX_CHARS = 200

function safePreviewJson(value: unknown): string {
  if (value === undefined || value === null) {
    return ''
  }
  try {
    const raw = JSON.stringify(value)
    if (!raw || raw === '{}') {
      return ''
    }
    return ellipsizeCodeUnits(raw, PREVIEW_MAX_CHARS)
  } catch {
    return ''
  }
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
  loading,
  offline = false,
  isCompanyDesk,
  inShell,
  onRefresh,
  onSelectEvent
}: {
  events: readonly ZtcEventEnvelope[]
  loading: boolean
  offline?: boolean
  isCompanyDesk: boolean
  inShell: boolean
  onRefresh: () => void
  onSelectEvent: (correlationId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const previews = useMemo(
    () => new Map(events.map((ev) => [ev.eventId, safePreviewJson(ev.result)])),
    [events]
  )
  const heightClass = isCompanyDesk
    ? '@[56rem]:max-h-[calc(100vh-8.5rem)]'
    : inShell
      ? '@[56rem]:max-h-[calc(100vh-2.5rem)]'
      : '@[56rem]:max-h-[calc(100vh-11.5rem)]'

  return (
    <aside
      data-pelago-event-stream-timeline=""
      aria-label={t('ztc.events.streamTitle', 'Live Event Stream')}
      className={cn(
        'flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs @[56rem]:sticky @[56rem]:top-0',
        heightClass
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border/80 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 className="truncate text-xs font-semibold text-foreground">
            {t('ztc.events.streamTitle', 'Live Event Stream')}
          </h2>
          {events.length > 0 ? (
            <Badge variant="secondary">
              <span className="tabular-nums">{events.length}</span>
            </Badge>
          ) : null}
        </div>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={loading || offline}
          onClick={onRefresh}
          title={t('ztc.events.refreshStreamAria', 'Refresh event stream')}
          aria-label={t('ztc.events.refreshStreamAria', 'Refresh event stream')}
        >
          <RefreshCw
            className={cn('size-3.5', loading && 'animate-spin motion-reduce:animate-none')}
            aria-hidden
          />
        </Button>
      </div>

      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-3">
        {events.length === 0 ? (
          <div className="py-8 text-center text-xs text-muted-foreground">
            {t(
              'ztc.events.noEvents',
              'No events recorded yet. Run an automation, click a card action, or click “Emit Test Event” above.'
            )}
          </div>
        ) : (
          <ol className="flex flex-col gap-0.5">
            {events.map((ev, index) => {
              const triggerLabel = translateEventTriggerLabel(t, ev.type)
              const preview = previews.get(ev.eventId) ?? ''
              const hasNext = index < events.length - 1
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
                          title={ev.type}
                        >
                          {triggerLabel}
                        </span>
                        <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">
                          {formatRelativeCardTime(ev.occurredAt, t)}
                        </span>
                      </span>
                      <span className="flex min-w-0 flex-wrap items-center gap-1 text-3xs text-muted-foreground">
                        <span className="max-w-full truncate" title={ev.source}>
                          {ev.source}
                        </span>
                        {ev.subject ? (
                          <span
                            title={ev.subject}
                            className="max-w-[9rem] truncate rounded bg-muted px-1 py-0.5 font-mono text-3xs"
                          >
                            {ev.subject}
                          </span>
                        ) : null}
                        {ev.depth > 0 ? (
                          <span className="rounded bg-muted px-1 py-0.5 tabular-nums">
                            {t('ztc.events.depthBadge', 'depth {{depth}}', { depth: ev.depth })}
                          </span>
                        ) : null}
                      </span>
                      {preview ? (
                        <span
                          title={preview}
                          className="block truncate font-mono text-3xs text-muted-foreground"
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

      <div className="border-t border-border/70 bg-muted/20 px-3.5 py-2 text-3xs text-muted-foreground">
        {t(
          'pelago.events.timelineHint',
          'Click any event to inspect JSON return data and replay in 1 click.'
        )}
      </div>
    </aside>
  )
}

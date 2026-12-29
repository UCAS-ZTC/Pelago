// Causal event trace drawer showing correlation chain, extracted result JSON, dispatches, and Replay.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AlertTriangle, ExternalLink, Play, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { formatPelagoUiError } from '@/lib/pelago-user-error'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store'
import type { ZtcEventDispatchRecord, ZtcEventTrace } from '../../../../shared/ztc-events/ztc-event-types'
import { requestFocusPipelineRun } from '../pelago-pipelines/pelago-pipeline-run-focus'
import { getZtcEventTrace, replayZtcEvent, type ZtcEventsRpcTarget } from './ztc-events-client'
import {
  eventSourceName,
  eventTaskTitles,
  readableEventSubject,
  type EventEmployeeNames
} from './ztc-event-row-text'
import { dispatchErrorWords, dispatchSummaryWords, dispatchTitle } from './ztc-event-dispatch-words'
import { translateEventTriggerLabel } from './ZtcEventRulePresets'

function extractLinkedPipelineRunId(dsp: ZtcEventDispatchRecord): string | null {
  if (typeof dsp.metadata?.runId === 'string' && dsp.metadata.runId.trim()) {
    return dsp.metadata.runId.trim()
  }
  if (dsp.actionKind === 'run_pipeline' && dsp.summary) {
    const match = /\((prun_[A-Za-z0-9_-]+)\)/.exec(dsp.summary)
    if (match?.[1]) {
      return match[1]
    }
  }
  return null
}

function dispatchBadgeVariant(
  status: 'ok' | 'failed' | 'skipped'
): 'secondary' | 'destructive' | 'warning' {
  if (status === 'failed') {
    return 'destructive'
  }
  if (status === 'skipped') {
    return 'warning'
  }
  return 'secondary'
}

function labelDispatchActionKind(
  actionKind: ZtcEventDispatchRecord['actionKind'],
  t: Translate
): string {
  switch (actionKind) {
    case 'wake_bot':
      return t('ztc.events.trace.actionKind.wake_bot', 'Ask an employee')
    case 'patch_card':
      return t('ztc.events.trace.actionKind.patch_card', 'Add to a chart')
    case 'upsert_card':
      return t('ztc.events.trace.actionKind.upsert_card', 'Update Card')
    case 'run_automation':
      return t('ztc.events.trace.actionKind.run_automation', 'Run scheduled task')
    case 'run_command':
      return t('ztc.events.trace.actionKind.run_command', 'Run Command')
    case 'emit_event':
      return t('ztc.events.trace.actionKind.emit_event', 'Send a new event')
    case 'notify_im':
      return t('ztc.events.trace.actionKind.notify_im', 'Message you')
    case 'run_pipeline':
      return t('ztc.events.trace.actionKind.run_pipeline', 'Run SOP Pipeline')
    case 'guard':
      return t('ztc.events.trace.actionKind.guard', 'Automatic stop')
  }
}

function labelDispatchStatus(status: ZtcEventDispatchRecord['status'], t: Translate): string {
  switch (status) {
    case 'ok':
      return t('ztc.events.trace.status.ok', 'Succeeded')
    case 'failed':
      return t('ztc.events.trace.status.failed', 'Failed')
    case 'skipped':
      return t('ztc.events.trace.status.skipped', 'Skipped')
  }
}

const NO_EMPLOYEES: EventEmployeeNames = new Map()

export function ZtcEventTraceSheet({
  correlationId,
  target,
  employees = NO_EMPLOYEES,
  onClose,
  onReplayed
}: {
  correlationId: string | null
  target?: ZtcEventsRpcTarget
  employees?: EventEmployeeNames
  onClose: () => void
  onReplayed?: (newCorrelationId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [trace, setTrace] = useState<ZtcEventTrace | null>(null)
  const [loading, setLoading] = useState(false)
  const [replayingId, setReplayingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const envId = target?.kind === 'environment' ? target.environmentId : null
  const scope = JSON.stringify([envId, correlationId])
  const generation = useRef<symbol | null>(null)
  const request = useRef<symbol | null>(null)
  useLayoutEffect(() => {
    generation.current = Symbol()
    setTrace(null)
    setError(null)
    setReplayingId(null)
    setLoading(false)
    return () => {
      generation.current = null
      request.current = null
    }
  }, [scope])

  const load = useCallback(async () => {
    if (!correlationId) {
      setTrace(null)
      return
    }
    const seq = Symbol()
    request.current = seq
    setLoading(true)
    await runWithFinally(
      async () => {
        try {
          const resolvedTarget = envId
            ? ({ kind: 'environment', environmentId: envId } as const)
            : ({ kind: 'local' } as const)
          const res = await getZtcEventTrace(correlationId, resolvedTarget)
          if (seq !== request.current) {
            return
          }
          setTrace(res.trace)
          setError(null)
        } catch (err) {
          if (seq !== request.current) {
            return
          }
          setError(
            formatPelagoUiError(
              err,
              t,
              t('ztc.events.trace.loadFailed', 'Could not load the event details.')
            )
          )
        }
      },
      () => {
        if (seq === request.current) {
          setLoading(false)
        }
      }
    )
  }, [correlationId, envId, t])

  useEffect(() => {
    void load()
  }, [load])

  const handleReplay = async (eventId: string) => {
    const seq = generation.current
    setReplayingId(eventId)
    await runWithFinally(
      async () => {
        try {
          const res = await replayZtcEvent(eventId, target)
          if (seq !== generation.current) {
            return
          }
          onReplayed?.(res.event.correlationId)
        } catch (err) {
          if (seq !== generation.current) {
            return
          }
          setError(
            formatPelagoUiError(err, t, t('ztc.events.trace.replayFailed', 'Could not run the event again.'))
          )
        }
      },
      () => {
        if (seq === generation.current) {
          setReplayingId(null)
        }
      }
    )
  }

  const taskTitles = eventTaskTitles(trace?.events ?? [])
  return (
    <Sheet
      open={correlationId !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <SheetContent side="right" className="flex w-full flex-col sm:max-w-[min(48rem,92vw)]">
        <SheetTitle className="sr-only">
          {t('ztc.events.trace.srTitle', 'Event details')}
        </SheetTitle>
        <SheetDescription className="sr-only">
          {correlationId ?? t('ztc.events.trace.title', 'Event details')}
        </SheetDescription>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3 pr-14">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-foreground">
                {t('ztc.events.trace.title', 'Event details')}
              </div>
              <div className="truncate font-mono text-2xs text-muted-foreground">
                {correlationId ?? ''}
              </div>
            </div>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={loading}
              onClick={() => void load()}
              aria-label={t('ztc.events.trace.refreshAria', 'Refresh event details')}
            >
              <RefreshCw
                className={
                  loading ? 'size-3.5 animate-spin motion-reduce:animate-none' : 'size-3.5'
                }
              />
            </Button>
          </div>

          <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
            {error ? (
              <div
                role="alert"
                className="shrink-0 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {error}
              </div>
            ) : null}

            {!trace && loading ? (
              <div className="text-xs text-muted-foreground">
                {t('ztc.events.trace.loading', 'Loading event details…')}
              </div>
            ) : null}

            {trace?.events.map((event) => {
              const subject = readableEventSubject(event, taskTitles)
              const eventDispatches = trace.dispatches.filter((d) => d.eventId === event.eventId)
              return (
                <div
                  key={event.eventId}
                  className="flex shrink-0 flex-col gap-2 rounded-lg border border-border bg-muted/20 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Badge variant="secondary" title={event.type}>
                        {translateEventTriggerLabel(t, event.type)}
                      </Badge>
                      <Badge variant="referenceLabel">
                        {t('ztc.events.depthBadge', 'chain level {{depth}}', { depth: event.depth })}
                      </Badge>
                      <span
                        title={event.source}
                        className="truncate text-2xs text-muted-foreground"
                      >
                        {eventSourceName(event, employees, t)}
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={replayingId !== null || loading}
                      onClick={() => void handleReplay(event.eventId)}
                    >
                      <Play className="size-3" />
                      <span>{t('ztc.events.trace.replay', 'Run again')}</span>
                    </Button>
                  </div>

                  <div className="text-3xs text-muted-foreground tabular-nums">
                    {new Date(event.occurredAt).toLocaleString(locale)}
                    {subject ? ` · ${subject}` : ''}
                  </div>

                  <div className="flex flex-col gap-1">
                    <div className="text-2xs font-medium text-muted-foreground">
                      {t('ztc.events.trace.resultJson', 'Data received (JSON)')}
                    </div>
                    <pre className="scrollbar-sleek max-h-40 overflow-auto rounded-md border border-border/60 bg-background p-2 font-mono text-2xs text-foreground">
                      {JSON.stringify(event.result, null, 2)}
                    </pre>
                  </div>

                  {Object.keys(event.payload).length > 0 ? (
                    <div className="flex flex-col gap-1">
                      <div className="text-2xs font-medium text-muted-foreground">
                        {t('ztc.events.trace.payloadJson', 'Full event content (JSON)')}
                      </div>
                      <pre className="scrollbar-sleek max-h-32 overflow-auto rounded-md border border-border/60 bg-background p-2 font-mono text-2xs text-muted-foreground">
                        {JSON.stringify(event.payload, null, 2)}
                      </pre>
                    </div>
                  ) : null}

                  <div className="flex flex-col gap-1.5 border-t border-border/60 pt-2">
                    <div className="text-2xs font-medium text-muted-foreground">
                      {t('ztc.events.trace.dispatches', 'Actions ({{count}})', {
                        count: eventDispatches.length
                      })}
                    </div>
                    {eventDispatches.length === 0 ? (
                      <div className="text-2xs text-muted-foreground">
                        {t('ztc.events.trace.noDispatches', 'No rule was started by this event.')}
                      </div>
                    ) : (
                      eventDispatches.map((dsp) => {
                        const linkedRunId = extractLinkedPipelineRunId(dsp)
                        const warning =
                          typeof dsp.metadata?.warning === 'string' && dsp.metadata.warning.trim()
                            ? dsp.metadata.warning.trim()
                            : null
                        return (
                          <div
                            key={dsp.dispatchId}
                            className="flex flex-col gap-1 rounded border border-border/60 bg-background px-2.5 py-1.5 text-2xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="min-w-0 break-words font-medium text-foreground">
                                {dispatchTitle(dsp, t)}
                              </span>
                              <div className="flex shrink-0 items-center gap-1">
                                <Badge variant="referenceLabel" title={dsp.actionKind}>
                                  {labelDispatchActionKind(dsp.actionKind, t)}
                                </Badge>
                                <Badge variant={dispatchBadgeVariant(dsp.status)}>
                                  {labelDispatchStatus(dsp.status, t)}
                                </Badge>
                              </div>
                            </div>
                            {dsp.summary ? (
                              <div className="min-w-0 break-words text-muted-foreground">
                                {dispatchSummaryWords(dsp.summary, t)}
                              </div>
                            ) : null}
                            {warning ? (
                              <div className="flex items-start gap-1 rounded border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2 py-1 text-3xs text-[var(--status-warning-text)]">
                                <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
                                <span className="min-w-0 break-words">{warning}</span>
                              </div>
                            ) : null}
                            {linkedRunId ? (
                              <div className="flex items-center justify-between gap-2 pt-0.5">
                                <code className="min-w-0 truncate text-3xs text-muted-foreground">{linkedRunId}</code>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  className="shrink-0"
                                  onClick={() => {
                                    requestFocusPipelineRun(linkedRunId)
                                    useAppStore.getState().openZtcDashboardPage('pipelines')
                                    onClose()
                                  }}
                                >
                                  <ExternalLink className="size-3" aria-hidden />
                                  <span>
                                    {t('ztc.events.trace.openPipelineRun', 'Open Pipeline Run')}
                                  </span>
                                </Button>
                              </div>
                            ) : null}
                            {dsp.error ? (
                              <div className="min-w-0 break-words text-destructive">
                                {dispatchErrorWords(dsp.error, t)}
                              </div>
                            ) : null}
                          </div>
                        )
                      })
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}

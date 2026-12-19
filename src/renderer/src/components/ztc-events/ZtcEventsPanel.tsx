// Event Rules (visual Trigger -> Condition -> Action flow cards), Local Loopback Webhook & sticky Live Event Stream timeline.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Play, Plus, X, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  usePelagoCompanyDeskMounted,
  usePelagoTopBarMounted
} from '@/pelago-shell/pelago-topbar-context'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { ZtcEventRuleEditorDialog } from './ZtcEventRuleEditorDialog'
import { ZtcEventRuleFlowCard } from './ZtcEventRuleFlowCard'
import { ZtcEventStreamTimelineCard } from './ZtcEventStreamTimelineCard'
import { ZtcEventTraceSheet } from './ZtcEventTraceSheet'
import { ZtcLocalWebhookCard } from './ZtcLocalWebhookCard'
import {
  deleteZtcEventRule,
  emitZtcEvent,
  toggleZtcEventRule,
  useZtcEventsData,
  type ZtcEventsRpcTarget
} from './ztc-events-client'

const EMPTY_BOTS: readonly Bot[] = []

export function ZtcEventsPanel({
  hostId,
  target,
  bots = EMPTY_BOTS,
  offline = false
}: {
  hostId?: ExecutionHostId
  target?: ZtcEventsRpcTarget
  bots?: readonly Bot[]
  offline?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const isCompanyDesk = usePelagoTopBarMounted()
  const inShell = usePelagoCompanyDeskMounted()
  const { rules, events, webhook, loading, error, refresh } = useZtcEventsData({
    hostId,
    target,
    enabled: !offline
  })
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingRule, setEditingRule] = useState<ZtcEventRule | null>(null)
  const [traceCorrelationId, setTraceCorrelationId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [busyScopes, setBusyScopes] = useState<ReadonlySet<string>>(() => new Set())
  const busyScopesRef = useRef<Set<string>>(new Set())
  const [notice, setNotice] = useState<string | null>(null)
  const mountedRef = useRef(true)
  const scopeKey =
    hostId ?? (target && target.kind === 'environment' ? `env:${target.environmentId}` : 'local')
  const scopeKeyRef = useRef(scopeKey)
  useLayoutEffect(() => {
    scopeKeyRef.current = scopeKey
  }, [scopeKey])
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const [prevScopeKey, setPrevScopeKey] = useState(scopeKey)
  if (prevScopeKey !== scopeKey) {
    setPrevScopeKey(scopeKey)
    setConfirmDeleteId(null)
    setNotice(null)
    setTraceCorrelationId(null)
    setEditorOpen(false)
    setEditingRule(null)
  }

  const busy = busyScopes.has(scopeKey)
  const controlsDisabled = busy || offline
  const isCurrent = (callScope: string) => mountedRef.current && scopeKeyRef.current === callScope
  const botById = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots])

  const runExclusive = async (fn: (callScope: string) => Promise<void>) => {
    const callScope = scopeKey
    if (offline || busyScopesRef.current.has(callScope)) {
      return
    }
    busyScopesRef.current.add(callScope)
    setBusyScopes(new Set(busyScopesRef.current))
    await runWithFinally(
      () => fn(callScope),
      () => {
        busyScopesRef.current.delete(callScope)
        if (mountedRef.current) {
          setBusyScopes(new Set(busyScopesRef.current))
        }
      }
    )
  }

  const openNewRule = () => {
    setEditingRule(null)
    setEditorOpen(true)
  }

  const openEditRule = (rule: ZtcEventRule) => {
    setEditingRule(rule)
    setEditorOpen(true)
  }

  const handleToggleRule = (rule: ZtcEventRule, enabled: boolean) =>
    runExclusive(async (callScope) => {
      try {
        await toggleZtcEventRule({ id: rule.id, enabled, resetCircuitBreaker: true }, target)
        if (isCurrent(callScope)) {
          await refresh()
        }
      } catch (err) {
        if (isCurrent(callScope)) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.events.toggleFailed', 'Failed to toggle event rule.')
          )
        }
      }
    })

  const handleDeleteRule = (ruleId: string) =>
    runExclusive(async (callScope) => {
      try {
        await deleteZtcEventRule(ruleId, target)
        if (isCurrent(callScope)) {
          setConfirmDeleteId(null)
          await refresh()
        }
      } catch (err) {
        if (isCurrent(callScope)) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.events.deleteFailed', 'Failed to delete event rule.')
          )
        }
      }
    })

  const handleEmitTestEvent = () =>
    runExclusive(async (callScope) => {
      setNotice(null)
      try {
        const res = await emitZtcEvent(
          {
            type: 'automation.completed',
            subject: 'manual-test',
            payload: { runId: `test-${Date.now().toString(36).slice(-4)}` },
            result: { status: 'regression', score: 84.5, ok: true }
          },
          target
        )
        if (!isCurrent(callScope)) {
          return
        }
        setNotice(
          t('ztc.events.testEmitted', 'Emitted test event -> {{count}} dispatch(es).', {
            count: res.dispatches.length
          })
        )
        setTraceCorrelationId(res.event.correlationId)
        await refresh()
      } catch (err) {
        if (isCurrent(callScope)) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.events.emitFailed', 'Failed to emit test event.')
          )
        }
      }
    })

  return (
    <div className="@container flex flex-col gap-4">
      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <span>{error}</span>
          <Button size="xs" variant="outline" disabled={offline} onClick={() => void refresh()}>
            {t('ztc.commandCenter.retry', 'Retry')}
          </Button>
        </div>
      ) : null}
      {notice ? (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-foreground"
        >
          <span>{notice}</span>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={t('pelago.common.dismiss', 'Dismiss')}
            onClick={() => setNotice(null)}
          >
            <X className="size-3" aria-hidden />
          </Button>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 @[56rem]:grid-cols-[minmax(0,1fr)_clamp(20.5rem,28%,30rem)] @[56rem]:items-start">
        <div className="flex min-w-0 flex-col gap-4">
          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-foreground">
                    {t('ztc.events.rulesTitle', 'Result-Driven Event Rules')}
                  </h2>
                  <Badge variant="secondary">
                    <span className="tabular-nums">{rules.length}</span>
                  </Badge>
                </div>
                <p className="text-2xs text-muted-foreground">
                  {t(
                    'ztc.events.rulesDesc',
                    'Route completed automations, bot turns, worker finishes, card clicks, and local webhooks based on structured JSON return values.'
                  )}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={controlsDisabled}
                  onClick={() => void handleEmitTestEvent()}
                >
                  <Play className="size-3" aria-hidden />
                  <span>{t('ztc.events.emitTest', 'Emit Test Event')}</span>
                </Button>
                <Button type="button" size="xs" disabled={controlsDisabled} onClick={openNewRule}>
                  <Plus className="size-3.5" aria-hidden />
                  <span>{t('ztc.events.newRule', 'New Rule')}</span>
                </Button>
              </div>
            </div>

            {rules.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-card/50 px-4 py-10 text-center">
                <Zap className="size-6 text-muted-foreground/60" aria-hidden />
                <div className="text-xs font-medium text-foreground">
                  {t('ztc.events.noRulesTitle', 'No event rules yet')}
                </div>
                <div className="max-w-sm text-2xs text-muted-foreground">
                  {t(
                    'ztc.events.noRulesDesc',
                    'Create a rule to automatically wake a specific bot or patch a live chart card when a task returns a matching result.'
                  )}
                </div>
                <Button type="button" size="xs" disabled={controlsDisabled} onClick={openNewRule}>
                  <Plus className="size-3.5" aria-hidden />
                  <span>{t('ztc.events.createFirstRule', 'Create First Rule')}</span>
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {rules.map((rule) => (
                  <ZtcEventRuleFlowCard
                    key={rule.id}
                    rule={rule}
                    botById={botById}
                    confirmDelete={confirmDeleteId === rule.id}
                    busy={controlsDisabled}
                    onToggle={(checked) => void handleToggleRule(rule, checked)}
                    onEdit={() => openEditRule(rule)}
                    onRequestDelete={() => setConfirmDeleteId(rule.id)}
                    onConfirmDelete={() => void handleDeleteRule(rule.id)}
                    onCancelDelete={() => setConfirmDeleteId(null)}
                  />
                ))}
              </div>
            )}
          </section>

          <ZtcLocalWebhookCard
            key={scopeKey}
            webhook={webhook}
            target={target}
            onChanged={refresh}
          />
        </div>

        <ZtcEventStreamTimelineCard
          events={events}
          loading={loading}
          offline={offline}
          isCompanyDesk={isCompanyDesk}
          inShell={inShell}
          onRefresh={() => void refresh()}
          onSelectEvent={setTraceCorrelationId}
        />
      </div>

      <ZtcEventRuleEditorDialog
        open={editorOpen}
        editing={editingRule}
        target={target}
        bots={bots}
        onClose={() => setEditorOpen(false)}
        onSaved={() => {
          if (isCurrent(scopeKey)) {
            void refresh()
          }
        }}
      />
      <ZtcEventTraceSheet
        correlationId={traceCorrelationId}
        target={target}
        onClose={() => setTraceCorrelationId(null)}
        onReplayed={(nextCorr) => {
          if (isCurrent(scopeKey)) {
            setTraceCorrelationId(nextCorr)
            void refresh()
          }
        }}
      />
    </div>
  )
}

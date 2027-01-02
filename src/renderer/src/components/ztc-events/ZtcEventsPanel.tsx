// Event Rules (visual Trigger -> Condition -> Action flow cards), Local Loopback Webhook & sticky Live Event Stream timeline.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Play, Plus, X, Zap } from 'lucide-react'
import { toast } from 'sonner'
import {
  showEventRuleRequest,
  showEventTraceRequest
} from '@/components/automations/overview/automatic-work-requests'
import { ShownCard } from '@/components/automations/overview/ShownCard'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { Badge } from '@/components/ui/badge'
import { openOutsideConnection } from '@/components/settings/navigation/open-outside-connection'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  usePelagoCompanyDeskMounted,
  usePelagoTopBarMounted
} from '@/pelago-shell/pelago-topbar-context'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { pickTriageBot } from '../../../../shared/ztc-bots/pelago-triage-bot'
import type { ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { ZtcEventRuleEditorDialog } from './ZtcEventRuleEditorDialog'
import { ZtcEventRuleFlowCard } from './ZtcEventRuleFlowCard'
import { buildZtcEventPresets, type ZtcRuleDraft } from './ZtcEventRulePresets'
import { ZtcEventRulesEmptyStage } from './ZtcEventRulesEmptyStage'
import { ZtcEventStreamTimelineCard } from './ZtcEventStreamTimelineCard'
import { ZtcEventTraceSheet } from './ZtcEventTraceSheet'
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
  const confirm = useConfirmationDialog()
  const isCompanyDesk = usePelagoTopBarMounted()
  const inShell = usePelagoCompanyDeskMounted()
  const { rules, lastRuns, events, totalEvents, webhook, loading, error, refresh } = useZtcEventsData({
    hostId,
    target,
    enabled: !offline
  })
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingRule, setEditingRule] = useState<ZtcEventRule | null>(null)
  const [presetDraft, setPresetDraft] = useState<ZtcRuleDraft | null>(null)
  const [traceCorrelationId, setTraceCorrelationId] = useState<string | null>(null)
  const [shownRuleId, setShownRuleId] = useState<string | null>(null)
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
    setPresetDraft(null)
  }

  const busy = busyScopes.has(scopeKey)
  const controlsDisabled = busy || offline
  const isCurrent = (callScope: string) => mountedRef.current && scopeKeyRef.current === callScope
  const botById = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots])
  const starterPresets = useMemo(() => buildZtcEventPresets(pickTriageBot(bots)?.id ?? '', t), [bots, t])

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
    setPresetDraft(null)
    setEditorOpen(true)
  }

  const openPresetRule = (draft: ZtcRuleDraft) => {
    setEditingRule(null)
    setPresetDraft(draft)
    setEditorOpen(true)
  }

  const openEditRule = (rule: ZtcEventRule) => {
    setEditingRule(rule)
    setPresetDraft(null)
    setEditorOpen(true)
  }

  useEffect(() => {
    const offRule = showEventRuleRequest.listen(({ id }) => {
      if (id) {
        setShownRuleId(id)
      } else {
        setEditingRule(null)
        setPresetDraft(null)
        setEditorOpen(true)
      }
    })
    const offTrace = showEventTraceRequest.listen(({ correlationId }) => {
      if (correlationId) {
        setTraceCorrelationId(correlationId)
      }
    })
    return () => {
      offRule()
      offTrace()
    }
  }, [])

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
      const confirmed = await confirm({
        title: t('ztc.events.confirmTestTitle', 'Send a test event?'),
        description: t(
          'ztc.events.confirmTestDescription',
          'Pelago acts as if a scheduled task had finished with a score of 84.5. Matching rules really run and may update cards, ask employees to act or do other things.'
        ),
        confirmLabel: t('ztc.events.emitTest', 'Send test event'),
        cancelLabel: t('pelago.common.cancel', 'Cancel')
      })
      if (!confirmed || !isCurrent(callScope)) {
        return
      }
      setNotice(null)
      try {
        const res = await emitZtcEvent(
          {
            type: 'automation.completed',
            subject: 'manual-test',
            payload: {
              runId: `test-${Date.now().toString(36).slice(-4)}`,
              automationName: t('ztc.events.manualTestName', 'Manual test')
            },
            result: { status: 'regression', score: 84.5, ok: true }
          },
          target
        )
        if (!isCurrent(callScope)) {
          return
        }
        setNotice(
          t('ztc.events.testEmitted', 'Test event sent. It produced {{count}} action record(s).', {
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
    <div className="@container flex min-h-0 flex-1 flex-col gap-4">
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

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 @[56rem]:grid-cols-[minmax(0,1fr)_clamp(22rem,28%,30rem)] @[56rem]:items-stretch">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
          <section className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Zap className="size-3.5 shrink-0 text-primary" aria-hidden />
                  <h2 className="truncate text-xs font-semibold tracking-tight text-foreground">
                    {t('ztc.events.rulesTitle', 'Event rules')}
                  </h2>
                  <Badge variant="secondary">
                    <span className="tabular-nums">{rules.length}</span>
                  </Badge>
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
                    <span>{t('ztc.events.emitTest', 'Send test event')}</span>
                  </Button>
                  <Button type="button" size="xs" disabled={controlsDisabled} onClick={openNewRule}>
                    <Plus className="size-3.5" aria-hidden />
                    <span>{t('ztc.events.newRule', 'New Rule')}</span>
                  </Button>
                </div>
              </div>
              <p className="max-w-[68ch] text-2xs leading-relaxed text-muted-foreground">
                {t(
                  'ztc.events.rulesDesc',
                  'When something finishes or fails, Pelago can do the next thing for you, such as asking an employee to handle it or updating a card on Home. Scheduled tasks, employee replies, background tasks, card buttons and other programs on your computer can start a rule.'
                )}
              </p>
            </div>

            {rules.length === 0 ? (
              <ZtcEventRulesEmptyStage
                presets={starterPresets}
                disabled={controlsDisabled}
                onCreateRule={openNewRule}
                onEmitTest={() => void handleEmitTestEvent()}
                onSelectPreset={openPresetRule}
              />
            ) : (
              <div className="flex flex-col gap-2.5">
                {rules.map((rule) => (
                  <ShownCard
                    key={rule.id}
                    shown={shownRuleId === rule.id}
                    onSeen={() => setShownRuleId(null)}
                  >
                    <ZtcEventRuleFlowCard
                      rule={rule}
                      botById={botById}
                      lastError={lastRuns?.[rule.id]?.error}
                      confirmDelete={confirmDeleteId === rule.id}
                      busy={controlsDisabled}
                      onToggle={(checked) => void handleToggleRule(rule, checked)}
                      onEdit={() => openEditRule(rule)}
                      onRequestDelete={() => setConfirmDeleteId(rule.id)}
                      onConfirmDelete={() => void handleDeleteRule(rule.id)}
                      onCancelDelete={() => setConfirmDeleteId(null)}
                    />
                  </ShownCard>
                ))}
              </div>
            )}
          </section>

          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span>
              {t('pelago.settings.outside.webhook', 'Notices from other programs (webhook)')}
              {': '}
              {webhook?.listening
                ? t('ztc.events.webhook.listening', 'On · port {{port}}', { port: webhook.port })
                : t('ztc.events.webhook.stopped', 'Off')}
            </span>
            <Button
              type="button"
              variant="link"
              size="inlineText"
              onClick={() => openOutsideConnection('webhook')}
            >
              {t('pelago.nav.settings', 'Settings')}
            </Button>
          </p>
        </div>

        <ZtcEventStreamTimelineCard
          events={events}
          employees={botById}
          totalEvents={totalEvents}
          loading={loading}
          offline={offline}
          isCompanyDesk={isCompanyDesk}
          inShell={inShell}
          fillHeight
          ruleCount={rules.length}
          webhookEnabled={Boolean(webhook?.enabled)}
          emitDisabled={controlsDisabled}
          onEmitTest={() => void handleEmitTestEvent()}
          onRefresh={() => void refresh()}
          onSelectEvent={setTraceCorrelationId}
        />
      </div>

      <ZtcEventRuleEditorDialog
        open={editorOpen}
        editing={editingRule}
        initialDraft={presetDraft}
        target={target}
        bots={bots}
        onClose={() => {
          setEditorOpen(false)
          setPresetDraft(null)
        }}
        onSaved={() => {
          if (isCurrent(scopeKey)) {
            void refresh()
          }
        }}
      />
      <ZtcEventTraceSheet
        correlationId={traceCorrelationId}
        target={target}
        employees={botById}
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

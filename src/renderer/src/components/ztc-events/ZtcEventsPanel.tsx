// Event Rules, Local Loopback Webhook, and Live Event Stream panel inside Command Center.
import { useState } from 'react'
import { Edit2, Play, Plus, RefreshCw, Trash2, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { formatRelativeCardTime } from '../ztc-dashboard/ztc-cards-client'
import { ZtcEventRuleEditorDialog } from './ZtcEventRuleEditorDialog'
import { ZtcEventTraceSheet } from './ZtcEventTraceSheet'
import { ZtcLocalWebhookCard } from './ZtcLocalWebhookCard'
import {
  deleteZtcEventRule,
  emitZtcEvent,
  toggleZtcEventRule,
  useZtcEventsData,
  type ZtcEventsRpcTarget
} from './ztc-events-client'

export function ZtcEventsPanel({
  hostId,
  target,
  bots
}: {
  hostId?: ExecutionHostId
  target?: ZtcEventsRpcTarget
  bots?: readonly Bot[]
}): React.JSX.Element {
  const t = useTranslate()
  const { rules, events, webhook, loading, error, refresh } = useZtcEventsData({ hostId, target })
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingRule, setEditingRule] = useState<ZtcEventRule | null>(null)
  const [traceCorrelationId, setTraceCorrelationId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const openNewRule = () => {
    setEditingRule(null)
    setEditorOpen(true)
  }

  const openEditRule = (rule: ZtcEventRule) => {
    setEditingRule(rule)
    setEditorOpen(true)
  }

  const handleToggleRule = async (rule: ZtcEventRule, enabled: boolean) => {
    try {
      await toggleZtcEventRule({ id: rule.id, enabled, resetCircuitBreaker: true }, target)
      await refresh()
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : t('ztc.events.toggleFailed', 'Failed to toggle event rule.')
      )
    }
  }

  const handleDeleteRule = async (ruleId: string) => {
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          await deleteZtcEventRule(ruleId, target)
          setConfirmDeleteId(null)
          await refresh()
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.events.deleteFailed', 'Failed to delete event rule.')
          )
        }
      },
      () => setBusy(false)
    )
  }

  const handleEmitTestEvent = async () => {
    setBusy(true)
    setNotice(null)
    await runWithFinally(
      async () => {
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
          setNotice(
            t('ztc.events.testEmitted', 'Emitted test event -> {{count}} dispatch(es).', {
              count: res.dispatches.length
            })
          )
          setTraceCorrelationId(res.event.correlationId)
          await refresh()
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.events.emitFailed', 'Failed to emit test event.')
          )
        }
      },
      () => setBusy(false)
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <span>{error}</span>
          <Button size="xs" variant="outline" onClick={() => void refresh()}>
            {t('ztc.commandCenter.retry', 'Retry')}
          </Button>
        </div>
      ) : null}
      {notice ? (
        <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-foreground">
          {notice}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card size="sm">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>{t('ztc.events.rulesTitle', 'Result-Driven Event Rules')}</CardTitle>
                  <CardDescription>
                    {t(
                      'ztc.events.rulesDesc',
                      'Route completed automations, bot turns, worker finishes, card clicks, and local webhooks based on structured JSON return values.'
                    )}
                  </CardDescription>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void handleEmitTestEvent()}
                  >
                    <Play className="size-3" />
                    <span>{t('ztc.events.emitTest', 'Emit Test Event')}</span>
                  </Button>
                  <Button size="xs" onClick={openNewRule}>
                    <Plus className="size-3.5" />
                    <span>{t('ztc.events.newRule', 'New Rule')}</span>
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {rules.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border py-8 text-center">
                  <Zap className="size-6 text-muted-foreground/60" />
                  <div className="text-xs font-medium text-foreground">
                    {t('ztc.events.noRulesTitle', 'No event rules yet')}
                  </div>
                  <div className="max-w-sm text-2xs text-muted-foreground">
                    {t(
                      'ztc.events.noRulesDesc',
                      'Create a rule to automatically wake a specific bot or patch a live chart card when a task returns a matching result.'
                    )}
                  </div>
                  <Button size="xs" onClick={openNewRule}>
                    <Plus className="size-3.5" />
                    <span>{t('ztc.events.createFirstRule', 'Create First Rule')}</span>
                  </Button>
                </div>
              ) : (
                <div className="flex flex-col divide-y divide-border/60">
                  {rules.map((rule) => (
                    <div key={rule.id} className="flex flex-col gap-1.5 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <Switch
                            checked={rule.enabled && !rule.circuitBroken}
                            onCheckedChange={(checked) => void handleToggleRule(rule, checked)}
                            aria-label={t('ztc.events.toggleRuleAria', 'Toggle {{name}}', {
                              name: rule.name
                            })}
                          />
                          <span className="truncate text-xs font-semibold text-foreground">
                            {rule.name}
                          </span>
                          {rule.circuitBroken ? (
                            <Badge variant="destructive">
                              {t('ztc.events.circuitBroken', 'Circuit Broken')}
                            </Badge>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {confirmDeleteId === rule.id ? (
                            <>
                              <Button
                                size="xs"
                                variant="destructive"
                                disabled={busy}
                                onClick={() => void handleDeleteRule(rule.id)}
                              >
                                {t('ztc.events.delete', 'Delete')}
                              </Button>
                              <Button
                                size="xs"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                {t('ztc.events.cancel', 'Cancel')}
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                size="icon-xs"
                                variant="ghost"
                                onClick={() => openEditRule(rule)}
                                aria-label={t('ztc.events.editRuleAria', 'Edit {{name}}', {
                                  name: rule.name
                                })}
                              >
                                <Edit2 className="size-3.5" />
                              </Button>
                              <Button
                                size="icon-xs"
                                variant="ghost"
                                onClick={() => setConfirmDeleteId(rule.id)}
                                aria-label={t('ztc.events.deleteRuleAria', 'Delete {{name}}', {
                                  name: rule.name
                                })}
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                      {rule.description ? (
                        <div className="text-2xs text-muted-foreground">{rule.description}</div>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-1">
                        {rule.eventTypes.map((type) => (
                          <Badge key={type} variant="secondary" title={type}>
                            {t(`ztc.events.editor.triggerLabels.${type}`, type)}
                          </Badge>
                        ))}
                        <Badge variant="referenceLabel">
                          {t('ztc.events.routesCount', '{{count}} routes', {
                            count: rule.routes.length
                          })}
                        </Badge>
                        <Badge variant="referenceLabel">
                          {t('ztc.events.depthLimit', 'depth ≤ {{depth}}', {
                            depth: rule.maxDepth
                          })}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <ZtcLocalWebhookCard
          key={hostId ?? 'local'}
          webhook={webhook}
          target={target}
          onChanged={refresh}
        />
      </div>

      <Card size="sm">
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle>{t('ztc.events.streamTitle', 'Live Event Stream')}</CardTitle>
              <CardDescription>
                {t(
                  'ztc.events.streamDesc',
                  'Click any event to inspect its structured return JSON, rule dispatches, and causal chain.'
                )}
              </CardDescription>
            </div>
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={loading}
              onClick={() => void refresh()}
              aria-label={t('ztc.events.refreshStreamAria', 'Refresh event stream')}
            >
              <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {events.length === 0 ? (
            <div className="py-6 text-center text-xs text-muted-foreground">
              {t(
                'ztc.events.noEvents',
                'No events recorded yet. Run an automation, click a card action, or click “Emit Test Event” above.'
              )}
            </div>
          ) : (
            <div className="flex flex-col divide-y divide-border/60">
              {events.map((ev) => (
                <button
                  key={ev.eventId}
                  type="button"
                  onClick={() => setTraceCorrelationId(ev.correlationId)}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-left transition-colors hover:bg-muted/40"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Badge variant="secondary" title={ev.type}>
                      {t(`ztc.events.editor.triggerLabels.${ev.type}`, ev.type)}
                    </Badge>
                    <span className="truncate text-xs text-foreground">{ev.source}</span>
                    {ev.subject ? <Badge variant="referenceLabel">{ev.subject}</Badge> : null}
                    {ev.depth > 0 ? (
                      <Badge variant="referenceLabel">
                        {t('ztc.events.depthBadge', 'depth {{depth}}', { depth: ev.depth })}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-2xs text-muted-foreground tabular-nums">
                    <span className="max-w-64 truncate font-mono">{JSON.stringify(ev.result)}</span>
                    <span>{formatRelativeCardTime(ev.occurredAt, t)}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <ZtcEventRuleEditorDialog
        open={editorOpen}
        editing={editingRule}
        target={target}
        bots={bots}
        onClose={() => setEditorOpen(false)}
        onSaved={() => void refresh()}
      />
      <ZtcEventTraceSheet
        correlationId={traceCorrelationId}
        target={target}
        onClose={() => setTraceCorrelationId(null)}
        onReplayed={(nextCorr) => {
          setTraceCorrelationId(nextCorr)
          void refresh()
        }}
      />
    </div>
  )
}

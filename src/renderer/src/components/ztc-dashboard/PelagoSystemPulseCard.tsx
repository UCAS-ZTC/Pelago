// Zero-config built-in System Pulse card aggregating real host Bots, MCPs, Rules, and recent Event Stream.
import { useMemo, useState } from 'react'
import { Activity, Layers, Play, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { ZtcDrillDown } from '../../../../shared/ztc-cards/ztc-card-types'
import type { ZtcEventEnvelope, ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { openMcpServersSettings } from '../settings/navigation/open-mcp-servers-settings'
import { useMcpServers, useStableMcpTarget } from '../settings/mcp-servers/use-mcp-servers'
import { emitZtcEvent } from '../ztc-events/ztc-events-client'
import { ZtcInteractiveChart } from './ZtcInteractiveChart'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export function PelagoSystemPulseCard({
  target,
  botCount,
  rules,
  events,
  onNavigateSection,
  onSelectDrillDown,
  onEventsChanged
}: {
  target: ZtcCardsRuntimeTarget
  botCount: number
  rules: readonly ZtcEventRule[]
  events: readonly ZtcEventEnvelope[]
  onNavigateSection: (section: ZtcDashboardSection) => void
  onSelectDrillDown: (drillDown: ZtcDrillDown) => void
  onEventsChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const stableTarget = useStableMcpTarget(target)
  const { list: mcpList } = useMcpServers(stableTarget)
  const [emitting, setEmitting] = useState(false)

  const activeRules = useMemo(
    () => rules.filter((r) => r.enabled && !r.circuitBroken).length,
    [rules]
  )
  const mcpCount = mcpList?.servers.length ?? 0

  const eventChartSeries = useMemo(() => {
    const counts = new Map<string, ZtcEventEnvelope[]>()
    for (const ev of events.slice(0, 40)) {
      const bucket = counts.get(ev.type) ?? []
      bucket.push(ev)
      counts.set(ev.type, bucket)
    }
    const points = [...counts.entries()]
      .toSorted((a, b) => b[1].length - a[1].length)
      .slice(0, 7)
      .map(([type, bucket]) => {
        const label = t(`ztc.events.editor.triggerLabels.${type}`, type)
        const lines = bucket
          .slice(0, 5)
          .map(
            (item) =>
              `- \`${item.source}\`${item.subject ? ` (${item.subject})` : ''}: \`${JSON.stringify(item.result).slice(0, 120)}\``
          )
        return {
          x: label,
          y: bucket.length,
          label,
          drillDown: {
            title: label,
            subtitle: `${type} · ${bucket.length}`,
            markdown: lines.join('\n')
          }
        }
      })
    return [
      {
        id: 'event-types',
        name: t('ztc.commandCenter.pulse.metricEvents', 'Recent Events'),
        points
      }
    ]
  }, [events, t])

  const emitSample = async () => {
    setEmitting(true)
    await runWithFinally(
      async () => {
        try {
          const res = await emitZtcEvent(
            {
              type: 'automation.completed',
              subject: 'pelago-pulse',
              payload: { runId: `pulse-${Date.now().toString(36).slice(-4)}` },
              result: { status: 'ok', score: 92.4, ok: true }
            },
            stableTarget
          )
          toast.success(
            t('ztc.events.testEmitted', 'Emitted test event -> {{count}} dispatch(es).', {
              count: res.dispatches.length
            })
          )
          await onEventsChanged()
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.events.emitFailed', 'Failed to emit test event.')
          )
        }
      },
      () => setEmitting(false)
    )
  }

  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Activity className="size-4 text-primary" />
              <CardTitle>
                {t('ztc.commandCenter.pulse.title', 'Live Host Pulse (Zero-Config)')}
              </CardTitle>
              <Badge variant="secondary">{t('ztc.commandCenter.pulse.badge', 'Built-in')}</Badge>
            </div>
            <CardDescription>
              {t(
                'ztc.commandCenter.pulse.subtitle',
                'Automatically aggregates active bots, shared capabilities, routines, and recent events on this host.'
              )}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="xs"
              variant="outline"
              disabled={emitting}
              onClick={() => void emitSample()}
            >
              <Play className="size-3" />
              <span>{t('ztc.commandCenter.pulse.emitSample', 'Emit Sample Event')}</span>
            </Button>
            <Button size="xs" variant="outline" onClick={() => onNavigateSection('shared')}>
              <Layers className="size-3" />
              <span>{t('ztc.commandCenter.pulse.openSharedHub', 'Shared Hub')}</span>
            </Button>
            <Button size="xs" variant="outline" onClick={() => onNavigateSection('events')}>
              <Zap className="size-3" />
              <span>{t('ztc.commandCenter.pulse.openEventsTab', 'Event Rules')}</span>
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <button
              type="button"
              onClick={() => onNavigateSection('shared')}
              className="rounded-md border border-border/70 bg-muted/25 p-2.5 text-left transition-colors hover:bg-muted/55"
            >
              <div className="text-2xs text-muted-foreground">
                {t('ztc.commandCenter.pulse.metricBots', 'Active Bots')}
              </div>
              <div className="text-lg font-semibold text-foreground tabular-nums">{botCount}</div>
              <div className="truncate text-2xs text-muted-foreground">
                {t('ztc.commandCenter.pulse.metricBotsSub', 'Sharing global SOUL & memory')}
              </div>
            </button>
            <button
              type="button"
              onClick={() => openMcpServersSettings(stableTarget)}
              className="rounded-md border border-border/70 bg-muted/25 p-2.5 text-left transition-colors hover:bg-muted/55"
            >
              <div className="text-2xs text-muted-foreground">
                {t('ztc.commandCenter.pulse.metricMcp', 'Shared Host MCPs')}
              </div>
              <div className="text-lg font-semibold text-foreground tabular-nums">{mcpCount}</div>
              <div className="truncate text-2xs text-muted-foreground">
                {t('ztc.commandCenter.pulse.metricMcpSub', 'Allow-all with per-bot mute')}
              </div>
            </button>
            <button
              type="button"
              onClick={() => onNavigateSection('events')}
              className="rounded-md border border-border/70 bg-muted/25 p-2.5 text-left transition-colors hover:bg-muted/55"
            >
              <div className="text-2xs text-muted-foreground">
                {t('ztc.commandCenter.pulse.metricRules', 'Active Event Rules')}
              </div>
              <div className="text-lg font-semibold text-foreground tabular-nums">
                {activeRules}
              </div>
              <div className="truncate text-2xs text-muted-foreground">
                {t('ztc.commandCenter.pulse.metricRulesSub', 'Return-value driven routing')}
              </div>
            </button>
            <button
              type="button"
              onClick={() => onNavigateSection('events')}
              className="rounded-md border border-border/70 bg-muted/25 p-2.5 text-left transition-colors hover:bg-muted/55"
            >
              <div className="text-2xs text-muted-foreground">
                {t('ztc.commandCenter.pulse.metricEvents', 'Recent Events')}
              </div>
              <div className="text-lg font-semibold text-foreground tabular-nums">
                {events.length}
              </div>
              <div className="truncate text-2xs text-muted-foreground">
                {t('ztc.commandCenter.pulse.metricEventsSub', 'Inspect trace & replay anytime')}
              </div>
            </button>
          </div>

          {events.length > 0 ? (
            <ZtcInteractiveChart
              title={t(
                'ztc.commandCenter.pulse.chartTitle',
                'Recent Event Distribution (click bar to inspect)'
              )}
              chartType="bar"
              height={155}
              unit={t('ztc.commandCenter.pulse.chartUnit', 'events')}
              series={eventChartSeries}
              onSelectPoint={(sel) => onSelectDrillDown(sel.drillDown)}
            />
          ) : (
            <div className="rounded-md border border-dashed border-border/70 px-3 py-3 text-xs text-muted-foreground">
              {t(
                'ztc.commandCenter.pulse.noEventsYet',
                'No events recorded yet. Click "Emit Sample Event" above or pick a one-click playbook in Quick Start.'
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

// Live Scheduled Tasks summary block for Pelago Home: today's summary strip, last run outcome/cost, and overlap-aware manual run.
import { useCallback, useEffect, useRef, useState } from 'react'
import { CalendarClock, Play } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { hasRuntimeRpcErrorCode } from '@/runtime/rpc/calls/runtime-rpc-result'
import { useAppStore } from '@/store/index'
import type { Automation } from '../../../../shared/automations/automation-definition'
import type { AutomationTodaySummary } from '../../../../shared/automations/history/automation-run-outcome'
import type { AutomationUsageSummary } from '../../../../shared/automations/history/automation-usage-summary'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { formatUiAutomationSchedule } from '../automations/details/automation-schedule-label'
import { AutomationsTodaySummaryBar } from '../automations/listing/AutomationsTodaySummaryBar'
import { AutomationOutcomeBadge } from '../automations/runs/AutomationOutcomeBadge'
import { AutomationOverlapConfirmDialog } from '../automations/runs/AutomationOverlapConfirmDialog'
import {
  formatAutomationCost,
  formatOwnLoginCostNotice,
  formatOwnLoginCostShort
} from '../automations/runs/automation-usage-model'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

type RoutineListResponse = {
  automations: Automation[]
  items?: { automationId: string; usageSummary?: AutomationUsageSummary | null }[]
  todaySummary?: AutomationTodaySummary
}

export function ZtcLiveRoutinesBlock({
  botId,
  hostId,
  target,
  limit = 6
}: {
  botId?: string
  hostId?: ExecutionHostId
  target?: ZtcCardsRuntimeTarget
  limit?: number
}): React.JSX.Element {
  const t = useTranslate()
  const openAutomationsPage = useAppStore((s) => s.openAutomationsPage)
  const [automations, setAutomations] = useState<Automation[]>([])
  const [usageById, setUsageById] = useState<ReadonlyMap<string, AutomationUsageSummary>>(
    () => new Map()
  )
  const [todaySummary, setTodaySummary] = useState<AutomationTodaySummary | null>(null)
  const [overlapPrompt, setOverlapPrompt] = useState<{ id: string; name: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [runningId, setRunningId] = useState<string | null>(null)
  const seqRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const refresh = useCallback(async () => {
    const seq = ++seqRef.current
    await runWithFinally(
      async () => {
        try {
          const res = await callRuntimeRpc<RoutineListResponse>(
            target ?? ownBotHost().target,
            'automation.list',
            undefined,
            { timeoutMs: 15_000 }
          )
          if (!mountedRef.current || seq !== seqRef.current) {
            return
          }
          const filtered = botId
            ? res.automations.filter((entry) => entry.bot?.botId === botId)
            : res.automations
          setAutomations(filtered.slice(0, limit))
          const nextUsage = new Map<string, AutomationUsageSummary>()
          for (const item of res.items ?? []) {
            if (item.usageSummary) {
              nextUsage.set(item.automationId, item.usageSummary)
            }
          }
          setUsageById(nextUsage)
          setTodaySummary(botId ? null : (res.todaySummary ?? null))
          setError(null)
        } catch (err) {
          if (!mountedRef.current || seq !== seqRef.current) {
            return
          }
          setAutomations([])
          setUsageById(new Map())
          setTodaySummary(null)
          setError(
            err instanceof Error
              ? err.message
              : t('ztc.cards.liveRoutines.loadFailed', 'Could not load scheduled tasks.')
          )
        }
      },
      () => {
        if (mountedRef.current && seq === seqRef.current) {
          setLoading(false)
        }
      }
    )
  }, [botId, limit, t, target])

  useEffect(() => {
    void refresh()
    return onBotsChanged(() => void refresh(), hostId, { kinds: ['automations'] })
  }, [hostId, refresh])

  const triggerNow = async (id: string, name: string, allowOverlap = false) => {
    setRunningId(id)
    await runWithFinally(
      async () => {
        try {
          await callRuntimeRpc(target ?? ownBotHost().target, 'automation.runNow', {
            id,
            ...(allowOverlap ? { allowOverlap: true } : {})
          })
          toast.success(t('ztc.cards.liveRoutines.started', 'Started "{{name}}"', { name }))
        } catch (err) {
          if (!allowOverlap && hasRuntimeRpcErrorCode(err, 'automation_already_running')) {
            setOverlapPrompt({ id, name })
            return
          }
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.cards.liveRoutines.startFailed', 'Could not start "{{name}}".', { name })
          )
        }
      },
      () => setRunningId(null)
    )
  }

  if (loading) {
    return (
      <div className="text-xs text-muted-foreground">
        {t('ztc.cards.liveRoutines.loading', 'Loading scheduled tasks…')}
      </div>
    )
  }
  if (error) {
    return (
      <div
        role="alert"
        className="flex items-center justify-between gap-2 text-xs text-destructive"
      >
        <span className="truncate">{error}</span>
        <Button size="xs" variant="outline" onClick={() => void refresh()}>
          {t('ztc.cards.retry', 'Retry')}
        </Button>
      </div>
    )
  }
  if (automations.length === 0) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{t('ztc.cards.liveRoutines.empty', 'No routines configured yet.')}</span>
        <Button size="xs" variant="outline" onClick={openAutomationsPage}>
          {t('ztc.cards.liveRoutines.openAutomations', 'Open Schedules')}
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-col">
      {todaySummary && todaySummary.total > 0 ? (
        <AutomationsTodaySummaryBar summary={todaySummary} className="my-0 mb-2" />
      ) : null}
      <div className="flex flex-col divide-y divide-border/60">
        {automations.map((auto) => {
          const summary = usageById.get(auto.id)
          const outcome = summary?.lastRunOutcome ?? null
          const costText =
            typeof summary?.lastRunCostUsd === 'number'
              ? formatAutomationCost(summary.lastRunCostUsd, t)
              : summary?.lastRunCostUnavailableReason === 'engine_own_login'
                ? formatOwnLoginCostShort(t)
                : null
          const costTitle =
            summary?.lastRunCostUnavailableReason === 'engine_own_login'
              ? formatOwnLoginCostNotice(t)
              : undefined
          return (
            <div key={auto.id} className="flex items-center justify-between gap-2 py-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <CalendarClock className="size-3.5 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-xs font-medium text-foreground">
                      {auto.name}
                    </span>
                    {outcome ? <AutomationOutcomeBadge outcome={outcome} compact /> : null}
                  </div>
                  <div className="flex min-w-0 items-center gap-1.5 truncate text-2xs text-muted-foreground">
                    <span className="truncate">
                      {auto.enabled
                        ? t('ztc.cards.liveRoutines.enabled', 'Enabled')
                        : t('ztc.cards.liveRoutines.paused', 'Paused')}
                      {auto.rrule ? ` · ${formatUiAutomationSchedule(auto.rrule, t)}` : ''}
                    </span>
                    {costText ? (
                      <span className="shrink-0 tabular-nums" title={costTitle}>
                        · {costText}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
              <Button
                size="xs"
                variant="ghost"
                disabled={runningId === auto.id}
                onClick={() => void triggerNow(auto.id, auto.name)}
                aria-label={t('ztc.cards.liveRoutines.runAria', 'Run {{name}}', { name: auto.name })}
              >
                <Play className="size-3" />
              </Button>
            </div>
          )
        })}
      </div>
      <AutomationOverlapConfirmDialog
        automationName={overlapPrompt?.name ?? null}
        onCancel={() => setOverlapPrompt(null)}
        onRunAnyway={() => {
          const pending = overlapPrompt
          setOverlapPrompt(null)
          if (pending) {
            void triggerNow(pending.id, pending.name, true)
          }
        }}
      />
    </div>
  )
}

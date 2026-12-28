// Live built-in Tasks (Bot Items) and Routines (Automations) summary blocks for Hark-style cards.
import { useCallback, useEffect, useRef, useState } from 'react'
import { CalendarClock, CheckCircle2, CircleDot, Play } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { botTarget, ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStore } from '@/store/index'
import type { Automation } from '../../../../shared/automations/automation-definition'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { ZtcDrillDown } from '../../../../shared/ztc-cards/ztc-card-types'
import { formatUiAutomationSchedule } from '../automations/details/automation-schedule-label'
import { listAutomationsForTarget } from '../automations/hosts/automation-host-client'
import { botItemStatusName } from '../bots/items/bot-item-status-name'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

type TaskRow = { botId: string; botName: string; item: BotItem }

const LIVE_TASKS_FETCH_CONCURRENCY = 8

export function ZtcLiveTasksBlock({
  botId,
  hostId,
  limit = 6,
  onSelectDrillDown
}: {
  botId?: string
  hostId?: ExecutionHostId
  limit?: number
  onSelectDrillDown?: (drillDown: ZtcDrillDown) => void
}): React.JSX.Element {
  const t = useTranslate()
  const bots = useBots(true)
  const [rows, setRows] = useState<TaskRow[]>([])
  const [showAll, setShowAll] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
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
    const scopedBots = hostId ? bots.filter((b) => b.hostId === hostId) : bots
    const targetBots = botId ? scopedBots.filter((b) => b.id === botId) : scopedBots
    if (targetBots.length === 0) {
      if (mountedRef.current && seq === seqRef.current) {
        setRows([])
        setError(null)
        setLoading(false)
      }
      return
    }
    await runWithFinally(
      async () => {
        let failedCount = 0
        let firstError: string | null = null
        const lists: TaskRow[][] = []
        for (let i = 0; i < targetBots.length; i += LIVE_TASKS_FETCH_CONCURRENCY) {
          const chunk = targetBots.slice(i, i + LIVE_TASKS_FETCH_CONCURRENCY)
          const batch = await Promise.all(
            chunk.map(async (bot) => {
              try {
                const res = await callRuntimeRpc<{ items: BotItem[] }>(
                  botTarget(bot),
                  'bots.items.owner.list',
                  {
                    botId: bot.id,
                    summary: true
                  }
                )
                return res.items.map((item) => ({ botId: bot.id, botName: bot.name, item }))
              } catch (err) {
                failedCount += 1
                if (firstError === null) {
                  firstError =
                    err instanceof Error
                      ? err.message
                      : t('ztc.cards.liveTasks.loadFailed', 'Failed to load bot tasks.')
                }
                return []
              }
            })
          )
          lists.push(...batch)
        }
        if (!mountedRef.current || seq !== seqRef.current) {
          return
        }
        const merged = lists
          .flat()
          .toSorted((a, b) => b.item.lastActivityAt - a.item.lastActivityAt)
        setRows(merged)
        setError(
          failedCount > 0 && merged.length === 0
            ? (firstError ?? t('ztc.cards.liveTasks.loadFailed', 'Failed to load bot tasks.'))
            : null
        )
      },
      () => {
        if (mountedRef.current && seq === seqRef.current) {
          setLoading(false)
        }
      }
    )
  }, [botId, bots, hostId, t])

  useEffect(() => {
    void refresh()
    return onBotsChanged(() => void refresh(), hostId, { kinds: ['items', 'bot'] })
  }, [hostId, refresh])

  if (loading) {
    return (
      <div className="text-xs text-muted-foreground">
        {t('ztc.cards.liveTasks.loading', 'Loading live bot tasks…')}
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
  if (rows.length === 0) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <CheckCircle2 className="size-3.5 shrink-0 text-status-success" />
        <span>{t('ztc.cards.liveTasks.empty', 'No open bot tasks right now.')}</span>
      </div>
    )
  }

  const visibleRows = showAll ? rows : rows.slice(0, limit)

  return (
    <div className="flex flex-col divide-y divide-border/60">
      {visibleRows.map(({ botId: ownerId, botName, item }) => (
        <button
          key={`${ownerId}-${item.uid}`}
          type="button"
          onClick={() =>
            onSelectDrillDown?.({
              title: item.title,
              subtitle: `${botName} · #${item.number} · ${botItemStatusName(item.status, t)}`,
              markdown:
                item.description ||
                t('ztc.cards.liveTasks.statusLabel', 'Status: **{{status}}**', {
                  status: botItemStatusName(item.status, t)
                }),
              links: [
                {
                  label: t('ztc.cards.liveTasks.openBot', 'Open {{name}}', { name: botName }),
                  kind: 'bot_item',
                  target: `${ownerId}:${item.uid}`
                }
              ]
            })
          }
          className="flex items-center justify-between gap-2 rounded-sm py-1.5 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div className="flex min-w-0 items-center gap-2">
            <CircleDot
              aria-hidden
              className={
                item.status === 'needs_you'
                  ? 'size-3.5 shrink-0 text-status-warning-text'
                  : 'size-3.5 shrink-0 text-primary'
              }
            />
            <span className="truncate text-xs text-foreground">{item.title}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {!botId ? (
              <Badge variant="referenceLabel" className="max-w-28">
                <span className="truncate">{botName}</span>
              </Badge>
            ) : null}
            <Badge variant={item.status === 'needs_you' ? 'warning' : 'secondary'}>
              {botItemStatusName(item.status, t)}
            </Badge>
          </div>
        </button>
      ))}
      {rows.length > limit ? (
        <div className="flex items-center justify-between pt-2 text-2xs text-muted-foreground">
          <span className="tabular-nums">
            {t('ztc.cards.liveTasks.showingCount', 'Showing {{shown}} of {{total}}', {
              shown: visibleRows.length,
              total: rows.length
            })}
          </span>
          <Button type="button" size="xs" variant="ghost" onClick={() => setShowAll((v) => !v)}>
            {showAll
              ? t('ztc.cards.liveTasks.showLess', 'Show less')
              : t('ztc.cards.liveTasks.showAll', 'Show all')}
          </Button>
        </div>
      ) : null}
    </div>
  )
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
          const list = await listAutomationsForTarget(target ?? ownBotHost().target)
          if (!mountedRef.current || seq !== seqRef.current) {
            return
          }
          const filtered = botId ? list.filter((entry) => entry.bot?.botId === botId) : list
          setAutomations(filtered.slice(0, limit))
          setError(null)
        } catch (err) {
          if (!mountedRef.current || seq !== seqRef.current) {
            return
          }
          setAutomations([])
          setError(
            err instanceof Error
              ? err.message
              : t('ztc.cards.liveRoutines.loadFailed', 'Failed to load routines.')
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

  const triggerNow = async (id: string, name: string) => {
    setRunningId(id)
    await runWithFinally(
      async () => {
        try {
          await callRuntimeRpc(target ?? ownBotHost().target, 'automation.runNow', { id })
          toast.success(t('ztc.cards.liveRoutines.started', 'Started "{{name}}"', { name }))
        } catch (err) {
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
        {t('ztc.cards.liveRoutines.loading', 'Loading routines…')}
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
          {t('ztc.cards.liveRoutines.openAutomations', 'Open Automations')}
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-col divide-y divide-border/60">
      {automations.map((auto) => (
        <div key={auto.id} className="flex items-center justify-between gap-2 py-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <CalendarClock className="size-3.5 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-foreground">{auto.name}</div>
              <div className="truncate text-2xs text-muted-foreground">
                {auto.enabled
                  ? t('ztc.cards.liveRoutines.enabled', 'Enabled')
                  : t('ztc.cards.liveRoutines.paused', 'Paused')}
                {auto.rrule ? ` · ${formatUiAutomationSchedule(auto.rrule, t)}` : ''}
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
      ))}
    </div>
  )
}

export function ZtcLiveOverviewGrid({
  hostId,
  target,
  botId,
  onSelectTaskDrillDown
}: {
  hostId?: ExecutionHostId
  target?: ZtcCardsRuntimeTarget
  botId?: string
  onSelectTaskDrillDown: (drillDown: ZtcDrillDown) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="grid grid-cols-1 gap-3 @[44rem]/rail-page:grid-cols-2">
      <Card size="sm" className="min-w-0 overflow-hidden">
        <CardHeader>
          <CardTitle>{t('ztc.commandCenter.liveTasksTitle', 'Live Bot Tasks')}</CardTitle>
        </CardHeader>
        <CardContent>
          <ZtcLiveTasksBlock
            hostId={hostId}
            botId={botId}
            limit={6}
            onSelectDrillDown={onSelectTaskDrillDown}
          />
        </CardContent>
      </Card>

      <Card size="sm" className="min-w-0 overflow-hidden">
        <CardHeader>
          <CardTitle>
            {t('ztc.commandCenter.liveRoutinesTitle', 'Live Routines & Automations')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ZtcLiveRoutinesBlock hostId={hostId} target={target} botId={botId} limit={6} />
        </CardContent>
      </Card>
    </div>
  )
}

// Everything that runs by itself besides scheduled tasks, read from the places that own it.
import { useCallback, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { usePelagoPipelinesData } from '@/components/pelago-pipelines/pelago-pipelines-client'
import { briefingChannelName } from '@/components/ztc-dashboard/pelago-briefing-channels'
import { useZtcEventsData } from '@/components/ztc-events/ztc-events-client'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  briefingRows,
  ruleRows,
  workflowRows,
  type AutomaticWorkRow,
  type BriefingOverview
} from './automatic-work-rows'
import { openEventRule, openWorkflow } from './automatic-work-requests'
import { switchAutomaticWork } from './automatic-work-switch'
import { useAutomaticSettings, type AutomaticSettings } from './use-automatic-settings'

export type AutomaticWork = {
  workflows: readonly AutomaticWorkRow[]
  rules: readonly AutomaticWorkRow[]
  briefings: readonly AutomaticWorkRow[]
  settings: AutomaticSettings & { refresh: () => Promise<void> }
  savingId: string | null
  setOn: (row: AutomaticWorkRow, on: boolean) => void
  open: (row: AutomaticWorkRow) => void
  briefingOpen: boolean
  setBriefingOpen: (open: boolean) => void
  refresh: () => void
}

/** What the page lists besides scheduled tasks; a briefing counts once it is on. */
export function automaticWorkCount(work: AutomaticWork): number {
  return (
    work.workflows.length + work.rules.length + work.briefings.filter((row) => row.on).length
  )
}

function briefingOverview(
  { briefing, channels }: AutomaticSettings,
  nameOf: (id: AutomaticSettings['channels'][number]['id']) => string
): BriefingOverview | null {
  if (!briefing) {
    return null
  }
  const { schedule, state } = briefing
  return {
    daily: {
      on: schedule.dailyEnabled,
      time: schedule.dailyTime,
      lastAt: state.lastDailyRunAt,
      lastFailed: state.lastDailyOutcome === 'error'
    },
    weekly: {
      on: schedule.weeklyEnabled,
      day: schedule.weeklyDay,
      time: schedule.weeklyTime,
      lastAt: state.lastWeeklyRunAt,
      lastFailed: state.lastWeeklyOutcome === 'error'
    },
    channels: channels
      .filter((channel) => channel.on)
      .map((channel) => ({ name: nameOf(channel.id), time: channel.time }))
  }
}

export function useAutomaticWork(now: number): AutomaticWork {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const bots = useBots()
  const pipelines = usePelagoPipelinesData()
  const events = useZtcEventsData()
  const settings = useAutomaticSettings()
  const [savingId, setSavingId] = useState<string | null>(null)
  const [briefingOpen, setBriefingOpen] = useState(false)

  const rows = useMemo(() => {
    const words = { t, intlLocale }
    const overview = briefingOverview(settings, (id) => briefingChannelName(id, t))
    return {
      workflows: workflowRows(
        { pipelines: pipelines.pipelines, runs: pipelines.runs, rules: events.rules, bots, now },
        words
      ),
      rules: ruleRows({ rules: events.rules, bots, lastRuns: events.lastRuns }, words),
      briefings: overview ? briefingRows(overview, now, words) : []
    }
  }, [bots, events.lastRuns, events.rules, intlLocale, now, pipelines.pipelines, pipelines.runs, settings, t])

  const refreshPipelines = pipelines.refresh
  const refreshEvents = events.refresh
  const refreshSettings = settings.refresh
  const refresh = useCallback(() => {
    void refreshPipelines()
    void refreshEvents()
    void refreshSettings()
  }, [refreshEvents, refreshPipelines, refreshSettings])

  const save = (work: () => Promise<void>, id: string): void => {
    setSavingId(id)
    void runWithFinally(
      () =>
        work().catch((error: unknown) => {
          toast.error(
            error instanceof Error
              ? error.message
              : t('pelago.automatic.saveFailed', 'This could not be changed.')
          )
        }),
      () => {
        setSavingId(null)
        refresh()
      }
    )
  }

  const setOn = (row: AutomaticWorkRow, on: boolean): void => {
    const { briefing, channels } = settings
    save(async () => {
      const undo = await switchAutomaticWork(
        row,
        on,
        briefing ? { schedule: briefing.schedule, channels } : null
      )
      if (undo) {
        toast.success(
          t('pelago.automatic.briefingOffEverywhere', 'The daily briefing is off, also in your chat apps.'),
          {
            action: {
              label: t('pelago.automatic.undo', 'Undo'),
              onClick: () => save(undo, row.id)
            }
          }
        )
      }
    }, row.id)
  }

  const open = (row: AutomaticWorkRow): void => {
    if (row.kind === 'workflow') {
      openWorkflow(row.id)
    } else if (row.kind === 'rule') {
      openEventRule(row.id)
    } else {
      setBriefingOpen(true)
    }
  }

  return { ...rows, settings, savingId, setOn, open, briefingOpen, setBriefingOpen, refresh }
}

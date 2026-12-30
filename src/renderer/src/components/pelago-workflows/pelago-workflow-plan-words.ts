// The words of a workflow plan: when it runs and what an employee works with.
import {
  FileText,
  FolderOpen,
  Globe,
  MousePointerClick,
  PenLine,
  Terminal,
  type LucideIcon
} from 'lucide-react'
import { cronInWords } from '@/components/automations/overview/automatic-work-rows'
import { formatUiScheduleTime } from '@/components/automations/details/automation-schedule-label'
import type { Translate } from '@/i18n/use-translate'
import { getUiWeekdayNames } from '@/i18n/weekday-names'
import {
  computeNextPipelineCronRun,
  parsePipelineCron
} from '../../../../shared/ztc-bots/pelago-pipeline-cron'
import type {
  PelagoWorkflowPlan,
  PelagoWorkflowTool
} from '../../../../shared/ztc-bots/pelago-workflow-plan'

export type WorkflowWords = { t: Translate; intlLocale: string }

/** More times a day than this reads as a list of numbers, not as a rhythm. */
const MAX_SPOKEN_TIMES = 6
const WORKDAYS = '1,2,3,4,5'

function parsed(cron: string): ReturnType<typeof parsePipelineCron> | null {
  try {
    return parsePipelineCron(cron)
  } catch {
    return null
  }
}

const inOrder = (values: ReadonlySet<number>): number[] => [...values].toSorted((a, b) => a - b)

/** Days and times somebody would say aloud; null when the rhythm has no such sentence. */
function spokenTimes(cron: string, { t, intlLocale }: WorkflowWords): string | null {
  const times = parsed(cron)
  if (!times || times.minutes.size !== 1 || times.months.size !== 12) {
    return null
  }
  const minute = inOrder(times.minutes)[0] ?? 0
  const everyDay = times.domWildcard && times.dowWildcard
  if (times.hours.size === 24 && everyDay) {
    return minute === 0
      ? t('pelago.workflows.when.hourly', 'Every hour, on the hour')
      : t('pelago.workflows.when.hourlyAt', 'Every hour, {{minute}} minutes past', { minute })
  }
  if (times.hours.size > MAX_SPOKEN_TIMES || (!times.domWildcard && !times.dowWildcard)) {
    return null
  }
  const list = (words: string[]): string =>
    new Intl.ListFormat(intlLocale, { type: 'conjunction' }).format(words)
  const clock = list(
    inOrder(times.hours).map((hour) => formatUiScheduleTime(hour, minute, intlLocale))
  )
  if (everyDay) {
    return t('pelago.workflows.when.daily', 'Every day at {{times}}', { times: clock })
  }
  if (!times.domWildcard) {
    return t('pelago.workflows.when.monthly', 'On day {{days}} of every month at {{times}}', {
      days: list(inOrder(times.daysOfMonth).map(String)),
      times: clock
    })
  }
  const weekdays = inOrder(times.daysOfWeek)
  if (weekdays.join(',') === WORKDAYS) {
    return t('pelago.workflows.when.workdays', 'Every workday at {{times}}', { times: clock })
  }
  const names = getUiWeekdayNames(intlLocale)
  return t('pelago.workflows.when.weekly', 'Every {{days}} at {{times}}', {
    days: list(weekdays.map((value) => names[value] ?? '')),
    times: clock
  })
}

function nextTime(
  schedule: NonNullable<PelagoWorkflowPlan['schedule']>,
  intlLocale: string
): string | null {
  try {
    const at = computeNextPipelineCronRun(schedule.cron, Date.now(), schedule.timezone)
    return at === null
      ? null
      : new Date(at).toLocaleString(intlLocale, {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit'
        })
  } catch {
    return null
  }
}

/** When it runs, never as a time expression; "only when you start it" without a schedule. */
export function workflowWhenWords(
  schedule: PelagoWorkflowPlan['schedule'],
  words: WorkflowWords
): string {
  const { t, intlLocale } = words
  if (!schedule) {
    return t('pelago.workflows.when.byHand', 'Only when you start it yourself')
  }
  const spoken = spokenTimes(schedule.cron, words)
  const next = spoken ? null : nextTime(schedule, intlLocale)
  const when =
    spoken ??
    (next
      ? t('pelago.workflows.when.next', '{{when}}, next: {{time}}', {
          when: cronInWords(schedule.cron, words),
          time: next
        })
      : cronInWords(schedule.cron, words))
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone
  return schedule.timezone && schedule.timezone !== here
    ? t('pelago.workflows.when.zone', '{{when}} (time in {{zone}})', {
        when,
        zone: schedule.timezone
      })
    : when
}

const TOOL_ICONS: Record<PelagoWorkflowTool, LucideIcon> = {
  web: Globe,
  browser: MousePointerClick,
  files: FolderOpen,
  documents: FileText,
  programs: Terminal,
  none: PenLine
}

export function workflowToolWords(tool: PelagoWorkflowTool, t: Translate): string {
  switch (tool) {
    case 'web':
      return t('pelago.workflows.tool.web', 'Look things up online')
    case 'browser':
      return t('pelago.workflows.tool.browser', 'Use web pages')
    case 'files':
      return t('pelago.workflows.tool.files', 'Read and save files')
    case 'documents':
      return t('pelago.workflows.tool.documents', 'Make Word / Excel / PPT')
    case 'programs':
      return t('pelago.workflows.tool.programs', 'Run programs')
    case 'none':
      return t('pelago.workflows.tool.none', 'Writing only')
  }
}

export function workflowToolIcon(tool: PelagoWorkflowTool): LucideIcon {
  return TOOL_ICONS[tool]
}

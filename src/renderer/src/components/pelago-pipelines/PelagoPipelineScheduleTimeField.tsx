// How often and at what time a workflow runs, chosen without writing a time expression.
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { getUiWeekdayNames } from '@/i18n/weekday-names'
import { describeAutomationSchedule } from '../../../../shared/automations/scheduling/automation-schedules'
import { expandPipelineCron } from '../../../../shared/ztc-bots/pelago-pipeline-cron'

export type WorkflowRhythm = 'hourly' | 'daily' | 'weekdays' | 'weekly'

export type WorkflowTime = { rhythm: WorkflowRhythm; hour: number; minute: number; day: number }

/** Null for times written by hand that this choice cannot show. */
export function readWorkflowTime(cron: string): WorkflowTime | null {
  const schedule = describeAutomationSchedule(expandPipelineCron(cron))
  switch (schedule.kind) {
    case 'hourly':
      return { rhythm: 'hourly', hour: 9, minute: schedule.minute, day: 1 }
    case 'daily':
    case 'weekdays':
      return { rhythm: schedule.kind, hour: schedule.hour, minute: schedule.minute, day: 1 }
    case 'weekly':
      return {
        rhythm: 'weekly',
        hour: schedule.hour,
        minute: schedule.minute,
        day: schedule.dayOfWeek
      }
    default:
      return null
  }
}

export function writeWorkflowTime({ rhythm, hour, minute, day }: WorkflowTime): string {
  switch (rhythm) {
    case 'hourly':
      return `${minute} * * * *`
    case 'daily':
      return `${minute} ${hour} * * *`
    case 'weekdays':
      return `${minute} ${hour} * * 1-5`
    case 'weekly':
      return `${minute} ${hour} * * ${day}`
  }
}

const RHYTHMS: readonly { value: WorkflowRhythm; key: string; fallback: string }[] = [
  { value: 'daily', key: 'pelago.pipelines.everyDay', fallback: 'Every day' },
  { value: 'weekdays', key: 'pelago.pipelines.everyWeekday', fallback: 'Monday to Friday' },
  { value: 'weekly', key: 'pelago.pipelines.everyWeek', fallback: 'Once a week' },
  { value: 'hourly', key: 'pelago.pipelines.everyHour', fallback: 'Every hour' }
]

const twoDigits = (value: number): string => String(value).padStart(2, '0')

export function PelagoPipelineScheduleTimeField({
  cron,
  onChange
}: {
  cron: string
  onChange: (cron: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const time = readWorkflowTime(cron)
  const current: WorkflowTime = time ?? { rhythm: 'daily', hour: 9, minute: 0, day: 1 }
  const change = (patch: Partial<WorkflowTime>): void =>
    onChange(writeWorkflowTime({ ...current, ...patch }))
  const rhythmLabel = t('pelago.pipelines.howOften', 'How often')
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={time?.rhythm}
        onValueChange={(value) => {
          const next = RHYTHMS.find((rhythm) => rhythm.value === value)
          if (next) {
            change({ rhythm: next.value })
          }
        }}
      >
        <SelectTrigger size="sm" density="compact" className="w-40" aria-label={rhythmLabel}>
          <SelectValue placeholder={t('pelago.automatic.customTimes', 'At times you set')} />
        </SelectTrigger>
        <SelectContent>
          {RHYTHMS.map((rhythm) => (
            <SelectItem key={rhythm.value} value={rhythm.value}>
              {t(rhythm.key, rhythm.fallback)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {time?.rhythm === 'weekly' ? (
        <Select value={String(time.day)} onValueChange={(value) => change({ day: Number(value) })}>
          <SelectTrigger
            size="sm"
            density="compact"
            className="w-32"
            aria-label={t('pelago.pipelines.whichDay', 'Day')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[1, 2, 3, 4, 5, 6, 0].map((day) => (
              <SelectItem key={day} value={String(day)}>
                {getUiWeekdayNames(intlLocale)[day]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      {time && time.rhythm !== 'hourly' ? (
        <Input
          type="time"
          variant="code"
          density="compact"
          className="w-32"
          aria-label={t('pelago.digest.schedule.timeLabel', 'Time')}
          value={`${twoDigits(time.hour)}:${twoDigits(time.minute)}`}
          onChange={(event) => {
            const [hour, minute] = event.target.value.split(':').map(Number)
            if (Number.isInteger(hour) && Number.isInteger(minute)) {
              change({ hour, minute })
            }
          }}
        />
      ) : null}
    </div>
  )
}

// Editable extra time entry row inside AutomationSchedulePicker for multi-time scheduled tasks.
import React from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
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
import type { AutomationSchedulePreset } from '../../../../../shared/automations/automation-definition'
import { buildAutomationCronSchedule } from '../../../../../shared/automations/scheduling/automation-schedule-occurrences'
import { isValidAutomationSchedule } from '../../../../../shared/automations/scheduling/automation-schedule-parsing'
import { AutomationTimeField, parseAutomationTime } from './AutomationTimeField'
import {
  AUTOMATION_SCHEDULE_PRESET_OPTIONS,
  getAutomationSchedulePresetLabel
} from './AutomationSchedulePicker'

const WEEKDAY_VALUES = ['0', '1', '2', '3', '4', '5', '6'] as const

export type AutomationScheduleEntryDraft = {
  preset: AutomationSchedulePreset
  time: string
  dayOfWeek: string
  customSchedule: string
}

export function AutomationScheduleEntryRow({
  entry,
  index,
  onChange,
  onRemove
}: {
  entry: AutomationScheduleEntryDraft
  index: number
  onChange: (next: AutomationScheduleEntryDraft) => void
  onRemove: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const weekdayNames = getUiWeekdayNames(intlLocale)
  const customInvalid =
    entry.preset === 'custom' &&
    entry.customSchedule.trim().length > 0 &&
    !isValidAutomationSchedule(entry.customSchedule.trim())

  return (
    <div
      data-testid={`automation-schedule-extra-row-${index}`}
      className="flex flex-col gap-2 rounded-md border border-border/50 bg-muted/20 p-2.5"
    >
      <div className="flex items-center gap-2">
        <Select
          value={entry.preset}
          onValueChange={(value) => {
            const preset = value as AutomationSchedulePreset
            const { hour, minute } = parseAutomationTime(entry.time)
            const nextCustom =
              preset === 'custom' && !entry.customSchedule.trim() && entry.preset !== 'custom'
                ? buildAutomationCronSchedule({
                    preset: entry.preset,
                    hour,
                    minute,
                    dayOfWeek: Number(entry.dayOfWeek)
                  })
                : entry.customSchedule
            onChange({ ...entry, preset, customSchedule: nextCustom })
          }}
        >
          <SelectTrigger
            aria-label={t(
              'auto.components.automations.AutomationSchedulePicker.233b8c94b6',
              'Cadence'
            )}
            className="min-w-0 flex-1"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {AUTOMATION_SCHEDULE_PRESET_OPTIONS.map(([value, fallbackLabel, labelKey]) => (
              <SelectItem key={value} value={value}>
                {getAutomationSchedulePresetLabel([value, fallbackLabel, labelKey], t)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-sm"
          data-testid={`automation-schedule-remove-extra-${index}`}
          aria-label={t('automations.multiSchedule.removeTime', 'Remove time')}
          onClick={onRemove}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>
      {entry.preset === 'custom' ? (
        <Input
          variant="code"
          value={entry.customSchedule}
          aria-invalid={customInvalid}
          placeholder="30 9 * * *"
          onChange={(event) => onChange({ ...entry, customSchedule: event.target.value })}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {entry.preset === 'weekly' ? (
            <Select
              value={entry.dayOfWeek}
              onValueChange={(dayOfWeek) => onChange({ ...entry, dayOfWeek })}
            >
              <SelectTrigger className="min-w-[7rem] flex-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                {WEEKDAY_VALUES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {weekdayNames[Number(value)]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <AutomationTimeField
            time={entry.time}
            mode={entry.preset === 'hourly' ? 'minute' : 'time'}
            onTimeChange={(time) => onChange({ ...entry, time })}
          />
        </div>
      )}
    </div>
  )
}

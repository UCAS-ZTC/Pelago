import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type { AutomationSchedulePreset } from '../../../../../shared/automations/automation-definition'
import { MAX_AUTOMATION_SCHEDULE_RULES } from '../../../../../shared/automations/scheduling/automation-schedule-multi'
import { buildAutomationCronSchedule } from '../../../../../shared/automations/scheduling/automation-schedule-occurrences'
import { isValidAutomationSchedule } from '../../../../../shared/automations/scheduling/automation-schedule-parsing'
import type { AutomationDraft } from './AutomationEditorDialog'
import { AutomationCustomCronPanel } from './AutomationCustomCronPanel'
import {
  AutomationScheduleEntryRow,
  type AutomationScheduleEntryDraft
} from './AutomationScheduleEntryRow'
import { acceptsAutomationDraftSchedule } from '../../../../../shared/automations/scheduling/automation-schedule-input-gate'
import { AutomationTimeField, parseAutomationTime } from './AutomationTimeField'
import { Field } from '../automation-page-parts'
import { translate } from '@/i18n/i18n'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { getUiWeekdayNames } from '@/i18n/weekday-names'

const FIELD_CONTROL_CLASS = 'border-input bg-input/30 shadow-xs dark:bg-input/30'
const AUTOMATION_WEEKDAY_VALUES = ['0', '1', '2', '3', '4', '5', '6'] as const

export const AUTOMATION_SCHEDULE_PRESET_OPTIONS = [
  ['hourly', 'Hourly', 'auto.components.automations.AutomationSchedulePicker.55b2ef82a4'],
  ['daily', 'Daily', 'auto.components.automations.AutomationSchedulePicker.f0202f3a89'],
  ['weekdays', 'Weekdays', 'auto.components.automations.AutomationSchedulePicker.57e83307d0'],
  ['weekly', 'Weekly', 'auto.components.automations.AutomationSchedulePicker.837d902bba'],
  ['custom', 'Custom cron', 'auto.components.automations.AutomationSchedulePicker.ddba78647e']
] as const satisfies readonly (readonly [AutomationSchedulePreset, string, string])[]

export function getAutomationSchedulePresetLabel(
  [, fallbackLabel, labelKey]: readonly [AutomationSchedulePreset, string, string],
  t: Translate = translate
): string {
  return t(labelKey, fallbackLabel)
}

function buildCustomScheduleSeed(draft: AutomationDraft): string {
  const existing = draft.customSchedule.trim()
  if (existing) {
    return draft.customSchedule
  }
  if (draft.preset === 'custom') {
    return ''
  }
  const { hour, minute } = parseAutomationTime(draft.time)
  return buildAutomationCronSchedule({
    preset: draft.preset,
    hour,
    minute,
    dayOfWeek: Number(draft.dayOfWeek)
  })
}

export function getSchedulePresetDraft(
  current: AutomationDraft,
  preset: AutomationSchedulePreset
): Pick<AutomationDraft, 'preset' | 'customSchedule' | 'scheduleWarning'> {
  return {
    preset,
    customSchedule: preset === 'custom' ? buildCustomScheduleSeed(current) : current.customSchedule,
    scheduleWarning: null
  }
}

// A bot's When menu: no schedule (when it has events), or set up events in its chat.
const NO_SCHEDULE = 'none'
const ON_EVENTS = 'events'

export function AutomationSchedulePicker({
  draft,
  validateAdvancedSchedule = isValidAutomationSchedule,
  onDraftChange,
  onSetUpEvents
}: {
  draft: AutomationDraft
  validateAdvancedSchedule?: (schedule: string) => boolean
  onDraftChange: (updater: (current: AutomationDraft) => AutomationDraft) => void
  /** Present for a bot: its events are set up by chatting with it. */
  onSetUpEvents?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const customSchedule = draft.customSchedule.trim()
  const hasEvents = Boolean(draft.savedBotAutomation?.on.length)
  const weekdayNames = getUiWeekdayNames(intlLocale)
  // Match save validation: an untouched legacy cadence is not new input and must not show a strict-validation error.
  const acceptsSchedule = (schedule: string): boolean =>
    acceptsAutomationDraftSchedule({
      customSchedule: schedule,
      savedRrule: draft.savedSchedule,
      validate: validateAdvancedSchedule
    })
  const customScheduleInvalid =
    draft.preset === 'custom' && customSchedule.length > 0 && !acceptsSchedule(customSchedule)

  const setTime = (time: string): void => {
    onDraftChange((current) => ({
      ...current,
      time,
      scheduleWarning: null
    }))
  }
  const extraEntries = draft.extraScheduleEntries ?? []
  const totalScheduleCount = 1 + extraEntries.length
  const canAddAnother = !draft.eventsOnly && totalScheduleCount < MAX_AUTOMATION_SCHEDULE_RULES

  const addAnotherTime = (): void => {
    if (!canAddAnother) {
      return
    }
    const seedPreset: AutomationSchedulePreset =
      draft.preset === 'custom' ? 'daily' : draft.preset
    const lastTime = extraEntries.at(-1)?.time ?? draft.time
    const parsed = parseAutomationTime(lastTime)
    const nextHour = (parsed.hour + 3) % 24
    const nextTime = `${String(nextHour).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')}`
    const nextEntry: AutomationScheduleEntryDraft = {
      preset: seedPreset,
      time: nextTime,
      dayOfWeek: draft.dayOfWeek,
      customSchedule: ''
    }
    onDraftChange((current) => ({
      ...current,
      extraScheduleEntries: [...(current.extraScheduleEntries ?? []), nextEntry],
      scheduleWarning: null
    }))
  }

  const removePrimaryRow = (): void => {
    if (extraEntries.length === 0) {
      return
    }
    onDraftChange((current) => {
      const [first, ...rest] = current.extraScheduleEntries ?? []
      if (!first) {
        return current
      }
      return {
        ...current,
        preset: first.preset,
        time: first.time,
        dayOfWeek: first.dayOfWeek,
        customSchedule: first.customSchedule,
        extraScheduleEntries: rest,
        scheduleWarning: null
      }
    })
  }

  const updateExtraEntry = (index: number, next: AutomationScheduleEntryDraft): void => {
    onDraftChange((current) => {
      const list = [...(current.extraScheduleEntries ?? [])]
      list[index] = next
      return { ...current, extraScheduleEntries: list, scheduleWarning: null }
    })
  }

  const removeExtraEntry = (index: number): void => {
    onDraftChange((current) => ({
      ...current,
      extraScheduleEntries: (current.extraScheduleEntries ?? []).filter((_, i) => i !== index),
      scheduleWarning: null
    }))
  }

  return (
    <div className="grid gap-3">
      <div className="flex items-center gap-2">
      <Select
        value={draft.eventsOnly ? NO_SCHEDULE : draft.preset}
        onValueChange={(value) => {
          if (value === ON_EVENTS) {
            onSetUpEvents?.()
            return
          }
          const preset = AUTOMATION_SCHEDULE_PRESET_OPTIONS.find(
            ([option]) => option === value
          )?.[0]
          onDraftChange((current) =>
            preset
              ? { ...current, eventsOnly: false, ...getSchedulePresetDraft(current, preset) }
              : { ...current, eventsOnly: true, extraScheduleEntries: [], scheduleWarning: null }
          )
        }}
      >
        <SelectTrigger
          aria-label={t(
            'auto.components.automations.AutomationSchedulePicker.233b8c94b6',
            'Cadence'
          )}
          className={cn('w-full min-w-0 flex-1', FIELD_CONTROL_CLASS)}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          {AUTOMATION_SCHEDULE_PRESET_OPTIONS.map(([value, fallbackLabel, labelKey]) => (
            <SelectItem key={value} value={value}>
              {getAutomationSchedulePresetLabel([value, fallbackLabel, labelKey], t)}
            </SelectItem>
          ))}
          {/* Saved without a schedule and with every event removed, it runs on nothing. */}
          {hasEvents || draft.eventsOnly ? (
            <SelectItem value={NO_SCHEDULE}>
              {hasEvents
                ? t('automations.botTarget.noSchedule', 'Only on events')
                : t('automations.botTarget.never', 'Never')}
            </SelectItem>
          ) : null}
          {onSetUpEvents ? (
            <SelectItem value={ON_EVENTS}>
              {t('automations.botTarget.onEvents', 'When something happens…')}
            </SelectItem>
          ) : null}
        </SelectContent>
      </Select>
      {!draft.eventsOnly && extraEntries.length > 0 ? (
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-sm"
          data-testid="automation-schedule-remove-primary"
          aria-label={t('automations.multiSchedule.removeTime', 'Remove time')}
          onClick={removePrimaryRow}
        >
          <Trash2 className="size-3.5" />
        </Button>
      ) : null}
      </div>
      {draft.eventsOnly ? null : draft.preset === 'custom' ? (
        <AutomationCustomCronPanel
          draft={draft}
          customScheduleInvalid={customScheduleInvalid}
          validateAdvancedSchedule={acceptsSchedule}
          onDraftChange={onDraftChange}
        />
      ) : (
        <>
          {draft.preset === 'weekly' ? (
            <Field
              label={t('auto.components.automations.AutomationSchedulePicker.6b914c5fbb', 'Day')}
            >
              <Select
                value={draft.dayOfWeek}
                onValueChange={(dayOfWeek) =>
                  onDraftChange((current) => ({ ...current, dayOfWeek, scheduleWarning: null }))
                }
              >
                <SelectTrigger className={cn('w-full min-w-0', FIELD_CONTROL_CLASS)}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {AUTOMATION_WEEKDAY_VALUES.map((value) => (
                    <SelectItem key={value} value={value}>
                      {weekdayNames[Number(value)]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : null}
          {draft.preset === 'hourly' ? (
            <Field
              label={t('auto.components.automations.AutomationSchedulePicker.9e677335b0', 'Minute')}
            >
              <AutomationTimeField time={draft.time} mode="minute" onTimeChange={setTime} />
            </Field>
          ) : (
            <Field
              label={t('auto.components.automations.AutomationSchedulePicker.d90981f766', 'Time')}
            >
              <AutomationTimeField time={draft.time} mode="time" onTimeChange={setTime} />
            </Field>
          )}
        </>
      )}
      {!draft.eventsOnly && extraEntries.length > 0 ? (
        <div className="grid gap-2">
          {extraEntries.map((entry, index) => (
            <AutomationScheduleEntryRow
              key={index}
              index={index}
              entry={entry}
              onChange={(next) => updateExtraEntry(index, next)}
              onRemove={() => removeExtraEntry(index)}
            />
          ))}
        </div>
      ) : null}
      {!draft.eventsOnly ? (
        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="automation-schedule-add-time"
            disabled={!canAddAnother}
            onClick={addAnotherTime}
          >
            <Plus className="size-3.5" />
            {t('automations.multiSchedule.addAnotherTime', 'Add another time')}
          </Button>
          {!canAddAnother ? (
            <span className="text-xs text-muted-foreground">
              {t('automations.multiSchedule.maxReached', 'Up to {{max}} times per task.', {
                max: MAX_AUTOMATION_SCHEDULE_RULES
              })}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

// Metadata, cost/concurrency guardrails, and zero-idle Cron Schedule form with presets + Next 3 runs preview.
import { useMemo, useState } from 'react'
import { Clock, Globe } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { getIntlLocale } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { formatPelagoUiError } from '@/lib/pelago-user-error'
import { computeNextPipelineCronRun } from '../../../../shared/ztc-bots/pelago-pipeline-cron'
import {
  PelagoPipelineDefaultStateEditor,
  type PelagoDefaultStateEntry
} from './PelagoPipelineDefaultStateEditor'

const CRON_PRESETS: readonly { expr: string; labelKey: string; fallback: string }[] = [
  { expr: '@hourly', labelKey: 'pelago.pipelines.cronHourly', fallback: 'Hourly' },
  { expr: '@daily', labelKey: 'pelago.pipelines.cronDaily', fallback: 'Daily 09:00' },
  { expr: '@weekdays', labelKey: 'pelago.pipelines.cronWeekdays', fallback: 'Weekdays 09:00' },
  { expr: '@weekly', labelKey: 'pelago.pipelines.cronWeekly', fallback: 'Weekly Mon' }
]

function detectLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || ''
  } catch {
    return ''
  }
}

function formatPreviewTimestamp(ms: number, timezone: string): string {
  const locale = getIntlLocale()
  try {
    return new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      ...(timezone ? { timeZone: timezone } : {})
    }).format(new Date(ms))
  } catch {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(
      new Date(ms)
    )
  }
}

const CATCH_UP_OPTIONS: readonly { minutes: number; labelKey: string; fallback: string }[] = [
  { minutes: 0, labelKey: 'pelago.pipelines.catchUpOff', fallback: 'Off (skip missed)' },
  { minutes: 60, labelKey: 'pelago.pipelines.catchUp1h', fallback: '1h' },
  { minutes: 180, labelKey: 'pelago.pipelines.catchUp3h', fallback: '3h' },
  { minutes: 720, labelKey: 'pelago.pipelines.catchUp12h', fallback: '12h' }
]

function formatCronScheduleError(err: unknown, t: Translate): string {
  const raw = err instanceof Error ? err.message : String(err)
  const lower = raw.toLowerCase()
  if (lower.includes('iana timezone') || lower.includes('timezone identifier is too long')) {
    return t(
      'pelago.pipelines.cronInvalidTimezone',
      'Invalid IANA timezone (e.g. Asia/Shanghai or UTC).'
    )
  }
  if (lower.includes('must have 5 fields')) {
    return t(
      'pelago.pipelines.cronInvalidFields',
      'Cron expression must have 5 fields (minute hour day month weekday) or a preset alias such as @daily.'
    )
  }
  if (lower.includes('month/day combination never occurs')) {
    return t(
      'pelago.pipelines.cronUnreachableDate',
      'Cron month/day combination never occurs on the calendar.'
    )
  }
  if (lower.includes('1–128 characters') || lower.includes('1-128 characters')) {
    return t(
      'pelago.pipelines.cronInvalidLength',
      'Cron expression must be between 1 and 128 characters.'
    )
  }
  if (lower.includes('cron')) {
    return t(
      'pelago.pipelines.cronInvalidSyntax',
      'Invalid cron syntax. Use 5 standard fields (e.g. 0 9 * * 1-5) or @daily / @weekdays.'
    )
  }
  return formatPelagoUiError(err, t)
}

export function PelagoPipelineComposerMeta({
  name,
  description,
  maxTotalCostUsd,
  maxConcurrentRuns,
  scheduleEnabled,
  scheduleCron,
  scheduleTimezone,
  scheduleCatchUpMinutes,
  scheduleSkipIfRunning,
  scheduleInputEntries,
  suggestedInputKeys,
  onName,
  onDescription,
  onMaxTotalCostUsd,
  onMaxConcurrentRuns,
  onScheduleEnabled,
  onScheduleCron,
  onScheduleTimezone,
  onScheduleCatchUpMinutes,
  onScheduleSkipIfRunning,
  onScheduleInputEntries
}: {
  name: string
  description: string
  maxTotalCostUsd: string
  maxConcurrentRuns: string
  scheduleEnabled: boolean
  scheduleCron: string
  scheduleTimezone: string
  scheduleCatchUpMinutes: number
  scheduleSkipIfRunning: boolean
  scheduleInputEntries: readonly PelagoDefaultStateEntry[]
  suggestedInputKeys: readonly string[]
  onName: (v: string) => void
  onDescription: (v: string) => void
  onMaxTotalCostUsd: (v: string) => void
  onMaxConcurrentRuns: (v: string) => void
  onScheduleEnabled: (v: boolean) => void
  onScheduleCron: (v: string) => void
  onScheduleTimezone: (v: string) => void
  onScheduleCatchUpMinutes: (v: number) => void
  onScheduleSkipIfRunning: (v: boolean) => void
  onScheduleInputEntries: (v: PelagoDefaultStateEntry[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  const localTz = useMemo(() => detectLocalTimezone(), [])
  const [referenceNowMs] = useState(() => Date.now())

  const schedulePreview = useMemo(() => {
    if (!scheduleEnabled) {
      return null
    }
    const cron = scheduleCron.trim()
    const tz = scheduleTimezone.trim() || undefined
    if (!cron) {
      return {
        ok: false as const,
        error: t('pelago.pipelines.cronEmpty', 'Enter a cron expression.')
      }
    }
    try {
      const runs: number[] = []
      let cursor = referenceNowMs
      for (let i = 0; i < 3; i += 1) {
        const next = computeNextPipelineCronRun(cron, cursor, tz)
        if (next === null) {
          break
        }
        runs.push(next)
        cursor = next
      }
      if (runs.length === 0) {
        return {
          ok: false as const,
          error: t(
            'pelago.pipelines.cronNoMatch',
            'Cron expression never matches any calendar date within 4 years.'
          )
        }
      }
      return {
        ok: true as const,
        formatted: runs.map((ts) => formatPreviewTimestamp(ts, tz ?? ''))
      }
    } catch (err) {
      return {
        ok: false as const,
        error: formatCronScheduleError(err, t)
      }
    }
  }, [scheduleEnabled, scheduleCron, scheduleTimezone, referenceNowMs, t])

  return (
    <div className="grid grid-cols-1 gap-2 rounded-xl border bg-muted/20 p-3 @md:grid-cols-2">
      <label className="flex flex-col gap-1 @md:col-span-2">
        <span className="text-3xs font-medium text-muted-foreground">
          {t('pelago.pipelines.nameLabel', 'Pipeline Name')}
        </span>
        <Input
          density="compact"
          value={name}
          placeholder={t(
            'pelago.pipelines.namePlaceholder',
            'e.g. Daily Grounded Research Briefing'
          )}
          onChange={(e) => onName(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1 @md:col-span-2">
        <span className="text-3xs font-medium text-muted-foreground">
          {t('pelago.pipelines.descLabel', 'Description (optional)')}
        </span>
        <Input
          density="compact"
          value={description}
          placeholder={t(
            'pelago.pipelines.descPlaceholder',
            'What this SOP delivers and when to trigger it'
          )}
          onChange={(e) => onDescription(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-3xs font-medium text-muted-foreground">
          {t('pelago.pipelines.maxCostLabel', 'Max Cost Guardrail (USD)')}
        </span>
        <Input
          density="compact"
          type="number"
          min={0.001}
          max={500}
          step={0.25}
          value={maxTotalCostUsd}
          onChange={(e) => onMaxTotalCostUsd(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-3xs font-medium text-muted-foreground">
          {t('pelago.pipelines.maxConcLabel', 'Max Concurrent Runs')}
        </span>
        <Input
          density="compact"
          type="number"
          min={1}
          max={10}
          value={maxConcurrentRuns}
          onChange={(e) => onMaxConcurrentRuns(e.target.value)}
        />
      </label>
      <div className="flex flex-col gap-2 border-t border-border/60 pt-2 @md:col-span-2">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-2xs font-medium text-foreground">
            <Clock className="size-3 text-primary" aria-hidden />
            {t('pelago.pipelines.scheduleTitle', 'Cron Schedule (Zero-Idle)')}
          </span>
          <Switch
            checked={scheduleEnabled}
            onCheckedChange={onScheduleEnabled}
            aria-label={t('pelago.pipelines.scheduleTitle', 'Cron Schedule (Zero-Idle)')}
          />
        </div>
        {scheduleEnabled ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {CRON_PRESETS.map((preset) => (
                <Button
                  key={preset.expr}
                  type="button"
                  size="xs"
                  variant={scheduleCron.trim() === preset.expr ? 'secondary' : 'outline'}
                  onClick={() => onScheduleCron(preset.expr)}
                >
                  {t(preset.labelKey, preset.fallback)}
                </Button>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
              <Input
                variant="code"
                density="compact"
                value={scheduleCron}
                placeholder={t('pelago.pipelines.cronPlaceholder', '@daily or 0 9 * * 1-5')}
                onChange={(e) => onScheduleCron(e.target.value)}
              />
              <div className="flex items-center gap-1">
                <Input
                  variant="code"
                  density="compact"
                  className="flex-1"
                  value={scheduleTimezone}
                  placeholder={t(
                    'pelago.pipelines.scheduleTzPlaceholder',
                    'Timezone (optional, e.g. Asia/Shanghai)'
                  )}
                  onChange={(e) => onScheduleTimezone(e.target.value)}
                />
                {localTz ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    title={localTz}
                    onClick={() => onScheduleTimezone(localTz)}
                  >
                    <Globe className="size-3" aria-hidden />
                    {t('pelago.pipelines.useLocalTz', 'Local')}
                  </Button>
                ) : null}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-3xs font-medium text-muted-foreground">
                {t('pelago.pipelines.catchUpLabel', 'Run after a missed time:')}
              </span>
              {CATCH_UP_OPTIONS.map((opt) => (
                <Button
                  key={opt.minutes}
                  type="button"
                  size="xs"
                  variant={scheduleCatchUpMinutes === opt.minutes ? 'secondary' : 'outline'}
                  onClick={() => onScheduleCatchUpMinutes(opt.minutes)}
                >
                  {t(opt.labelKey, opt.fallback)}
                </Button>
              ))}
            </div>
            <label className="flex w-fit cursor-pointer items-center gap-2 text-3xs text-foreground">
              <Switch
                checked={scheduleSkipIfRunning}
                onCheckedChange={onScheduleSkipIfRunning}
                aria-label={t(
                  'pelago.pipelines.skipIfRunningLabel',
                  'Skip scheduled trigger if a run is already active'
                )}
              />
              <span>
                {t(
                  'pelago.pipelines.skipIfRunningLabel',
                  'Skip scheduled trigger if a run is already active (skipIfRunning)'
                )}
              </span>
            </label>
            <PelagoPipelineDefaultStateEditor
              entries={scheduleInputEntries}
              suggestedKeys={suggestedInputKeys}
              onChange={onScheduleInputEntries}
              titleLabel={t(
                'pelago.pipelines.scheduleInputTitle',
                'Scheduled Run Inputs ({{n}})',
                { n: scheduleInputEntries.filter((e) => e.key.trim()).length }
              )}
              addLabel={t('pelago.pipelines.addScheduleInput', 'Add Schedule Input')}
              emptyHint={t(
                'pelago.pipelines.scheduleInputEmpty',
                'Optional inputs injected only on Cron-triggered runs (overrides Default Runtime Inputs).'
              )}
            />
            {schedulePreview ? (
              schedulePreview.ok ? (
                <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border/60 bg-background px-2 py-1 text-3xs text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {t('pelago.pipelines.nextRunsPreview', 'Next 3 runs:')}
                  </span>
                  {schedulePreview.formatted.map((label, idx) => (
                    <span key={`${label}-${idx}`} className="font-mono tabular-nums">
                      {idx > 0 ? '· ' : ''}
                      {label}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-3xs text-destructive">{schedulePreview.error}</p>
              )
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}

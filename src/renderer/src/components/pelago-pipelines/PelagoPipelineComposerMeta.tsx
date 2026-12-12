// Metadata, cost/concurrency guardrails, and zero-idle Cron Schedule form section for PelagoPipelineComposerSheet.
import { Clock } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'

export function PelagoPipelineComposerMeta({
  name,
  description,
  maxTotalCostUsd,
  maxConcurrentRuns,
  scheduleEnabled,
  scheduleCron,
  scheduleTimezone,
  onName,
  onDescription,
  onMaxTotalCostUsd,
  onMaxConcurrentRuns,
  onScheduleEnabled,
  onScheduleCron,
  onScheduleTimezone
}: {
  name: string
  description: string
  maxTotalCostUsd: string
  maxConcurrentRuns: string
  scheduleEnabled: boolean
  scheduleCron: string
  scheduleTimezone: string
  onName: (v: string) => void
  onDescription: (v: string) => void
  onMaxTotalCostUsd: (v: string) => void
  onMaxConcurrentRuns: (v: string) => void
  onScheduleEnabled: (v: boolean) => void
  onScheduleCron: (v: string) => void
  onScheduleTimezone: (v: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="grid grid-cols-1 gap-2 rounded-xl border bg-muted/20 p-3 sm:grid-cols-2">
      <label className="flex flex-col gap-1 sm:col-span-2">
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
      <label className="flex flex-col gap-1 sm:col-span-2">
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
      <div className="flex flex-col gap-2 border-t border-border/60 pt-2 sm:col-span-2">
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
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Input
              variant="code"
              density="compact"
              value={scheduleCron}
              placeholder="@daily or 0 9 * * 1-5"
              onChange={(e) => onScheduleCron(e.target.value)}
            />
            <Input
              variant="code"
              density="compact"
              value={scheduleTimezone}
              placeholder={t(
                'pelago.pipelines.scheduleTzPlaceholder',
                'Timezone (optional, e.g. Asia/Shanghai)'
              )}
              onChange={(e) => onScheduleTimezone(e.target.value)}
            />
          </div>
        ) : null}
      </div>
    </div>
  )
}

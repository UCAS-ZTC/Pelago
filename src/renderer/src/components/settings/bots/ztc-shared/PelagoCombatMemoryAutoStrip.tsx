// Compact auto-distillation toggles (daily + daytime idle catch-up) and last-run telemetry strip for Shared Brain.
import { Clock } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { getIntlLocale } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoCombatMemoryStatusResponse } from '../../../../../../shared/ztc-bots/pelago-operating-digest-schedule'

export function PelagoCombatMemoryAutoStrip({
  autoEnabled,
  daytimeCatchup,
  disabled,
  memStatus,
  onToggle
}: {
  autoEnabled: boolean
  daytimeCatchup: boolean
  disabled: boolean
  memStatus: PelagoCombatMemoryStatusResponse | null
  onToggle: (patch: { combatMemoryAutoEnabled?: boolean; combatMemoryDaytimeCatchup?: boolean }) => void
}): React.JSX.Element {
  const t = useTranslate()
  const runnerDisplay = memStatus?.lastRunnerLabel
    ? memStatus.lastRunnerLabel === '__company_charter__' ||
      memStatus.lastRunnerLabel === 'Company Charter'
      ? t('pelago.shared.memory.companyCharterRunner', 'Company policies')
      : memStatus.lastRunnerLabel
    : ''

  return (
    <div
      data-pelago-memory-auto-strip=""
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/20 px-2.5 py-2 text-2xs"
    >
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-1.5 text-foreground">
          <Switch
            data-pelago-memory-auto-switch=""
            checked={autoEnabled}
            disabled={disabled}
            onCheckedChange={(checked) => onToggle({ combatMemoryAutoEnabled: Boolean(checked) })}
          />
          <span>{t('pelago.shared.memory.autoDistillToggle', 'Summarize new memories every day')}</span>
        </label>
        {autoEnabled ? (
          <label className="inline-flex items-center gap-1.5 text-muted-foreground">
            <Switch
              data-pelago-memory-catchup-switch=""
              checked={daytimeCatchup}
              disabled={disabled}
              onCheckedChange={(checked) =>
                onToggle({ combatMemoryDaytimeCatchup: Boolean(checked) })
              }
            />
            <span>
              {t(
                'pelago.shared.memory.daytimeCatchupToggle',
                'If the computer was off at night, do it during the day'
              )}
            </span>
          </label>
        ) : null}
      </div>
      {memStatus && memStatus.lastRunAt > 0 ? (
        <span className="inline-flex items-center gap-1 text-3xs text-muted-foreground">
          <Clock className="size-3 shrink-0" aria-hidden />
          <span>
            {t('pelago.shared.memory.lastDistillMeta', 'Last run {{time}}{{runner}}', {
              time: new Date(memStatus.lastRunAt).toLocaleString(getIntlLocale(), {
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
              }),
              runner: runnerDisplay ? ` · ${runnerDisplay}` : ''
            })}
          </span>
        </span>
      ) : null}
    </div>
  )
}

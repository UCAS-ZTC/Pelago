// Nebula Aura structured root-cause triage card list for Pelago Troubleshooting Assistant.
import { AlertTriangle, CheckCircle2, Info, MapPin, Terminal } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import type { SupportTriageCard } from '../../../../shared/support/pelago-support-contract'

function severityBadgeVariant(severity: SupportTriageCard['severity']): 'destructive' | 'warning' | 'secondary' {
  if (severity === 'error') {
    return 'destructive'
  }
  if (severity === 'warn') {
    return 'warning'
  }
  return 'secondary'
}

export function PelagoSupportTriageCards({
  cards
}: {
  cards: readonly SupportTriageCard[]
}): React.JSX.Element | null {
  const t = useTranslate()
  if (cards.length === 0) {
    return null
  }
  return (
    <div className="space-y-2.5">
      {cards.map((card) => (
        <div
          key={card.id}
          className="space-y-2 rounded-lg border border-border/70 bg-card p-3 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
              {card.severity === 'error' ? (
                <AlertTriangle className="size-3.5 shrink-0 text-destructive" aria-hidden />
              ) : card.severity === 'warn' ? (
                <AlertTriangle className="size-3.5 shrink-0 text-status-warning-text" aria-hidden />
              ) : (
                <Info className="size-3.5 shrink-0 text-primary" aria-hidden />
              )}
              <span className="truncate">{card.title}</span>
            </div>
            <Badge variant={severityBadgeVariant(card.severity)}>
              {card.category}
            </Badge>
          </div>

          <p className="leading-relaxed text-muted-foreground">{card.rootCause}</p>

          {card.evidence.length > 0 ? (
            <div className="rounded-md border border-border/50 bg-muted/40 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">
              {t('pelago.support.triage.observedSignal', 'Observed: {{value}}', {
                value: card.evidence.join(' ; ')
              })}
            </div>
          ) : null}

          <ol className="space-y-1 pl-4 text-foreground/90 list-decimal">
            {card.steps.map((step, index) => (
              <li key={`${card.id}-${index}`} className="leading-relaxed">
                {step}
              </li>
            ))}
          </ol>

          <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-muted-foreground">
            {card.settingsHint ? (
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3 shrink-0" aria-hidden />
                <span>{card.settingsHint}</span>
              </span>
            ) : null}
            {card.readonlyCommand ? (
              <span className="inline-flex items-center gap-1 font-mono">
                <Terminal className="size-3 shrink-0" aria-hidden />
                <span>{card.readonlyCommand}</span>
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1 text-status-success">
              <CheckCircle2 className="size-3 shrink-0" aria-hidden />
              <span>{t('pelago.support.triage.zeroTokenBadge', 'Checked on this computer')}</span>
            </span>
          </div>
        </div>
      ))}
    </div>
  )
}

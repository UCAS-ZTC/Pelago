// Read-only System Health tab for Pelago Troubleshooting Assistant (Nebula Aura semantic tokens only).
import { Activity, Loader2, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  SupportHealthSnapshot,
  SupportSubsystemStatus
} from '../../../../shared/support/pelago-support-contract'
import { PelagoSupportTriageCards } from './PelagoSupportTriageCards'

function statusVariant(
  status: SupportSubsystemStatus
): 'success' | 'warning' | 'destructive' | 'secondary' | 'outline' {
  if (status === 'healthy') {
    return 'success'
  }
  if (status === 'degraded') {
    return 'warning'
  }
  if (status === 'error') {
    return 'destructive'
  }
  if (status === 'unconfigured') {
    return 'secondary'
  }
  return 'outline'
}

function statusLabel(status: SupportSubsystemStatus, t: Translate): string {
  switch (status) {
    case 'healthy':
      return t('pelago.support.health.statusHealthy', 'Healthy')
    case 'degraded':
      return t('pelago.support.health.statusDegraded', 'Degraded')
    case 'error':
      return t('pelago.support.health.statusError', 'Error')
    case 'unconfigured':
      return t('pelago.support.health.statusUnconfigured', 'Unconfigured')
    default:
      return t('pelago.support.health.statusUnavailable', 'Unavailable')
  }
}

export function PelagoSupportHealthTab({
  snapshot,
  loading,
  onRefresh
}: {
  snapshot: SupportHealthSnapshot | null
  loading: boolean
  onRefresh: () => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-muted-foreground">
          <Activity className="size-3.5 text-primary" aria-hidden />
          <span>
            {snapshot
              ? t(
                  'pelago.support.health.meta',
                  'Pelago {{version}} · {{platform}}/{{arch}} · Node {{node}}',
                  {
                    version: snapshot.appVersion,
                    platform: snapshot.platform,
                    arch: snapshot.arch,
                    node: snapshot.nodeVersion
                  }
                )
              : t('pelago.support.health.loading', 'Collecting read-only subsystem snapshots...')}
          </span>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={loading} onClick={onRefresh}>
          {loading ? (
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <RefreshCw className="size-3.5" aria-hidden />
          )}
          <span>{t('pelago.support.health.refreshBtn', 'Refresh')}</span>
        </Button>
      </div>

      {snapshot ? (
        <>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {snapshot.subsystems.map((sub) => (
              <div
                key={sub.id}
                className="space-y-1.5 rounded-lg border border-border/70 bg-card p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{sub.name}</span>
                  <Badge variant={statusVariant(sub.status)}>{statusLabel(sub.status, t)}</Badge>
                </div>
                <p className="leading-relaxed text-muted-foreground">{sub.summary}</p>
              </div>
            ))}
          </div>

          {snapshot.triageCards.length > 0 ? (
            <div className="space-y-2">
              <div className="text-xs font-medium text-foreground">
                {t('pelago.support.health.detectedIssuesTitle', 'Detected Root-Cause Guidance')}
              </div>
              <PelagoSupportTriageCards cards={snapshot.triageCards} />
            </div>
          ) : (
            <div className="rounded-lg border border-status-success-border bg-status-success-background px-3 py-2.5 text-status-success">
              {t(
                'pelago.support.health.allClear',
                'No blocking subsystem issues detected in the current read-only snapshot.'
              )}
            </div>
          )}
        </>
      ) : null}
    </div>
  )
}

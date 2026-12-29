// Main Cross-Team A2A panel hosted inside Automations -> Integrations -> Cross-Team A2A (zero topbar bloat).
import { Info, RefreshCw, ShieldCheck, WifiOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { usePelagoPipelinesData } from '../pelago-pipelines/pelago-pipelines-client'
import { PelagoA2aActivityCard } from './PelagoA2aActivityCard'
import { PelagoA2aPeersCard } from './PelagoA2aPeersCard'
import { PelagoA2aServerCard } from './PelagoA2aServerCard'
import { usePelagoA2aSnapshot } from './pelago-a2a-client'

export function PelagoA2aPanel({
  hostId,
  target,
  offline = false
}: {
  hostId: ExecutionHostId
  target: RuntimeClientTarget
  offline?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { snapshot, loading, unsupported, error, refresh } = usePelagoA2aSnapshot({
    hostId,
    target,
    enabled: !offline
  })
  const {
    pipelines,
    runs,
    loading: pipelinesLoading,
    refresh: refreshPipelines
  } = usePelagoPipelinesData({ hostId, target, enabled: !offline })
  const isRefreshing = loading || pipelinesLoading
  const isLocalDesktopOnly = Boolean(error && /local_desktop_only/i.test(error))
  const refreshDisabledReason = offline
    ? t('pelago.a2a.offlineBanner', 'This computer is offline. Reconnect to configure other teams.')
    : isRefreshing
      ? t('pelago.common.refreshing', 'Refreshing…')
      : undefined
  const refreshButton = (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      disabled={offline || isRefreshing}
      title={refreshDisabledReason}
      onClick={() => void Promise.all([refresh(), refreshPipelines()])}
    >
      <RefreshCw
        className={cn('size-3', isRefreshing && 'animate-spin motion-reduce:animate-none')}
        aria-hidden
      />
      {t('pelago.pipelines.refresh', 'Refresh')}
    </Button>
  )

  if (unsupported) {
    return (
      <div className="pelago-surface-card rounded-xl border bg-card p-6 text-center text-xs text-muted-foreground shadow-xs">
        <p className="mx-auto max-w-[68ch] leading-relaxed">
          {t(
            'pelago.a2a.legacyHostUnsupported',
            'This remote computer is running an older version without cross-team (A2A) support.'
          )}
        </p>
      </div>
    )
  }

  return (
    <div className="@container flex flex-col gap-4">
      <div className="pelago-surface-card flex flex-col gap-2.5 rounded-xl border border-border bg-card p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="size-4 shrink-0 text-[var(--status-success)]" aria-hidden />
            <span className="text-xs font-semibold text-foreground">
              {t('ztc.hub.integrations.a2aTab', 'Other Teams')}
            </span>
          </div>
          {refreshDisabledReason ? (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex" title={refreshDisabledReason}>
                    {refreshButton}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={4}>
                  {refreshDisabledReason}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          ) : (
            refreshButton
          )}
        </div>

        <p className="max-w-[68ch] text-2xs leading-relaxed text-muted-foreground">
          {t(
            'pelago.a2a.panelDesc',
            'Connect with other Pelago teams or AI teams using the A2A protocol. Results from other teams can be checked on this computer first, at no model cost.'
          )}
        </p>

        <div className="flex items-start gap-2 rounded-lg border border-[var(--status-success-border)] bg-[var(--status-success-background)] px-3 py-2 text-2xs leading-relaxed text-foreground">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-[var(--status-success)]" aria-hidden />
          <span className="max-w-[68ch]">
            {t(
              'pelago.a2a.zeroTrustBanner',
              'Off by default for safety (no open ports). All access keys stay encrypted in your OS vault, and connections to outside teams block private/internal addresses automatically.'
            )}
          </span>
        </div>
      </div>

      {offline ? (
        <div className="flex items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-2xs text-muted-foreground">
          <WifiOff className="size-3.5 shrink-0" aria-hidden />
          <span className="max-w-[68ch] leading-relaxed">
            {t(
              'pelago.a2a.offlineBanner',
              'This computer is offline. Reconnect to configure other teams.'
            )}
          </span>
        </div>
      ) : null}

      {isLocalDesktopOnly ? (
        <div
          role="status"
          data-pelago-local-desktop-only-banner=""
          className="flex items-start gap-2 rounded-lg border border-border bg-muted/35 px-3 py-2.5 text-xs text-muted-foreground"
        >
          <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 max-w-[68ch] leading-relaxed">
            {t(
              'pelago.remote.localDesktopOnlyNotice',
              'This host is a full desktop instance. For security, manage its passwords, chat apps, cross-team settings, and Model Routing Center directly on that host desktop.'
            )}
          </span>
        </div>
      ) : error ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      ) : null}

      {loading && !snapshot ? (
        <div className="flex justify-center py-8">
          <LoadingSpinner />
        </div>
      ) : snapshot ? (
        <>
          <div className="grid grid-cols-1 gap-4 @[68rem]:grid-cols-2">
            <PelagoA2aServerCard
              key={hostId}
              snapshot={snapshot}
              pipelines={pipelines}
              target={target}
              offline={offline}
              onChanged={() => void refresh()}
            />
            <PelagoA2aPeersCard
              key={hostId}
              peers={snapshot.peers}
              target={target}
              offline={offline}
              onChanged={() => void refresh()}
            />
          </div>
          <PelagoA2aActivityCard runs={runs} tokens={snapshot.server.tokens} />
        </>
      ) : null}
    </div>
  )
}

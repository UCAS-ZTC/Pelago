// Compact provider summary row inside PelagoModelFabricSection.
import React from 'react'
import {
  Activity,
  AlertTriangle,
  KeyRound,
  Loader2,
  RefreshCw,
  Settings2,
  ShieldCheck
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type {
  ModelFabricGatewayStatus,
  ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import {
  countActiveProviderKeys,
  modelFabricKeyStrategyLabel,
  modelFabricLearnedHeaderLabel,
  modelFabricProtocolLabel,
  providerNeedsApiKey,
  vaultProtectionLabel
} from './pelago-model-fabric-labels'

export function PelagoModelFabricStatusStrip({
  status
}: {
  status: ModelFabricGatewayStatus
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-3xs text-muted-foreground tabular-nums">
        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/30 px-2 py-0.5">
          <ShieldCheck className="size-3" aria-hidden />
          {vaultProtectionLabel(t, status.keyVaultProtection)}
        </span>
        <span>
          {t('pelago.modelFabric.stats.enabled', '{{enabled}}/{{total}} providers enabled', {
            enabled: status.enabledProviderCount,
            total: status.totalProviderCount
          })}
        </span>
        {status.inUseBotCount > 0 ? (
          <>
            <span>·</span>
            <span>
              {t('pelago.modelFabric.stats.inUse', 'chosen by {{count}} employee(s)', {
                count: status.inUseBotCount
              })}
            </span>
          </>
        ) : null}
      </div>
      {status.recoveredFromBackup ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-2xs text-foreground"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span>
            {t(
              'pelago.modelFabric.backupRecovered',
              'Provider configuration was automatically restored from its last-good backup after a torn write.'
            )}
          </span>
        </div>
      ) : null}
    </>
  )
}

export function PelagoModelFabricProviderRow({
  provider,
  inUse,
  offline,
  toggling,
  probing,
  probeStatus,
  syncing,
  onToggle,
  onProbe,
  onSync,
  onConfigure
}: {
  provider: ModelFabricProvider
  inUse: number
  offline?: boolean
  toggling: boolean
  probing: boolean
  probeStatus?: { ok: boolean; latencyMs?: number } | null
  syncing: boolean
  onToggle: (enabled: boolean) => void
  onProbe: () => void
  onSync: () => void
  onConfigure: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const activeKeys = countActiveProviderKeys(provider)
  const missingKey = providerNeedsApiKey(provider)
  const routeGroups = provider.models.filter((m) => m.isRouteGroup).length

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-xs font-medium text-foreground">{provider.label}</span>
          <Badge variant="outline">
            <span className="text-3xs">{modelFabricProtocolLabel(t, provider.protocol)}</span>
          </Badge>
          {provider.keyStrategy && provider.keyStrategy !== 'order' ? (
            <Badge variant="outline">
              <span className="text-3xs">
                {modelFabricKeyStrategyLabel(t, provider.keyStrategy)}
              </span>
            </Badge>
          ) : null}
          {provider.authHeaderMode === 'auto' && provider.learnedAuthHeader ? (
            <Badge variant="secondary">
              <span className="text-3xs">
                {modelFabricLearnedHeaderLabel(provider.learnedAuthHeader)}
              </span>
            </Badge>
          ) : null}
          {missingKey ? (
            <Badge variant="destructive">
              <span className="text-3xs">
                {t('pelago.modelFabric.badge.keyRequired', 'Key required')}
              </span>
            </Badge>
          ) : provider.authHeaderMode !== 'none' ? (
            <span className="inline-flex items-center gap-0.5 text-3xs text-muted-foreground tabular-nums">
              <KeyRound className="size-3" aria-hidden />
              {activeKeys}
            </span>
          ) : null}
          {inUse > 0 ? (
            <Badge variant="secondary">
              <span className="text-3xs tabular-nums">
                {t('pelago.modelFabric.badge.inUse', '{{count}} in use', { count: inUse })}
              </span>
            </Badge>
          ) : null}
          {probeStatus ? (
            <Badge variant={probeStatus.ok ? 'secondary' : 'destructive'}>
              <span className="text-3xs tabular-nums">
                {probeStatus.ok
                  ? t('pelago.modelFabric.probe.okBadge', '{{ms}}ms', {
                      ms: Math.max(1, Math.round(probeStatus.latencyMs ?? 0))
                    })
                  : t('pelago.modelFabric.probe.failBadge', 'Unreachable')}
              </span>
            </Badge>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-3xs text-muted-foreground">
          <span className="min-w-0 max-w-full truncate font-mono" title={provider.baseUrl}>
            {provider.baseUrl}
          </span>
          <span className="tabular-nums">
            {t('pelago.modelFabric.models.countShort', '{{count}} models', {
              count: provider.models.length
            })}
            {routeGroups > 0
              ? ` (${t('pelago.modelFabric.models.groupShort', '{{count}} groups', { count: routeGroups })})`
              : ''}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <Switch
          size="compact"
          checked={provider.enabled}
          disabled={Boolean(offline) || toggling}
          aria-label={t('pelago.modelFabric.toggleAria', 'Enable {{label}}', {
            label: provider.label
          })}
          onCheckedChange={onToggle}
        />
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={Boolean(offline) || probing}
          onClick={onProbe}
        >
          {probing ? (
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
          ) : (
            <Activity className="size-3.5" aria-hidden />
          )}
          <span>{t('pelago.modelFabric.probeShortBtn', 'Test')}</span>
        </Button>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={Boolean(offline) || syncing}
          onClick={onSync}
        >
          {syncing ? (
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
          ) : (
            <RefreshCw className="size-3.5" aria-hidden />
          )}
          <span>{t('pelago.modelFabric.syncShortBtn', 'Sync')}</span>
        </Button>
        <Button type="button" size="xs" variant="outline" onClick={onConfigure}>
          <Settings2 className="size-3.5" aria-hidden />
          <span>{t('pelago.modelFabric.configureBtn', 'Configure')}</span>
        </Button>
      </div>
    </div>
  )
}

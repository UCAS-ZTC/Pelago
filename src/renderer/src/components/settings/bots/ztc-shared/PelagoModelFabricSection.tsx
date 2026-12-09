// Model Fabric provider & encrypted key-pool management card mounted inside the Pelago Models tab.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Plus, Radar } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import type {
  ModelFabricGatewayStatus,
  ModelFabricPresetId,
  ModelFabricProvider,
  ModelFabricRouteGroup
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import {
  listModelFabricProviders,
  syncModelFabricModels,
  upsertModelFabricProvider
} from './pelago-model-fabric-client'
import {
  DESTRUCTIVE_TEXT_CLASS,
  isLegacyModelFabricRpcError,
  modelFabricTargetKey
} from './pelago-model-fabric-labels'
import { PelagoModelFabricAddDialog } from './PelagoModelFabricAddDialog'
import {
  PelagoModelFabricProviderRow,
  PelagoModelFabricStatusStrip
} from './PelagoModelFabricProviderRow'
import { PelagoModelFabricProviderSheet } from './PelagoModelFabricProviderSheet'
import { PelagoModelFabricRouteGroupsBlock } from './PelagoModelFabricRouteGroupsBlock'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

function ModelFabricSectionBody({
  target,
  targetKey,
  offline,
  refreshSignal
}: {
  target?: ZtcSharedRuntimeTarget
  targetKey: string
  offline?: boolean
  refreshSignal: number
}): React.JSX.Element {
  const t = useTranslate()
  const [providers, setProviders] = useState<ModelFabricProvider[]>([])
  const [routeGroups, setRouteGroups] = useState<ModelFabricRouteGroup[]>([])
  const [status, setStatus] = useState<ModelFabricGatewayStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [unsupported, setUnsupported] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [syncingIds, setSyncingIds] = useState<ReadonlySet<string>>(() => new Set())
  const [togglingIds, setTogglingIds] = useState<ReadonlySet<string>>(() => new Set())
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [addDialog, setAddDialog] = useState<{
    open: boolean
    presetId: ModelFabricPresetId
    autoProbe: boolean
  }>({ open: false, presetId: 'deepseek', autoProbe: false })
  const seqRef = useRef(0)
  const mountedRef = useRef(true)
  const targetKeyRef = useRef(targetKey)

  useEffect(() => {
    mountedRef.current = true
    targetKeyRef.current = targetKey
    return () => {
      mountedRef.current = false
      seqRef.current += 1
    }
  }, [targetKey])

  const load = useCallback(async () => {
    const seq = ++seqRef.current
    const opTarget = targetKey
    if (mountedRef.current) {
      setLoading(true)
      setError(null)
    }
    await runWithFinally(
      async () => {
        try {
          const res = await listModelFabricProviders(target)
          if (mountedRef.current && seqRef.current === seq && targetKeyRef.current === opTarget) {
            setProviders(res.providers)
            setRouteGroups(res.routeGroups ?? [])
            setStatus(res.status)
            setUnsupported(false)
          }
        } catch (err: unknown) {
          if (!mountedRef.current || seqRef.current !== seq || targetKeyRef.current !== opTarget) {
            return
          }
          if (isLegacyModelFabricRpcError(err)) {
            setUnsupported(true)
          } else {
            setUnsupported(false)
            setError(
              err instanceof Error
                ? err.message
                : t('pelago.modelFabric.loadFailed', 'Failed to load custom providers.')
            )
          }
        }
      },
      () => {
        if (mountedRef.current && seqRef.current === seq && targetKeyRef.current === opTarget) {
          setLoading(false)
        }
      }
    )
  }, [t, target, targetKey])

  const loadRef = useRef(load)
  useEffect(() => {
    loadRef.current = load
  }, [load])

  useEffect(() => {
    void load()
  }, [load, refreshSignal])

  const existingIds = useMemo(() => new Set(providers.map((p) => p.id)), [providers])
  const selectedProvider = useMemo(
    () => (selectedId ? (providers.find((p) => p.id === selectedId) ?? null) : null),
    [providers, selectedId]
  )

  const upsertLocal = (next: ModelFabricProvider, expectedTarget: string) => {
    if (!mountedRef.current || targetKeyRef.current !== expectedTarget) {
      return
    }
    setProviders((prev) => {
      const idx = prev.findIndex((p) => p.id === next.id)
      if (idx === -1) {
        return [...prev, next]
      }
      const copy = [...prev]
      copy[idx] = next
      return copy
    })
    void loadRef.current()
  }

  const mutateIdSet = (
    setter: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>,
    id: string,
    active: boolean
  ) => {
    setter((prev) => {
      const next = new Set(prev)
      if (active) {
        next.add(id)
      } else {
        next.delete(id)
      }
      return next
    })
  }

  const handleToggleEnabled = (provider: ModelFabricProvider, enabled: boolean) => {
    const opTarget = targetKey
    mutateIdSet(setTogglingIds, provider.id, true)
    void runWithFinally(
      async () => {
        try {
          const res = await upsertModelFabricProvider(
            {
              id: provider.id,
              label: provider.label,
              presetId: provider.presetId,
              protocol: provider.protocol,
              baseUrl: provider.baseUrl,
              authHeaderMode: provider.authHeaderMode,
              enabled
            },
            target
          )
          upsertLocal(res.provider, opTarget)
        } catch (err: unknown) {
          if (mountedRef.current && targetKeyRef.current === opTarget) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('pelago.modelFabric.toggleFailed', 'Failed to toggle provider.')
            )
          }
        }
      },
      () => {
        if (mountedRef.current && targetKeyRef.current === opTarget) {
          mutateIdSet(setTogglingIds, provider.id, false)
        }
      }
    )
  }

  const handleQuickSync = (provider: ModelFabricProvider) => {
    const opTarget = targetKey
    mutateIdSet(setSyncingIds, provider.id, true)
    void runWithFinally(
      async () => {
        try {
          const res = await syncModelFabricModels(provider.id, target)
          if (!mountedRef.current || targetKeyRef.current !== opTarget) {
            return
          }
          if (res.probe.ok) {
            upsertLocal(res.provider, opTarget)
            toast.success(
              t('pelago.modelFabric.sheet.syncOk', 'Synced {{count}} model(s) from endpoint.', {
                count: res.probe.discoveredModels.length
              })
            )
          } else {
            toast.error(
              res.probe.error ?? t('pelago.modelFabric.sheet.syncFail', 'Model sync failed.')
            )
          }
        } catch (err: unknown) {
          if (mountedRef.current && targetKeyRef.current === opTarget) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('pelago.modelFabric.sheet.syncFail', 'Model sync failed.')
            )
          }
        }
      },
      () => {
        if (mountedRef.current && targetKeyRef.current === opTarget) {
          mutateIdSet(setSyncingIds, provider.id, false)
        }
      }
    )
  }

  if (unsupported) {
    return (
      <section className="rounded-xl border border-border bg-card px-4 py-3 text-2xs text-muted-foreground">
        {t(
          'pelago.modelFabric.upgradeRequired',
          'This remote host needs Pelago v0.1.0 or newer to manage custom BYOK providers and local Magpie gateways.'
        )}
      </section>
    )
  }

  const actionsDisabled = Boolean(offline) || (loading && providers.length === 0)

  return (
    <section
      data-slot="pelago-model-fabric"
      className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-foreground">
              {t('pelago.modelFabric.title', 'Custom Providers & Local Magpie (Model Fabric)')}
            </h3>
            {status ? (
              <Badge variant={status.listening ? 'secondary' : 'outline'}>
                <span className="text-3xs">
                  {status.listening
                    ? t('pelago.modelFabric.gateway.active', 'Loopback active (127.0.0.1)')
                    : t('pelago.modelFabric.gateway.standby', 'Standby · 0 ports bound')}
                </span>
              </Badge>
            ) : null}
          </div>
          <p className="text-2xs text-muted-foreground">
            {t(
              'pelago.modelFabric.desc',
              'Custom endpoints, encrypted multi-key routing (Order/Rotate/Smart/Pace), cross-provider route groups, cache affinity, and 4-dialect loopback bridging (Anthropic · OpenAI · Responses · Gemini).'
            )}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={actionsDisabled}
            onClick={() => setAddDialog({ open: true, presetId: 'magpie-local', autoProbe: true })}
          >
            <Radar className="size-3.5" aria-hidden />
            <span>{t('pelago.modelFabric.detectMagpieBtn', 'Detect Magpie')}</span>
          </Button>
          <Button
            type="button"
            size="xs"
            disabled={actionsDisabled}
            onClick={() => setAddDialog({ open: true, presetId: 'deepseek', autoProbe: false })}
          >
            <Plus className="size-3.5" aria-hidden />
            <span>{t('pelago.modelFabric.addProviderBtn', 'Add provider')}</span>
          </Button>
        </div>
      </div>

      {status ? <PelagoModelFabricStatusStrip status={status} /> : null}

      {error ? (
        <div
          role="alert"
          className={cn(
            'flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-2xs',
            DESTRUCTIVE_TEXT_CLASS
          )}
        >
          <span>{error}</span>
          <Button type="button" size="xs" variant="outline" onClick={() => void load()}>
            {t('pelago.common.retry', 'Retry')}
          </Button>
        </div>
      ) : null}

      {loading && providers.length === 0 ? (
        <div className="flex items-center gap-2 py-3 text-2xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
          <span>{t('pelago.modelFabric.loading', 'Loading custom providers…')}</span>
        </div>
      ) : providers.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border/80 bg-muted/15 px-3.5 py-3 text-2xs text-muted-foreground">
          {t(
            'pelago.modelFabric.empty',
            'No custom providers configured. Connect a local Magpie gateway (127.0.0.1:3425) or add your own API key.'
          )}
        </div>
      ) : (
        <div className="divide-y divide-border/70 rounded-lg border border-border bg-background/50">
          {providers.map((provider) => (
            <PelagoModelFabricProviderRow
              key={provider.id}
              provider={provider}
              inUse={status?.inUseByProvider[provider.id] ?? 0}
              offline={offline}
              toggling={togglingIds.has(provider.id)}
              syncing={syncingIds.has(provider.id)}
              onToggle={(checked) => handleToggleEnabled(provider, checked)}
              onSync={() => handleQuickSync(provider)}
              onConfigure={() => setSelectedId(provider.id)}
            />
          ))}
        </div>
      )}

      <PelagoModelFabricRouteGroupsBlock
        providers={providers}
        routeGroups={routeGroups}
        targetKey={targetKey}
        target={target}
        offline={offline}
        onChanged={() => void loadRef.current()}
      />

      <PelagoModelFabricAddDialog
        open={addDialog.open}
        initialPresetId={addDialog.presetId}
        autoProbeMagpie={addDialog.autoProbe}
        existingIds={existingIds}
        target={target}
        onOpenChange={(open) => setAddDialog((prev) => ({ ...prev, open }))}
        onPartialSave={(saved) => upsertLocal(saved, targetKey)}
        onCreated={(created) => {
          upsertLocal(created, targetKey)
          setSelectedId(created.id)
        }}
      />

      <PelagoModelFabricProviderSheet
        provider={selectedProvider}
        targetKey={targetKey}
        inUseCount={selectedProvider ? (status?.inUseByProvider[selectedProvider.id] ?? 0) : 0}
        target={target}
        offline={offline}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedId(null)
          }
        }}
        onUpdated={(next) => upsertLocal(next, targetKey)}
        onDeleted={(id) => {
          setProviders((prev) => prev.filter((p) => p.id !== id))
          setSelectedId(null)
          void loadRef.current()
        }}
      />
    </section>
  )
}

export function PelagoModelFabricSection({
  target,
  offline,
  refreshSignal = 0
}: {
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  refreshSignal?: number
}): React.JSX.Element {
  const targetKey = modelFabricTargetKey(target)
  return (
    <ModelFabricSectionBody
      key={targetKey}
      target={target}
      targetKey={targetKey}
      offline={offline}
      refreshSignal={refreshSignal}
    />
  )
}

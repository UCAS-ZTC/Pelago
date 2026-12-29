// Model Fabric provider & encrypted key-pool management card mounted inside the Pelago Models tab.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Plus, Radar } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type {
  ModelFabricGatewayStatus,
  ModelFabricPresetId,
  ModelFabricProvider,
  ModelFabricRouteGroup
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { checkNeedsSettings, type ModelFabricCheck } from './pelago-model-fabric-check'
import { listModelFabricProviders } from './pelago-model-fabric-client'
import {
  DESTRUCTIVE_TEXT_CLASS,
  isLegacyModelFabricRpcError,
  modelFabricTargetKey
} from './pelago-model-fabric-labels'
import { PelagoModelFabricAddDialog } from './PelagoModelFabricAddDialog'
import { PelagoModelFabricDefaultStrip } from './PelagoModelFabricDefaultStrip'
import {
  PelagoModelFabricProviderRow,
  PelagoModelFabricStatusStrip
} from './PelagoModelFabricProviderRow'
import { PelagoModelFabricProviderSheet } from './PelagoModelFabricProviderSheet'
import { PelagoModelFabricRouteGroupsBlock } from './PelagoModelFabricRouteGroupsBlock'
import { useModelFabricRowActions } from './use-model-fabric-row-actions'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

function isLocalDesktopOnlyError(err: unknown): boolean {
  if (err && typeof err === 'object' && 'code' in err && err.code === 'local_desktop_only') {
    return true
  }
  const msg = err instanceof Error ? err.message : String(err)
  return /local_desktop_only/i.test(msg)
}

function ModelFabricSectionBody({
  target,
  targetKey,
  offline,
  refreshSignal,
  onChanged
}: {
  target?: ZtcSharedRuntimeTarget
  targetKey: string
  offline?: boolean
  refreshSignal: number
  onChanged?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [providers, setProviders] = useState<ModelFabricProvider[]>([])
  const [routeGroups, setRouteGroups] = useState<ModelFabricRouteGroup[]>([])
  const [status, setStatus] = useState<ModelFabricGatewayStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [unsupported, setUnsupported] = useState(false)
  const [localDesktopOnly, setLocalDesktopOnly] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [checkToFix, setCheckToFix] = useState<ModelFabricCheck | null>(null)
  const [addDialog, setAddDialog] = useState<{
    open: boolean
    presetId: ModelFabricPresetId
    autoProbe: boolean
  }>({ open: false, presetId: 'deepseek', autoProbe: false })
  const seqRef = useRef(0)
  const mountedRef = useRef(true)
  const targetKeyRef = useRef(targetKey)
  const editingOpenRef = useRef(false)
  const envId = target?.kind === 'environment' ? target.environmentId : null
  const hostId = useMemo(
    () => (envId !== null ? getRuntimeTargetHostId({ kind: 'environment', environmentId: envId }) : ownBotHost().hostId),
    [envId]
  )

  useEffect(() => { editingOpenRef.current = addDialog.open || selectedId !== null }, [addDialog.open, selectedId])

  useEffect(() => {
    mountedRef.current = true
    targetKeyRef.current = targetKey
    return () => { mountedRef.current = false; seqRef.current += 1 }
  }, [targetKey])

  const load = useCallback(
    async (silent = false) => {
      const seq = ++seqRef.current
      const opTarget = targetKey
      if (mountedRef.current && !silent) { setLoading(true); setError(null) }
      await runWithFinally(
        async () => {
          try {
            const res = await listModelFabricProviders(target)
            if (mountedRef.current && seqRef.current === seq && targetKeyRef.current === opTarget) {
              setProviders(res.providers)
              setRouteGroups(res.routeGroups ?? [])
              setStatus(res.status)
              setUnsupported(false)
              setLocalDesktopOnly(false)
              setError(null)
            }
          } catch (err: unknown) {
            if (!mountedRef.current || seqRef.current !== seq || targetKeyRef.current !== opTarget) { return }
            if (isLegacyModelFabricRpcError(err)) {
              setUnsupported(true); setLocalDesktopOnly(false)
            } else if (isLocalDesktopOnlyError(err)) {
              setUnsupported(false); setLocalDesktopOnly(true); setError(null)
            } else {
              setUnsupported(false); setLocalDesktopOnly(false)
              setError(err instanceof Error ? err.message : t('pelago.modelFabric.loadFailed', 'Failed to load custom providers.'))
            }
          }
        },
        () => {
          if (mountedRef.current && seqRef.current === seq && targetKeyRef.current === opTarget) { setLoading(false) }
        }
      )
    },
    [t, target, targetKey]
  )

  const loadRef = useRef(load)
  useEffect(() => { loadRef.current = load }, [load])
  const onChangedRef = useRef(onChanged)
  useEffect(() => { onChangedRef.current = onChanged }, [onChanged])
  useEffect(() => { void load() }, [load, refreshSignal])
  useEffect(() => {
    if (offline) { return }
    return onBotsChanged(() => { if (!editingOpenRef.current) { void loadRef.current(true) } }, hostId, { kinds: ['settings'] })
  }, [hostId, offline])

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
    onChangedRef.current?.()
  }

  const {
    syncingIds,
    probingIds,
    togglingIds,
    probeResults,
    clearProbeStatus,
    handleToggleEnabled,
    handleQuickProbe,
    handleQuickSync
  } = useModelFabricRowActions({
    target,
    targetKey,
    mountedRef,
    targetKeyRef,
    onUpsertLocal: upsertLocal,
    t
  })

  if (unsupported) {
    return (
      <section className="rounded-xl border border-border bg-card p-4 text-2xs leading-relaxed text-muted-foreground pelago-surface-card">
        {t(
          'pelago.modelFabric.upgradeRequired',
          'This remote host needs Pelago v0.1.0 or newer to manage custom BYOK providers and local compatible gateways.'
        )}
      </section>
    )
  }

  if (localDesktopOnly) {
    return (
      <section
        data-slot="pelago-model-fabric"
        className="rounded-xl border border-border bg-card p-4 text-2xs leading-relaxed text-muted-foreground pelago-surface-card"
      >
        {t(
          'pelago.remote.localDesktopOnlyNotice',
          'This host is a full desktop instance. For security, manage its credentials, IM channels, A2A server, and Model Routing Center directly on that host desktop.'
        )}
      </section>
    )
  }

  const actionsDisabled = Boolean(offline) || (loading && providers.length === 0)

  return (
    <section
      data-slot="pelago-model-fabric"
      className="space-y-3 rounded-xl border border-border bg-card p-4 pelago-surface-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-[min(240px,100%)] flex-1 basis-[260px] space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-foreground">
              {t('pelago.modelFabric.title', 'Model Routing Center: your AI models')}
            </h3>
            {status?.listening ? (
              <Badge variant="secondary">
                <span className="text-3xs">
                  {t('pelago.modelFabric.gateway.active', 'Loopback active (127.0.0.1)')}
                </span>
              </Badge>
            ) : null}
          </div>
          <p className="max-w-[72ch] text-2xs leading-relaxed text-muted-foreground">
            {t(
              'pelago.modelFabric.desc',
              'The AI services your employees use to think and answer. If one stops working, add another as a backup.'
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
            <span>{t('pelago.modelFabric.detectMagpieBtn', 'Detect local gateway')}</span>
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
      {!target || target.kind === 'local' ? (
        <PelagoModelFabricDefaultStrip
          providers={providers}
          routeGroups={routeGroups}
          loading={loading}
        />
      ) : null}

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
        <div className="rounded-lg border border-border/75 bg-muted/20 px-3.5 py-3 text-2xs leading-relaxed text-muted-foreground pelago-empty-stage pelago-inset-well">
          <p className="max-w-[72ch]">
            {t(
              'pelago.modelFabric.empty',
              'No custom providers configured. Connect a local compatible gateway (127.0.0.1:3425) or add your own API key.'
            )}
          </p>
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
              probing={probingIds.has(provider.id)}
              probeStatus={probeResults[provider.id] ?? null}
              syncing={syncingIds.has(provider.id)}
              onToggle={(checked) => handleToggleEnabled(provider, checked)}
              onProbe={() => handleQuickProbe(provider)}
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
        onChanged={() => {
          void loadRef.current()
          onChangedRef.current?.()
        }}
      />

      <PelagoModelFabricAddDialog
        open={addDialog.open}
        initialPresetId={addDialog.presetId}
        autoProbeMagpie={addDialog.autoProbe}
        existingIds={existingIds}
        target={target}
        onOpenChange={(open) => setAddDialog((prev) => ({ ...prev, open }))}
        onPartialSave={(saved) => upsertLocal(saved, targetKey)}
        onCreated={(created, check) => {
          upsertLocal(created, targetKey)
          if (checkNeedsSettings(check)) {
            setCheckToFix(check)
            setSelectedId(created.id)
          }
        }}
      />

      <PelagoModelFabricProviderSheet
        provider={selectedProvider}
        initialCheck={checkToFix}
        targetKey={targetKey}
        inUseCount={selectedProvider ? (status?.inUseByProvider[selectedProvider.id] ?? 0) : 0}
        target={target}
        offline={offline}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedId(null)
            setCheckToFix(null)
          }
        }}
        onUpdated={(next) => {
          clearProbeStatus(next.id)
          upsertLocal(next, targetKey)
        }}
        onDeleted={(id) => {
          clearProbeStatus(id)
          setProviders((prev) => prev.filter((p) => p.id !== id))
          setSelectedId(null)
          setCheckToFix(null)
          void loadRef.current()
          onChangedRef.current?.()
        }}
      />
    </section>
  )
}

export function PelagoModelFabricSection({
  target,
  offline,
  refreshSignal = 0,
  onChanged
}: {
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  refreshSignal?: number
  onChanged?: () => void
}): React.JSX.Element {
  const targetKey = modelFabricTargetKey(target)
  return (
    <ModelFabricSectionBody
      key={targetKey}
      target={target}
      targetKey={targetKey}
      offline={offline}
      refreshSignal={refreshSignal}
      onChanged={onChanged}
    />
  )
}

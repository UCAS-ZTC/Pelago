// Endpoint, protocol, auth-header, private-LAN, failover & probe/sync form inside Provider Sheet.
import React, { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  getModelFabricPreset,
  resolvePresetProtocolDefaults
} from '../../../../../../shared/model-fabric/model-fabric-presets'
import {
  MODEL_FABRIC_AUTH_MODES,
  MODEL_FABRIC_PROTOCOLS,
  type ModelFabricAuthMode,
  type ModelFabricCacheAffinityMode,
  type ModelFabricProbeResult,
  type ModelFabricProtocol,
  type ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { normalizeProviderBaseUrl } from '../../../../../../shared/model-fabric/model-fabric-url-normalization'
import {
  probeModelFabricEndpoint,
  syncModelFabricModels,
  upsertModelFabricProvider
} from './pelago-model-fabric-client'
import {
  DESTRUCTIVE_TEXT_CLASS,
  localizeUrlValidationReason,
  modelFabricAuthModeLabel,
  modelFabricLearnedHeaderLabel,
  modelFabricProtocolLabel,
  parseModelFabricAuthMode,
  parseModelFabricProtocol
} from './pelago-model-fabric-labels'
import { PelagoModelFabricEndpointActions } from './PelagoModelFabricMagpieProbeBox'
import { PelagoModelFabricCacheAffinitySelect } from './PelagoModelFabricRoutingSelects'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export function PelagoModelFabricEndpointForm({
  provider,
  target,
  offline,
  onDirtyChange,
  onUpdated
}: {
  provider: ModelFabricProvider
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  onDirtyChange?: (dirty: boolean) => void
  onUpdated: (next: ModelFabricProvider) => void
}): React.JSX.Element {
  const t = useTranslate()
  const preset = getModelFabricPreset(provider.presetId)
  const [label, setLabel] = useState(provider.label)
  const [protocol, setProtocol] = useState<ModelFabricProtocol>(provider.protocol)
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl)
  const [authMode, setAuthMode] = useState<ModelFabricAuthMode>(provider.authHeaderMode)
  const [enabled, setEnabled] = useState(provider.enabled)
  const [allowPrivate, setAllowPrivate] = useState(Boolean(provider.allowPrivateNetwork))
  const [cooldownSec, setCooldownSec] = useState(
    String(Math.round(provider.failover.cooldownMs / 1000))
  )
  const [maxAttempts, setMaxAttempts] = useState(String(provider.failover.maxAttempts))
  const [cacheAffinity, setCacheAffinity] = useState<ModelFabricCacheAffinityMode | 'auto'>(
    provider.cacheAffinity ?? 'auto'
  )
  const [saving, setSaving] = useState(false)
  const [probing, setProbing] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [probeResult, setProbeResult] = useState<ModelFabricProbeResult | null>(null)
  const urlTouchedRef = useRef(false)
  const authTouchedRef = useRef(false)

  const norm = baseUrl.trim() ? normalizeProviderBaseUrl(baseUrl, protocol) : null
  const isEndpointDirty =
    !norm?.ok ||
    norm.normalized !== provider.baseUrl ||
    protocol !== provider.protocol ||
    authMode !== provider.authHeaderMode ||
    allowPrivate !== Boolean(provider.allowPrivateNetwork)
  const isMetaDirty =
    label.trim() !== provider.label ||
    isEndpointDirty ||
    enabled !== provider.enabled ||
    Number(cooldownSec) * 1000 !== provider.failover.cooldownMs ||
    Number(maxAttempts) !== provider.failover.maxAttempts ||
    (cacheAffinity === 'auto' ? undefined : cacheAffinity) !== provider.cacheAffinity
  const busy = saving || probing || syncing || Boolean(offline)

  useEffect(() => {
    onDirtyChange?.(isMetaDirty)
  }, [isMetaDirty, onDirtyChange])

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

  const handleProtocolChange = (raw: string) => {
    const nextProto = parseModelFabricProtocol(raw)
    if (!nextProto) {
      return
    }
    const defaults = resolvePresetProtocolDefaults(preset, nextProto)
    const currentDefault = resolvePresetProtocolDefaults(preset, protocol)
    setProtocol(nextProto)
    if (!urlTouchedRef.current && defaults.baseUrl && baseUrl === currentDefault.baseUrl) {
      setBaseUrl(defaults.baseUrl)
    }
    if (!authTouchedRef.current && authMode === currentDefault.authHeaderMode) {
      setAuthMode(defaults.authHeaderMode)
    }
  }

  const runOp = (
    setFlag: (on: boolean) => void,
    fallbackMsg: string,
    work: () => Promise<void>
  ) => {
    setFlag(true)
    void runWithFinally(
      async () => {
        try {
          await work()
        } catch (err: unknown) {
          toast.error(err instanceof Error ? err.message : fallbackMsg)
        }
      },
      () => setFlag(false)
    )
  }

  const handleSave = () => {
    if (!norm?.ok || !label.trim()) {
      return
    }
    const cdMs = Math.max(1_000, Math.min(3_600_000, Math.round((Number(cooldownSec) || 60) * 1000)))
    const attempts = Math.max(1, Math.min(32, Math.round(Number(maxAttempts) || 3)))
    runOp(
      setSaving,
      t('pelago.modelFabric.sheet.saveFailed', 'Could not save provider settings.'),
      async () => {
        const res = await upsertModelFabricProvider(
          {
            id: provider.id,
            label: label.trim(),
            presetId: provider.presetId,
            protocol,
            baseUrl: norm.normalized,
            authHeaderMode: authMode,
            enabled,
            allowPrivateNetwork: allowPrivate,
            cacheAffinity: cacheAffinity === 'auto' ? null : cacheAffinity,
            failover: { cooldownMs: cdMs, maxAttempts: attempts }
          },
          target
        )
        setBaseUrl(res.provider.baseUrl)
        setCooldownSec(String(Math.round(res.provider.failover.cooldownMs / 1000)))
        setMaxAttempts(String(res.provider.failover.maxAttempts))
        setCacheAffinity(res.provider.cacheAffinity ?? 'auto')
        onUpdated(res.provider)
        toast.success(t('pelago.modelFabric.sheet.saved', 'Provider settings saved.'))
      }
    )
  }

  const handleProbe = () =>
    runOp(
      setProbing,
      t('pelago.modelFabric.sheet.probeFail', 'Connection test failed.'),
      async () => {
        const res = await probeModelFabricEndpoint({ providerId: provider.id }, target)
        setProbeResult(res)
        if (res.ok) {
          toast.success(
            t('pelago.modelFabric.sheet.probeOk', 'Connected in {{ms}} ms ({{count}} models).', {
              ms: res.latencyMs,
              count: res.discoveredModels.length
            })
          )
        } else {
          toast.error(
            res.error ?? t('pelago.modelFabric.sheet.probeFail', 'Connection test failed.')
          )
        }
      }
    )

  const handleSync = () =>
    runOp(setSyncing, t('pelago.modelFabric.sheet.syncFail', 'Model sync failed.'), async () => {
      const res = await syncModelFabricModels(provider.id, target)
      setProbeResult(res.probe)
      if (res.probe.ok) {
        onUpdated(res.provider)
        toast.success(
          t('pelago.modelFabric.sheet.syncOk', 'Synced {{count}} model(s) from endpoint.', {
            count: res.probe.discoveredModels.length
          })
        )
      } else {
        toast.error(res.probe.error ?? t('pelago.modelFabric.sheet.syncFail', 'Model sync failed.'))
      }
    })

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground">
          {t('pelago.modelFabric.sheet.endpointTitle', 'Endpoint & Failover')}
        </span>
        <div className="flex items-center gap-2">
          <Label htmlFor="pmf-sheet-enabled" variant="settings">
            {enabled
              ? t('pelago.modelFabric.state.enabled', 'Enabled')
              : t('pelago.modelFabric.state.disabled', 'Disabled')}
          </Label>
          <Switch
            id="pmf-sheet-enabled"
            size="compact"
            checked={enabled}
            disabled={busy}
            onCheckedChange={setEnabled}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <Label htmlFor="pmf-sheet-label" variant="settings">
            {t('pelago.modelFabric.field.label', 'Name')}
          </Label>
          <Input
            id="pmf-sheet-label"
            density="compact"
            maxLength={80}
            disabled={busy}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor="pmf-sheet-proto" variant="settings">
            {t('pelago.modelFabric.field.protocol', 'Wire Protocol')}
          </Label>
          <Select value={protocol} disabled={busy} onValueChange={handleProtocolChange}>
            <SelectTrigger id="pmf-sheet-proto" size="xs" density="compact" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MODEL_FABRIC_PROTOCOLS.map((p) => (
                <SelectItem key={p} value={p}>
                  {modelFabricProtocolLabel(t, p)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="pmf-sheet-url" variant="settings">
          {t('pelago.modelFabric.field.baseUrl', 'Base URL')}
        </Label>
        <Input
          id="pmf-sheet-url"
          variant="code"
          density="compact"
          spellCheck={false}
          disabled={busy}
          aria-invalid={Boolean(norm && !norm.ok) || undefined}
          value={baseUrl}
          onChange={(e) => {
            urlTouchedRef.current = true
            setBaseUrl(e.target.value)
          }}
        />
        {norm && !norm.ok ? (
          <p role="alert" className={cn('text-3xs', DESTRUCTIVE_TEXT_CLASS)}>
            {localizeUrlValidationReason(t, norm.reason)}
          </p>
        ) : norm?.ok && norm.strippedSuffix ? (
          <p className="font-mono text-3xs text-muted-foreground">
            {t('pelago.modelFabric.field.normalizedHint', 'Normalized → {{url}}', {
              url: norm.normalized
            })}
          </p>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1">
            <Label htmlFor="pmf-sheet-auth" variant="settings">
              {t('pelago.modelFabric.field.authMode', 'Auth Header')}
            </Label>
            {provider.authHeaderMode === 'auto' && provider.learnedAuthHeader ? (
              <Badge variant="secondary">
                <span className="text-3xs">
                  {modelFabricLearnedHeaderLabel(provider.learnedAuthHeader)}
                </span>
              </Badge>
            ) : null}
          </div>
          <Select
            value={authMode}
            disabled={busy}
            onValueChange={(v) => {
              const parsed = parseModelFabricAuthMode(v)
              if (parsed) {
                authTouchedRef.current = true
                setAuthMode(parsed)
              }
            }}
          >
            <SelectTrigger id="pmf-sheet-auth" size="xs" density="compact" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MODEL_FABRIC_AUTH_MODES.map((m) => (
                <SelectItem key={m} value={m}>
                  {modelFabricAuthModeLabel(t, m)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor="pmf-sheet-cd" variant="settings">
            {t('pelago.modelFabric.field.cooldownSec', 'Cooldown (s)')}
          </Label>
          <Input
            id="pmf-sheet-cd"
            type="number"
            variant="code"
            min={1}
            max={3600}
            density="compact"
            disabled={busy}
            value={cooldownSec}
            onChange={(e) => setCooldownSec(e.target.value)}
          />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor="pmf-sheet-attempts" variant="settings">
            {t('pelago.modelFabric.field.maxAttempts', 'Max attempts')}
          </Label>
          <Input
            id="pmf-sheet-attempts"
            type="number"
            variant="code"
            min={1}
            max={32}
            density="compact"
            disabled={busy}
            value={maxAttempts}
            onChange={(e) => setMaxAttempts(e.target.value)}
          />
        </div>
      </div>

      <PelagoModelFabricCacheAffinitySelect
        id="pmf-sheet-affinity"
        value={cacheAffinity}
        strategy={provider.keyStrategy ?? 'order'}
        disabled={busy}
        onChange={setCacheAffinity}
      />

      <div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-background/60 px-2.5 py-2">
        <div className="min-w-0 space-y-0.5">
          <Label htmlFor="pmf-sheet-private" variant="control">
            <span className="text-2xs font-medium text-foreground">
              {t('pelago.modelFabric.field.allowPrivate', 'Allow private LAN addresses')}
            </span>
          </Label>
          <p className="text-3xs text-muted-foreground">
            {t(
              'pelago.modelFabric.field.allowPrivateHint',
              'Enable only for self-hosted RFC1918/Tailscale gateways. Cloud IMDS stays blocked.'
            )}
          </p>
        </div>
        <Switch
          id="pmf-sheet-private"
          size="compact"
          checked={allowPrivate}
          disabled={busy}
          onCheckedChange={setAllowPrivate}
        />
      </div>

      <PelagoModelFabricEndpointActions
        busy={busy}
        saving={saving}
        probing={probing}
        syncing={syncing}
        isEndpointDirty={isEndpointDirty}
        isMetaDirty={isMetaDirty}
        canSave={Boolean(norm?.ok && label.trim())}
        probeResult={probeResult}
        onProbe={handleProbe}
        onSync={handleSync}
        onSave={handleSave}
      />
    </section>
  )
}

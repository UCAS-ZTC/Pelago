// Connection settings of a provider: name, address and key first, expert fields folded away, tried on save.
import React, { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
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
import { parseBatchApiKeys } from '../../../../../../shared/model-fabric/model-fabric-batch-keys'
import { inspectProviderKeyOriginBinding } from '../../../../../../shared/model-fabric/model-fabric-key-origin-binding'
import {
  getModelFabricPreset,
  resolvePresetProtocolDefaults
} from '../../../../../../shared/model-fabric/model-fabric-presets'
import {
  MODEL_FABRIC_PROTOCOLS,
  type ModelFabricAuthMode,
  type ModelFabricCacheAffinityMode,
  type ModelFabricProtocol,
  type ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { normalizeProviderBaseUrl } from '../../../../../../shared/model-fabric/model-fabric-url-normalization'
import { checkSavedProvider, formatBatchKeyValidationError } from './pelago-model-fabric-add-submit'
import {
  describeModelFabricCheck,
  type ModelFabricCheck,
  toastModelFabricCheck
} from './pelago-model-fabric-check'
import { syncModelFabricModels } from './pelago-model-fabric-client'
import { saveModelFabricEndpoint } from './pelago-model-fabric-endpoint-save'
import {
  DESTRUCTIVE_TEXT_CLASS,
  localizeUrlValidationReason,
  modelFabricProtocolLabel,
  parseModelFabricProtocol
} from './pelago-model-fabric-labels'
import { PelagoModelFabricCheckNotice } from './PelagoModelFabricCheckNotice'
import { PelagoModelFabricEndpointAdvanced } from './PelagoModelFabricEndpointAdvanced'
import { PelagoModelFabricEndpointActions } from './PelagoModelFabricMagpieProbeBox'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export function PelagoModelFabricEndpointForm({
  provider,
  initialCheck = null,
  target,
  offline,
  onDirtyChange,
  onUpdated
}: {
  provider: ModelFabricProvider
  /** What the check found that brought the reader here. */
  initialCheck?: ModelFabricCheck | null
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
  const [check, setCheck] = useState<ModelFabricCheck | null>(initialCheck)
  const [newKey, setNewKey] = useState('')
  const urlTouchedRef = useRef(false)
  const authTouchedRef = useRef(false)

  const norm = baseUrl.trim() ? normalizeProviderBaseUrl(baseUrl, protocol) : null
  const isEndpointDirty =
    !norm?.ok ||
    norm.normalized !== provider.baseUrl ||
    protocol !== provider.protocol ||
    authMode !== provider.authHeaderMode ||
    allowPrivate !== Boolean(provider.allowPrivateNetwork)
  const keysDropped =
    Boolean(norm?.ok) &&
    inspectProviderKeyOriginBinding(provider, {
      baseUrl: norm?.ok ? norm.normalized : provider.baseUrl,
      protocol,
      authHeaderMode: authMode,
      allowPrivateNetwork: allowPrivate
    }).requiresKeyReset
  const needsKey = authMode !== 'none' && (keysDropped || provider.keys.length === 0)
  const typedKey = needsKey && newKey.trim() ? parseBatchApiKeys(newKey, 1) : null
  const keyProblem = typedKey ? formatBatchKeyValidationError(typedKey, false, t) : null
  const keyToSave = keyProblem ? null : (typedKey?.keys[0] ?? null)
  const isMetaDirty =
    typedKey !== null ||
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

  const showCheck = (next: ModelFabricCheck) => {
    setCheck(next)
    if (next.issue === null) {
      toastModelFabricCheck(next)
    }
  }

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

  const canSave =
    Boolean(norm?.ok && label.trim()) &&
    !keyProblem &&
    !(needsKey && keysDropped && keyToSave === null)
  const tryOnSave = enabled && (isEndpointDirty || keyToSave !== null)

  const handleSave = () => {
    if (!norm?.ok || !canSave) {
      return
    }
    const cdMs = Math.max(1_000, Math.min(3_600_000, Math.round((Number(cooldownSec) || 60) * 1000)))
    const attempts = Math.max(1, Math.min(32, Math.round(Number(maxAttempts) || 3)))
    runOp(
      setSaving,
      t('pelago.modelFabric.sheet.saveFailed', 'Could not save the settings.'),
      async () => {
        const res = await saveModelFabricEndpoint({
          input: {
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
          dropSavedKeys: keysDropped,
          newKey: keyToSave,
          tryIt: tryOnSave,
          target,
          t
        })
        setBaseUrl(res.provider.baseUrl)
        setCooldownSec(String(Math.round(res.provider.failover.cooldownMs / 1000)))
        setMaxAttempts(String(res.provider.failover.maxAttempts))
        setCacheAffinity(res.provider.cacheAffinity ?? 'auto')
        onUpdated(res.provider)
        if (res.keyError) {
          throw new Error(res.keyError)
        }
        if (res.provider.keys.length > 0) {
          setNewKey('')
        }
        if (res.check) {
          showCheck(res.check)
        } else {
          toast.success(t('pelago.modelFabric.sheet.saved', 'Settings saved.'))
        }
      }
    )
  }

  const handleProbe = () =>
    runOp(
      setProbing,
      t('pelago.modelFabric.sheet.probeFail', 'The connection could not be tested.'),
      async () => {
        const res = await checkSavedProvider(provider, target, t)
        onUpdated(res.provider)
        showCheck(res.check)
      }
    )

  const handleSync = () =>
    runOp(setSyncing, t('pelago.modelFabric.sheet.syncFail', 'Could not update the model list.'), async () => {
      const res = await syncModelFabricModels(provider.id, target)
      const current = res.probe.ok ? res.provider : provider
      setCheck(describeModelFabricCheck(t, current, res.probe))
      if (res.probe.ok) {
        onUpdated(current)
        toast.success(
          t('pelago.modelFabric.sheet.syncOk', 'The model list is up to date: {{count}} models.', {
            count: res.probe.discoveredModels.length
          })
        )
      }
    })

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground">
          {t('pelago.modelFabric.sheet.endpointTitle', 'Connection')}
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

      <PelagoModelFabricCheckNotice check={check} />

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
            {t('pelago.modelFabric.field.protocol', 'API format')}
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
          {t('pelago.modelFabric.field.baseUrl', 'Address (Base URL)')}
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

      {needsKey ? (
        <div className="space-y-1">
          <Label htmlFor="pmf-sheet-key" variant="settings">
            {t('pelago.modelFabric.keys.secretField', 'API key')}
          </Label>
          {keysDropped ? (
            <p role="status" className="text-2xs text-foreground">
              {t(
                'pelago.modelFabric.sheet.keysStayBehind',
                'You changed the connection. For your safety, the saved key is not sent to the new address and is deleted when you save. Enter the key for the new address.'
              )}
            </p>
          ) : null}
          <Input
            id="pmf-sheet-key"
            type="password"
            variant="code"
            density="compact"
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            aria-invalid={Boolean(keyProblem) || undefined}
            value={newKey}
            placeholder="sk-..."
            onChange={(e) => setNewKey(e.target.value)}
          />
          {keyProblem ? (
            <p role="alert" className={cn('text-3xs', DESTRUCTIVE_TEXT_CLASS)}>
              {keyProblem}
            </p>
          ) : null}
        </div>
      ) : keysDropped ? (
        <p role="status" className="text-2xs text-foreground">
          {t(
            'pelago.modelFabric.sheet.keysDropped',
            'You changed the connection. The saved key is deleted when you save.'
          )}
        </p>
      ) : null}

      <PelagoModelFabricEndpointAdvanced
        provider={provider}
        check={check}
        busy={busy}
        authMode={authMode}
        cooldownSec={cooldownSec}
        maxAttempts={maxAttempts}
        cacheAffinity={cacheAffinity}
        allowPrivate={allowPrivate}
        onAuthModeChange={(next) => {
          authTouchedRef.current = true
          setAuthMode(next)
        }}
        onCooldownSecChange={setCooldownSec}
        onMaxAttemptsChange={setMaxAttempts}
        onCacheAffinityChange={setCacheAffinity}
        onAllowPrivateChange={setAllowPrivate}
      />

      <PelagoModelFabricEndpointActions
        busy={busy}
        saving={saving}
        probing={probing}
        syncing={syncing}
        isEndpointDirty={isEndpointDirty}
        isMetaDirty={isMetaDirty}
        canSave={canSave}
        checkOnSave={tryOnSave}
        onProbe={handleProbe}
        onSync={handleSync}
        onSave={handleSave}
      />
    </section>
  )
}

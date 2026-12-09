// One-click Add Provider dialog featuring Local Magpie auto-detect & 13 curated presets.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  getModelFabricPreset,
  resolvePresetProtocolDefaults
} from '../../../../../../shared/model-fabric/model-fabric-presets'
import {
  validateRawApiKey,
  type ModelFabricAuthMode,
  type ModelFabricModelEntry,
  type ModelFabricPresetId,
  type ModelFabricProtocol,
  type ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { normalizeProviderBaseUrl } from '../../../../../../shared/model-fabric/model-fabric-url-normalization'
import {
  addModelFabricKey,
  detectLocalMagpieProvider,
  upsertModelFabricProvider,
  type LocalMagpieDetectionResult
} from './pelago-model-fabric-client'
import {
  buildUniqueProviderId,
  localizeKeyValidationError,
  modelFabricPresetLabel,
  parseModelFabricProtocol
} from './pelago-model-fabric-labels'
import { PelagoModelFabricAddFields } from './PelagoModelFabricAddFields'
import {
  PelagoModelFabricMagpieProbeBox,
  PelagoModelFabricPresetGrid,
  isValidTcpPortText
} from './PelagoModelFabricMagpieProbeBox'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

function AddProviderFormBody({
  initialPresetId,
  autoProbeMagpie,
  existingIds,
  target,
  onSavingChange,
  onCancel,
  onPartialSave,
  onCreated
}: {
  initialPresetId: ModelFabricPresetId
  autoProbeMagpie: boolean
  existingIds: ReadonlySet<string>
  target?: ZtcSharedRuntimeTarget
  onSavingChange: (saving: boolean) => void
  onCancel: () => void
  onPartialSave: (provider: ModelFabricProvider) => void
  onCreated: (provider: ModelFabricProvider) => void
}): React.JSX.Element {
  const t = useTranslate()
  const initPreset = getModelFabricPreset(initialPresetId)
  const [presetId, setPresetId] = useState<ModelFabricPresetId>(initPreset.id)
  const [label, setLabel] = useState(() => modelFabricPresetLabel(t, initPreset))
  const [protocol, setProtocol] = useState<ModelFabricProtocol>(initPreset.defaultProtocol)
  const [baseUrl, setBaseUrl] = useState(initPreset.defaultBaseUrl)
  const [authMode, setAuthMode] = useState<ModelFabricAuthMode>(initPreset.defaultAuthMode)
  const [apiKey, setApiKey] = useState('')
  const [magpiePort, setMagpiePort] = useState('3425')
  const [detecting, setDetecting] = useState(false)
  const [magpieResult, setMagpieResult] = useState<LocalMagpieDetectionResult | null>(null)
  const [saving, setSaving] = useState(false)
  const urlTouchedRef = useRef(false)
  const authTouchedRef = useRef(false)
  const labelTouchedRef = useRef(false)
  const presetIdRef = useRef(initPreset.id)
  const probeSeqRef = useRef(0)
  const mountedRef = useRef(true)
  const createdIdRef = useRef<string | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      probeSeqRef.current += 1
    }
  }, [])

  const preset = getModelFabricPreset(presetId)
  const norm = baseUrl.trim() ? normalizeProviderBaseUrl(baseUrl, protocol) : null
  const rawKeyErr = apiKey.length > 0 ? validateRawApiKey(apiKey) : null
  const keyErr = rawKeyErr ? localizeKeyValidationError(t, rawKeyErr) : null

  const runMagpieProbe = useCallback(
    async (portText: string, tokenText: string) => {
      const port = isValidTcpPortText(portText) ? Number(portText.trim()) : 3425
      const seq = ++probeSeqRef.current
      setDetecting(true)
      await runWithFinally(
        async () => {
          try {
            const res = await detectLocalMagpieProvider(
              { port, ...(tokenText.trim() ? { apiKey: tokenText.trim() } : {}) },
              target
            )
            if (
              !mountedRef.current ||
              probeSeqRef.current !== seq ||
              presetIdRef.current !== 'magpie-local'
            ) {
              return
            }
            setMagpieResult(res)
            if (!urlTouchedRef.current) {
              setBaseUrl(res.baseUrl)
            }
            if (tokenText.trim() && !authTouchedRef.current) {
              setAuthMode('bearer')
            }
          } catch (err: unknown) {
            if (
              !mountedRef.current ||
              probeSeqRef.current !== seq ||
              presetIdRef.current !== 'magpie-local'
            ) {
              return
            }
            setMagpieResult({
              detected: false,
              baseUrl: `http://127.0.0.1:${port}`,
              latencyMs: 0,
              models: [],
              routeGroupCount: 0,
              error:
                err instanceof Error
                  ? err.message
                  : t('pelago.modelFabric.magpie.detectFailed', 'Detection failed.')
            })
          }
        },
        () => {
          if (mountedRef.current && probeSeqRef.current === seq) {
            setDetecting(false)
          }
        }
      )
    },
    [t, target]
  )

  useEffect(() => {
    if (autoProbeMagpie && initialPresetId === 'magpie-local') {
      void runMagpieProbe('3425', '')
    }
  }, [autoProbeMagpie, initialPresetId, runMagpieProbe])

  const applyPreset = (nextId: ModelFabricPresetId) => {
    const next = getModelFabricPreset(nextId)
    probeSeqRef.current += 1
    presetIdRef.current = next.id
    createdIdRef.current = null
    setDetecting(false)
    setPresetId(next.id)
    setLabel(modelFabricPresetLabel(t, next))
    setProtocol(next.defaultProtocol)
    setBaseUrl(next.defaultBaseUrl)
    setAuthMode(next.defaultAuthMode)
    // Clear unsaved API key when switching presets so cloud secrets are never sent to loopback probes.
    setApiKey('')
    setMagpieResult(null)
    urlTouchedRef.current = false
    authTouchedRef.current = false
    labelTouchedRef.current = false
  }

  const handleProtocolChange = (raw: string) => {
    const nextProto = parseModelFabricProtocol(raw)
    if (!nextProto) {
      return
    }
    setProtocol(nextProto)
    const defaults = resolvePresetProtocolDefaults(preset, nextProto)
    if (!urlTouchedRef.current && defaults.baseUrl) {
      setBaseUrl(defaults.baseUrl)
    }
    if (!authTouchedRef.current) {
      setAuthMode(defaults.authHeaderMode)
    }
  }

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!norm?.ok || rawKeyErr || !label.trim()) {
      return
    }
    const seededModels: ModelFabricModelEntry[] =
      presetId === 'magpie-local' && magpieResult?.detected && magpieResult.models.length > 0
        ? magpieResult.models
        : preset.suggestedModels.map((id) => ({ id, discovered: false }))
    const effectiveAuth: ModelFabricAuthMode =
      presetId === 'magpie-local' && apiKey.trim() && !authTouchedRef.current ? 'bearer' : authMode
    const id =
      createdIdRef.current ??
      buildUniqueProviderId(labelTouchedRef.current ? label.trim() : preset.id, existingIds)
    setSaving(true)
    onSavingChange(true)
    void runWithFinally(
      async () => {
        try {
          const created = await upsertModelFabricProvider(
            {
              id,
              label: label.trim(),
              presetId,
              protocol,
              baseUrl: norm.normalized,
              authHeaderMode: effectiveAuth,
              enabled: true,
              models: seededModels
            },
            target
          )
          createdIdRef.current = created.provider.id
          let finalProvider = created.provider
          if (apiKey.trim()) {
            try {
              const withKey = await addModelFabricKey(
                {
                  providerId: created.provider.id,
                  label: t('pelago.modelFabric.keys.defaultPrimaryLabel', 'Primary'),
                  secret: apiKey.trim()
                },
                target
              )
              finalProvider = withKey.provider
            } catch (keyError: unknown) {
              // Surface the partially created keyless provider immediately and keep its ID for retry.
              onPartialSave(created.provider)
              toast.error(
                keyError instanceof Error
                  ? keyError.message
                  : t('pelago.modelFabric.add.createFailed', 'Could not add provider.')
              )
              return
            }
          }
          setApiKey('')
          onCreated(finalProvider)
          toast.success(
            t('pelago.modelFabric.add.createdToast', 'Provider "{{label}}" added.', {
              label: finalProvider.label
            })
          )
        } catch (err: unknown) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.modelFabric.add.createFailed', 'Could not add provider.')
          )
        }
      },
      () => {
        if (mountedRef.current) {
          setSaving(false)
        }
        onSavingChange(false)
      }
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3.5">
      <PelagoModelFabricPresetGrid selectedId={presetId} disabled={saving} onSelect={applyPreset} />
      {presetId === 'magpie-local' ? (
        <PelagoModelFabricMagpieProbeBox
          port={magpiePort}
          detecting={detecting}
          disabled={saving}
          result={magpieResult}
          onPortChange={(nextPort) => {
            setMagpiePort(nextPort)
            if (!urlTouchedRef.current && isValidTcpPortText(nextPort)) {
              setBaseUrl(`http://127.0.0.1:${Number(nextPort.trim())}`)
            }
          }}
          onProbe={() => void runMagpieProbe(magpiePort, apiKey)}
        />
      ) : null}

      <PelagoModelFabricAddFields
        preset={preset}
        label={label}
        protocol={protocol}
        baseUrl={baseUrl}
        authMode={authMode}
        apiKey={apiKey}
        norm={norm}
        keyErr={keyErr}
        disabled={saving}
        onLabelChange={(next) => {
          labelTouchedRef.current = true
          setLabel(next)
        }}
        onProtocolChange={handleProtocolChange}
        onBaseUrlChange={(next) => {
          urlTouchedRef.current = true
          setBaseUrl(next)
        }}
        onAuthModeChange={(next) => {
          authTouchedRef.current = true
          setAuthMode(next)
        }}
        onApiKeyChange={setApiKey}
      />

      <DialogFooter>
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onCancel}>
          {t('pelago.common.cancel', 'Cancel')}
        </Button>
        <Button
          type="submit"
          size="sm"
          disabled={saving || !label.trim() || !norm?.ok || Boolean(rawKeyErr)}
        >
          {saving ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : null}
          <span>{t('pelago.modelFabric.add.submitBtn', 'Add provider')}</span>
        </Button>
      </DialogFooter>
    </form>
  )
}

export function PelagoModelFabricAddDialog({
  open,
  initialPresetId = 'magpie-local',
  autoProbeMagpie = false,
  existingIds,
  target,
  onOpenChange,
  onPartialSave,
  onCreated
}: {
  open: boolean
  initialPresetId?: ModelFabricPresetId
  autoProbeMagpie?: boolean
  existingIds: ReadonlySet<string>
  target?: ZtcSharedRuntimeTarget
  onOpenChange: (open: boolean) => void
  onPartialSave: (provider: ModelFabricProvider) => void
  onCreated: (provider: ModelFabricProvider) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  return (
    <Dialog open={open} onOpenChange={(next) => (!saving ? onOpenChange(next) : undefined)}>
      <DialogContent scrollable className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('pelago.modelFabric.add.title', 'Add Model Provider')}</DialogTitle>
          <DialogDescription>
            {t(
              'pelago.modelFabric.add.desc',
              'Connect a local Magpie gateway or add an encrypted BYOK endpoint.'
            )}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <AddProviderFormBody
            key={`${initialPresetId}:${String(autoProbeMagpie)}`}
            initialPresetId={initialPresetId}
            autoProbeMagpie={autoProbeMagpie}
            existingIds={existingIds}
            target={target}
            onSavingChange={setSaving}
            onCancel={() => onOpenChange(false)}
            onPartialSave={onPartialSave}
            onCreated={(provider) => {
              onCreated(provider)
              onOpenChange(false)
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

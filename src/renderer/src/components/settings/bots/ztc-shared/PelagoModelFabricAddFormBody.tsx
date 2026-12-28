// Scrollable form body with pinned footer for PelagoModelFabricAddDialog.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  getModelFabricPreset,
  resolvePresetProtocolDefaults
} from '../../../../../../shared/model-fabric/model-fabric-presets'
import {
  parseBatchApiKeys,
  scrubSubmittedSecrets
} from '../../../../../../shared/model-fabric/model-fabric-batch-keys'
import {
  MODEL_FABRIC_MAX_KEYS_PER_PROVIDER,
  type ModelFabricAuthMode,
  type ModelFabricModelEntry,
  type ModelFabricPresetId,
  type ModelFabricProtocol,
  type ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { normalizeProviderBaseUrl } from '../../../../../../shared/model-fabric/model-fabric-url-normalization'
import {
  detectLocalMagpieProvider,
  type LocalMagpieDetectionResult
} from './pelago-model-fabric-client'
import {
  formatBatchKeyValidationError,
  saveNewModelFabricProvider
} from './pelago-model-fabric-add-submit'
import {
  checkNeedsSettings,
  type ModelFabricCheck,
  toastModelFabricCheck
} from './pelago-model-fabric-check'
import {
  buildUniqueProviderId,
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

export function PelagoModelFabricAddFormBody({
  initialPresetId,
  autoProbeMagpie,
  existingIds,
  target,
  onSavingChange,
  onDirtyChange,
  onCancel,
  onPartialSave,
  onCreated
}: {
  initialPresetId: ModelFabricPresetId
  autoProbeMagpie: boolean
  existingIds: ReadonlySet<string>
  target?: ZtcSharedRuntimeTarget
  onSavingChange: (saving: boolean) => void
  onDirtyChange: (dirty: boolean) => void
  onCancel: () => void
  onPartialSave: (provider: ModelFabricProvider) => void
  onCreated: (provider: ModelFabricProvider, check: ModelFabricCheck) => void
}): React.JSX.Element {
  const t = useTranslate()
  const initPreset = getModelFabricPreset(initialPresetId)
  const [presetId, setPresetId] = useState<ModelFabricPresetId>(initPreset.id)
  const [label, setLabel] = useState(() => modelFabricPresetLabel(t, initPreset))
  const [protocol, setProtocol] = useState<ModelFabricProtocol>(initPreset.defaultProtocol)
  const [baseUrl, setBaseUrl] = useState(initPreset.defaultBaseUrl)
  const [authMode, setAuthMode] = useState<ModelFabricAuthMode>(initPreset.defaultAuthMode)
  const [allowPrivateNetwork, setAllowPrivateNetwork] = useState(false)
  const [apiKey, setApiKey] = useState('')
  const [multiKeyMode, setMultiKeyMode] = useState(false)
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
  const [savedKeysCount, setSavedKeysCount] = useState(0)
  const [keyProblem, setKeyProblem] = useState<string | null>(null)
  // The provider is saved, but turned this key down.
  const [refusedKey, setRefusedKey] = useState<string | null>(null)

  const preset = getModelFabricPreset(presetId)
  const isDirty =
    (apiKey.trim().length > 0 && apiKey !== refusedKey) ||
    (refusedKey === null &&
      (allowPrivateNetwork ||
        presetId !== initialPresetId ||
        label !== modelFabricPresetLabel(t, preset) ||
        baseUrl !== preset.defaultBaseUrl ||
        protocol !== preset.defaultProtocol ||
        authMode !== preset.defaultAuthMode))

  useEffect(() => {
    onDirtyChange(isDirty)
  }, [isDirty, onDirtyChange])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      probeSeqRef.current += 1
      onSavingChange(false)
      onDirtyChange(false)
    }
  }, [onDirtyChange, onSavingChange])

  const norm = baseUrl.trim() ? normalizeProviderBaseUrl(baseUrl, protocol) : null
  const remainingKeyCap = Math.max(0, MODEL_FABRIC_MAX_KEYS_PER_PROVIDER - savedKeysCount)
  const parsedBatch = useMemo(
    () => parseBatchApiKeys(apiKey, remainingKeyCap),
    [apiKey, remainingKeyCap]
  )
  const keyErr = formatBatchKeyValidationError(parsedBatch, multiKeyMode, t) ?? keyProblem
  const hasKeyValidationError = Boolean(parsedBatch.invalidLine || parsedBatch.overLimit)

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
              error: scrubSubmittedSecrets(
                err instanceof Error
                  ? err.message
                  : t('pelago.modelFabric.magpie.detectFailed', 'Detection failed.'),
                tokenText ? [tokenText] : []
              )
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
    setSavedKeysCount(0)
    setRefusedKey(null)
    setKeyProblem(null)
    setDetecting(false)
    setPresetId(next.id)
    setLabel(modelFabricPresetLabel(t, next))
    setProtocol(next.defaultProtocol)
    setBaseUrl(next.defaultBaseUrl)
    setAuthMode(next.defaultAuthMode)
    setAllowPrivateNetwork(false)
    setApiKey('')
    setMultiKeyMode(false)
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
    if (!norm?.ok || hasKeyValidationError || !label.trim()) {
      return
    }
    const keysToSave = parsedBatch.keys
    const needsKey = preset.requiresApiKey && presetId !== 'custom' && authMode !== 'none'
    if (needsKey && keysToSave.length === 0 && savedKeysCount === 0) {
      setKeyProblem(
        t(
          'pelago.modelFabric.add.keyRequired',
          'Enter an API key first. You get it on the {{label}} website, in your account.',
          { label: modelFabricPresetLabel(t, preset) }
        )
      )
      document.getElementById('pmf-add-key')?.focus()
      return
    }
    setKeyProblem(null)
    const seededModels: ModelFabricModelEntry[] =
      presetId === 'magpie-local' && magpieResult?.detected && magpieResult.models.length > 0
        ? magpieResult.models
        : preset.suggestedModels.map((id) => ({ id, discovered: false }))
    const effectiveAuth: ModelFabricAuthMode =
      presetId === 'magpie-local' && keysToSave.length > 0 && !authTouchedRef.current
        ? 'bearer'
        : authMode
    const isRetry = createdIdRef.current !== null
    const id =
      createdIdRef.current ??
      buildUniqueProviderId(labelTouchedRef.current ? label.trim() : preset.id, existingIds)
    setSaving(true)
    onSavingChange(true)
    void runWithFinally(
      async () => {
        const result = await saveNewModelFabricProvider({
          id,
          isRetry,
          label: label.trim(),
          presetId,
          protocol,
          baseUrl: norm.normalized,
          authHeaderMode: effectiveAuth,
          allowPrivateNetwork,
          seededModels,
          keysToSave,
          target,
          t
        })
        if (!mountedRef.current) {
          return
        }
        if (!result.ok) {
          if (result.partialProvider) {
            setRefusedKey(null)
            createdIdRef.current = result.partialProvider.id
            setSavedKeysCount(result.partialProvider.keys.length)
            onPartialSave(result.partialProvider)
          }
          if (result.remainingKeys) {
            setApiKey(result.remainingKeys.join('\n'))
          }
          toast.error(result.errorMessage)
          return
        }
        createdIdRef.current = result.provider.id
        if (result.check.issue === 'keyRefused') {
          setSavedKeysCount(0)
          setRefusedKey(apiKey)
          setKeyProblem(result.check.text)
          onPartialSave(result.provider)
          return
        }
        setSavedKeysCount(result.provider.keys.length)
        setApiKey('')
        setMultiKeyMode(false)
        onDirtyChange(false)
        onCreated(result.provider, result.check)
        // Otherwise the settings open next and say it there, where it can be fixed.
        if (!checkNeedsSettings(result.check)) {
          toastModelFabricCheck(result.check)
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
    <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="scrollbar-sleek min-h-0 flex-1 space-y-3.5 overflow-y-auto px-6 py-4">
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
            onProbe={() => void runMagpieProbe(magpiePort, parsedBatch.keys[0] ?? '')}
          />
        ) : null}

        <PelagoModelFabricAddFields
          preset={preset}
          label={label}
          protocol={protocol}
          baseUrl={baseUrl}
          authMode={authMode}
          allowPrivateNetwork={allowPrivateNetwork}
          apiKey={apiKey}
          multiKeyMode={multiKeyMode}
          keyBatchCount={parsedBatch.keys.length}
          duplicateCount={parsedBatch.duplicateCount}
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
          onAllowPrivateNetworkChange={setAllowPrivateNetwork}
          onApiKeyChange={(next) => {
            setKeyProblem(null)
            setApiKey(next)
          }}
          onToggleMultiKeyMode={(next) => {
            const targetMode = typeof next === 'boolean' ? next : !multiKeyMode
            if (!targetMode && multiKeyMode) {
              setApiKey(parsedBatch.keys[0] ?? '')
            }
            setMultiKeyMode(targetMode)
          }}
        />
      </div>

      <DialogFooter variant="bar" className="shrink-0">
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onCancel}>
          {refusedKey !== null ? t('pelago.common.close', 'Close') : t('pelago.common.cancel', 'Cancel')}
        </Button>
        <Button
          type="submit"
          size="sm"
          disabled={saving || !label.trim() || !norm?.ok || hasKeyValidationError}
        >
          {saving ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : null}
          <span>
            {saving
              ? t('pelago.modelFabric.add.checking', 'Saving and checking the connection…')
              : t('pelago.modelFabric.add.submitBtn', 'Connect')}
          </span>
        </Button>
      </DialogFooter>
    </form>
  )
}

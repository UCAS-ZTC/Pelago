// RPC target assembly for `pelago.modelFabric.probeProvider` and `detectLocalMagpie`.
import {
  MODEL_FABRIC_MAGPIE_DEFAULT_URL,
  getModelFabricPreset,
  resolvePresetProtocolDefaults
} from '../../shared/model-fabric/model-fabric-presets'
import {
  MODEL_FABRIC_DEFAULT_COOLDOWN_MS,
  MODEL_FABRIC_DEFAULT_MAX_ATTEMPTS,
  type ModelFabricAuthMode,
  type ModelFabricPresetId,
  type ModelFabricProbeResult,
  type ModelFabricProtocol,
  type ModelFabricProvider
} from '../../shared/model-fabric/model-fabric-schemas'
import { normalizeProviderBaseUrl } from '../../shared/model-fabric/model-fabric-url-normalization'
import { probeModelFabricProvider } from './model-fabric-provider-probe'
import type { ModelFabricRuntimeService } from './model-fabric-runtime-service'

export async function runOwnerProviderProbe(
  svc: ModelFabricRuntimeService,
  params: {
    providerId?: string
    presetId?: ModelFabricPresetId
    protocol?: ModelFabricProtocol
    baseUrl?: string
    authHeaderMode?: ModelFabricAuthMode
    apiKey?: string
    allowPrivateNetwork?: boolean
  },
  fail: (message: string) => never
): Promise<ModelFabricProbeResult> {
  const saved = params.providerId ? await svc.store.getProvider(params.providerId) : null
  if (params.providerId && !saved && !params.baseUrl) {
    fail(`Provider "${params.providerId}" not found.`)
  }
  const preset = getModelFabricPreset(params.presetId ?? saved?.presetId ?? 'custom')
  const protocol = params.protocol ?? saved?.protocol ?? preset.defaultProtocol
  const defaults = resolvePresetProtocolDefaults(preset, protocol)
  const norm = normalizeProviderBaseUrl(
    params.baseUrl ?? saved?.baseUrl ?? defaults.baseUrl,
    protocol
  )
  if (!norm.ok) {
    fail(norm.reason)
  }
  const authHeaderMode = params.authHeaderMode ?? saved?.authHeaderMode ?? defaults.authHeaderMode
  // Never transmit saved encrypted vault keys to a modified URL, protocol, auth mode, or escalated private-network flag.
  const effectiveAllowPrivateNetwork =
    params.allowPrivateNetwork !== undefined
      ? params.allowPrivateNetwork
      : saved?.allowPrivateNetwork === true
  const matchesSavedTarget =
    saved !== null &&
    norm.normalized === saved.baseUrl &&
    protocol === saved.protocol &&
    authHeaderMode === saved.authHeaderMode &&
    effectiveAllowPrivateNetwork === (saved.allowPrivateNetwork === true)
  if (saved && !params.apiKey && !matchesSavedTarget && authHeaderMode !== 'none') {
    fail(
      'Provide an explicit API key or save the updated endpoint before probing a changed URL, protocol, auth mode, or private-network setting.'
    )
  }
  const target: ModelFabricProvider = saved
    ? {
        ...saved,
        protocol,
        baseUrl: norm.normalized,
        authHeaderMode,
        ...(params.allowPrivateNetwork !== undefined
          ? { allowPrivateNetwork: params.allowPrivateNetwork }
          : {})
      }
    : {
        id: 'probe',
        label: preset.label,
        presetId: preset.id,
        protocol,
        baseUrl: norm.normalized,
        authHeaderMode,
        enabled: true,
        keys: [],
        models: [],
        failover: {
          cooldownMs: MODEL_FABRIC_DEFAULT_COOLDOWN_MS,
          maxAttempts: MODEL_FABRIC_DEFAULT_MAX_ATTEMPTS
        },
        ...(params.allowPrivateNetwork ? { allowPrivateNetwork: true } : {}),
        createdAt: 0,
        updatedAt: 0
      }
  const keys = params.apiKey
    ? [{ keyId: 'adhoc', label: 'Probe', secret: params.apiKey }]
    : matchesSavedTarget
      ? await svc.store.resolveActiveKeySecrets(saved.id)
      : []
  return probeModelFabricProvider({
    provider: target,
    keys,
    store: matchesSavedTarget ? svc.store : undefined
  })
}

export async function runLocalMagpieDetection(params: { port?: number; apiKey?: string }) {
  const port = params.port ?? 3425
  const baseUrl = port === 3425 ? MODEL_FABRIC_MAGPIE_DEFAULT_URL : `http://127.0.0.1:${port}`
  const rawKey = params.apiKey?.trim() ?? ''
  const probe = await probeModelFabricProvider({
    provider: {
      id: 'magpie-probe',
      label: 'Model Routing Center (Local)',
      presetId: 'magpie-local',
      protocol: 'openai-chat',
      baseUrl,
      authHeaderMode: rawKey ? 'bearer' : 'none',
      enabled: true,
      keys: [],
      models: [],
      failover: { cooldownMs: 5_000, maxAttempts: 1 },
      createdAt: 0,
      updatedAt: 0
    },
    keys: rawKey ? [{ keyId: 'k', label: 'Model Routing Center', secret: rawKey }] : [],
    timeoutMs: 4_000
  })
  return {
    detected: probe.ok,
    baseUrl,
    latencyMs: probe.latencyMs,
    models: probe.discoveredModels,
    routeGroupCount: probe.discoveredModels.filter((m) => m.isRouteGroup).length,
    ...(probe.error ? { error: probe.error } : {})
  }
}

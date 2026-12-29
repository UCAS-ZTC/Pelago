// Submit orchestration for creating a Model Fabric provider, batch-adding encrypted keys & safe auto-sync.
import type { Translate } from '@/i18n/use-translate'
import {
  scrubSubmittedSecrets,
  type BatchApiKeysParseResult
} from '../../../../../../shared/model-fabric/model-fabric-batch-keys'
import {
  getModelFabricPreset,
  type ModelFabricPreset
} from '../../../../../../shared/model-fabric/model-fabric-presets'
import {
  MODEL_FABRIC_MAX_KEYS_PER_PROVIDER,
  type ModelFabricAuthMode,
  type ModelFabricModelEntry,
  type ModelFabricPresetId,
  type ModelFabricProtocol,
  type ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import {
  isExplicitLoopbackHost,
  isForbiddenHostLabel
} from '../../../../../../shared/model-fabric/model-fabric-url-normalization'
import { describeModelFabricCheck, type ModelFabricCheck } from './pelago-model-fabric-check'
import {
  addModelFabricKey,
  probeModelFabricEndpoint,
  removeModelFabricKey,
  syncModelFabricModels,
  upsertModelFabricProvider
} from './pelago-model-fabric-client'
import { localizeKeyValidationError, modelFabricPresetLabel } from './pelago-model-fabric-labels'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

const PRIVATE_LAN_HOST_SUFFIX_RE = /\.(?:local|lan|internal|home|corp|localdomain|ts\.net)$/i

/** True when `baseUrl` targets an RFC1918/CGNAT/ULA/intranet host (excluding loopback & cloud IMDS). */
export function isPrivateLanBaseUrl(baseUrl: string): boolean {
  const trimmed = baseUrl.trim()
  if (!trimmed) {
    return false
  }
  try {
    const rawHost = new URL(trimmed).hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase()
    if (!rawHost || isExplicitLoopbackHost(rawHost) || isForbiddenHostLabel(rawHost)) {
      return false
    }
    const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(rawHost)
    if (ipv4) {
      const [a, b] = [Number(ipv4[1]), Number(ipv4[2])]
      return (
        a === 10 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 100 && b >= 64 && b <= 127)
      )
    }
    if (rawHost.includes(':')) {
      return /^f[cd][0-9a-f]{2}:/.test(rawHost)
    }
    return !rawHost.includes('.') || PRIVATE_LAN_HOST_SUFFIX_RE.test(rawHost)
  } catch {
    return false
  }
}

/** Returns a plain-language alert when the chosen preset and sign-in mode require an API key. */
export function resolveMissingAddKeyMessage(
  preset: ModelFabricPreset,
  authMode: ModelFabricAuthMode,
  t: Translate
): string | null {
  if (!preset.requiresApiKey || authMode === 'none') {
    return null
  }
  if (!preset.keyPageUrl) {
    return t(
      'pelago.modelFabric.add.keyRequiredCustom',
      'Paste an API key first, or choose "No key needed" above.'
    )
  }
  return t(
    'pelago.modelFabric.add.keyRequired',
    'Paste an API key first. You get it on the {{label}} website, in your account.',
    { label: modelFabricPresetLabel(t, preset) }
  )
}

export function formatBatchKeyValidationError(
  parsed: BatchApiKeysParseResult,
  multiKeyMode: boolean,
  t: Translate
): string | null {
  if (parsed.invalidLine) {
    const localized = localizeKeyValidationError(t, parsed.invalidLine.error)
    return parsed.keys.length > 0 || multiKeyMode
      ? t('pelago.modelFabric.keys.batchLineError', 'Line {{line}}: {{error}}', {
          line: parsed.invalidLine.line,
          error: localized
        })
      : localized
  }
  if (parsed.overLimit) {
    return t('pelago.modelFabric.keys.batchLimitError', 'At most {{max}} keys per provider.', {
      max: MODEL_FABRIC_MAX_KEYS_PER_PROVIDER
    })
  }
  return null
}

export type SaveNewProviderResult =
  | { ok: true; provider: ModelFabricProvider; check: ModelFabricCheck }
  | {
      ok: false
      partialProvider?: ModelFabricProvider
      remainingKeys?: string[]
      errorMessage: string
    }

function shouldAutoDiscoverModels(presetId: ModelFabricPresetId, baseUrl: string): boolean {
  if (presetId === 'magpie-local' || presetId === 'custom') {
    return false
  }
  const preset = getModelFabricPreset(presetId)
  if (!preset.autoDiscoverModels) {
    return false
  }
  try {
    const parsed = new URL(baseUrl)
    return parsed.protocol === 'https:' || Boolean(preset.isLocalLoopback)
  } catch {
    return false
  }
}

/** Asks a saved provider whether it works. Never throws: the provider stays saved when nothing answers. */
export async function checkSavedProvider(
  provider: ModelFabricProvider,
  target: ZtcSharedRuntimeTarget | undefined,
  t: Translate
): Promise<{ provider: ModelFabricProvider; check: ModelFabricCheck }> {
  const hasCredential = provider.authHeaderMode === 'none' || provider.keys.length > 0
  // A provider without any model cannot be used, so its list is fetched even when it is not a known one.
  const wantsModels =
    shouldAutoDiscoverModels(provider.presetId, provider.baseUrl) || provider.models.length === 0
  try {
    if (hasCredential && wantsModels) {
      const synced = await syncModelFabricModels(provider.id, target)
      const current = synced.probe.ok ? synced.provider : provider
      return { provider: current, check: describeModelFabricCheck(t, current, synced.probe) }
    }
    const probe = await probeModelFabricEndpoint({ providerId: provider.id }, target)
    return { provider, check: describeModelFabricCheck(t, provider, probe) }
  } catch (err: unknown) {
    const error = err instanceof Error ? err.message : String(err)
    return { provider, check: describeModelFabricCheck(t, provider, { ok: false, error }) }
  }
}

export async function saveNewModelFabricProvider(args: {
  id: string
  isRetry: boolean
  label: string
  presetId: ModelFabricPresetId
  protocol: ModelFabricProtocol
  baseUrl: string
  authHeaderMode: ModelFabricAuthMode
  allowPrivateNetwork?: boolean
  seededModels: ModelFabricModelEntry[]
  keysToSave: readonly string[]
  target?: ZtcSharedRuntimeTarget
  t: Translate
}): Promise<SaveNewProviderResult> {
  const { t, target, keysToSave } = args
  let finalProvider: ModelFabricProvider
  try {
    const created = await upsertModelFabricProvider(
      {
        id: args.id,
        label: args.label,
        presetId: args.presetId,
        protocol: args.protocol,
        baseUrl: args.baseUrl,
        authHeaderMode: args.authHeaderMode,
        ...(args.allowPrivateNetwork ? { allowPrivateNetwork: true } : {}),
        enabled: true,
        // Avoid overwriting models on retry after a partial key-save failure.
        ...(args.isRetry ? {} : { models: args.seededModels })
      },
      target
    )
    finalProvider = created.provider
  } catch (err: unknown) {
    const rawMsg =
      err instanceof Error
        ? err.message
        : t('pelago.modelFabric.add.createFailed', 'Could not add AI service.')
    return {
      ok: false,
      errorMessage: scrubSubmittedSecrets(rawMsg, keysToSave)
    }
  }

  for (let i = 0; i < keysToSave.length; i += 1) {
    const secret = keysToSave[i]
    try {
      const keyLabel =
        keysToSave.length === 1 && finalProvider.keys.length === 0
          ? t('pelago.modelFabric.keys.defaultPrimaryLabel', 'Primary')
          : t('pelago.modelFabric.keys.defaultNumberedLabel', 'Key #{{index}}', {
              index: finalProvider.keys.length + 1
            })
      const withKey = await addModelFabricKey(
        { providerId: finalProvider.id, label: keyLabel, secret },
        target
      )
      finalProvider = withKey.provider
    } catch (keyError: unknown) {
      const rawMsg =
        keyError instanceof Error
          ? keyError.message
          : t('pelago.modelFabric.add.createFailed', 'Could not add AI service.')
      return {
        ok: false,
        partialProvider: finalProvider,
        remainingKeys: keysToSave.slice(i),
        errorMessage: scrubSubmittedSecrets(rawMsg, keysToSave)
      }
    }
  }

  return { ok: true, ...(await checkNewKeys(finalProvider, target, t)) }
}

/** Checks a provider whose keys were all entered just now, and drops them again when they are refused. */
export async function checkNewKeys(
  provider: ModelFabricProvider,
  target: ZtcSharedRuntimeTarget | undefined,
  t: Translate
): Promise<{ provider: ModelFabricProvider; check: ModelFabricCheck }> {
  const checked = await checkSavedProvider(provider, target, t)
  if (checked.check.issue === 'keyRefused') {
    // Kept, it would count as a working key. The reader still has it in the key field.
    for (const { keyId } of checked.provider.keys) {
      const removed = await removeModelFabricKey(provider.id, keyId, target).catch(() => null)
      checked.provider = removed?.provider ?? checked.provider
    }
  }
  return checked
}

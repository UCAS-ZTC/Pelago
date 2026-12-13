// Submit orchestration for creating a Model Fabric provider, batch-adding encrypted keys & safe auto-sync.
import type { Translate } from '@/i18n/use-translate'
import {
  scrubSubmittedSecrets,
  type BatchApiKeysParseResult
} from '../../../../../../shared/model-fabric/model-fabric-batch-keys'
import { getModelFabricPreset } from '../../../../../../shared/model-fabric/model-fabric-presets'
import {
  MODEL_FABRIC_MAX_KEYS_PER_PROVIDER,
  type ModelFabricAuthMode,
  type ModelFabricModelEntry,
  type ModelFabricPresetId,
  type ModelFabricProtocol,
  type ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { localizeKeyValidationError } from './pelago-model-fabric-labels'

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

export function formatProviderCreatedToast(
  provider: ModelFabricProvider,
  syncedCount: number,
  t: Translate
): string {
  const totalKeys = provider.keys.length
  if (syncedCount > 0 && totalKeys > 0) {
    return t(
      'pelago.modelFabric.add.createdAndSyncedToast',
      'Provider "{{label}}" added ({{keys}} key(s), {{models}} model(s) synced).',
      { label: provider.label, keys: totalKeys, models: syncedCount }
    )
  }
  if (syncedCount > 0) {
    return t(
      'pelago.modelFabric.add.createdAndSyncedNoKeysToast',
      'Provider "{{label}}" added ({{models}} model(s) synced).',
      { label: provider.label, models: syncedCount }
    )
  }
  return t('pelago.modelFabric.add.createdToast', 'Provider "{{label}}" added.', {
    label: provider.label
  })
}
import {
  addModelFabricKey,
  syncModelFabricModels,
  upsertModelFabricProvider
} from './pelago-model-fabric-client'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export type SaveNewProviderResult =
  | { ok: true; provider: ModelFabricProvider; savedKeyCount: number; syncedCount: number }
  | {
      ok: false
      partialProvider?: ModelFabricProvider
      remainingKeys?: string[]
      savedKeyCount: number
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

export async function saveNewModelFabricProvider(args: {
  id: string
  isRetry: boolean
  label: string
  presetId: ModelFabricPresetId
  protocol: ModelFabricProtocol
  baseUrl: string
  authHeaderMode: ModelFabricAuthMode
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
        : t('pelago.modelFabric.add.createFailed', 'Could not add provider.')
    return {
      ok: false,
      savedKeyCount: 0,
      errorMessage: scrubSubmittedSecrets(rawMsg, keysToSave)
    }
  }

  let savedKeyCount = 0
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
      savedKeyCount += 1
    } catch (keyError: unknown) {
      const rawMsg =
        keyError instanceof Error
          ? keyError.message
          : t('pelago.modelFabric.add.createFailed', 'Could not add provider.')
      return {
        ok: false,
        partialProvider: finalProvider,
        remainingKeys: keysToSave.slice(i),
        savedKeyCount,
        errorMessage: scrubSubmittedSecrets(rawMsg, keysToSave)
      }
    }
  }

  let syncedCount = 0
  if (
    shouldAutoDiscoverModels(args.presetId, args.baseUrl) &&
    (savedKeyCount > 0 || finalProvider.keys.length > 0 || args.authHeaderMode === 'none')
  ) {
    try {
      const synced = await syncModelFabricModels(finalProvider.id, target)
      if (synced.probe.ok) {
        finalProvider = synced.provider
        syncedCount = synced.probe.discoveredModels.length
      }
    } catch {
      // Keep seeded models if the endpoint does not expose /models or is temporarily offline.
    }
  }

  return { ok: true, provider: finalProvider, savedKeyCount, syncedCount }
}

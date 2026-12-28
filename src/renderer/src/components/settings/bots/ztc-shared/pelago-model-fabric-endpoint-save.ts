// Saves changed connection settings of a provider, with the key the reader typed for the new address, and tries them.
import type { Translate } from '@/i18n/use-translate'
import { scrubSubmittedSecrets } from '../../../../../../shared/model-fabric/model-fabric-batch-keys'
import type {
  ModelFabricProvider,
  ModelFabricUpsertProviderInput
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { checkNewKeys, checkSavedProvider } from './pelago-model-fabric-add-submit'
import type { ModelFabricCheck } from './pelago-model-fabric-check'
import { addModelFabricKey, upsertModelFabricProvider } from './pelago-model-fabric-client'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export type SavedModelFabricEndpoint = {
  provider: ModelFabricProvider
  /** Null when nothing about the connection changed, so nothing was tried. */
  check: ModelFabricCheck | null
  /** Set when the settings were saved but the key was not. */
  keyError?: string
}

export async function saveModelFabricEndpoint(args: {
  input: ModelFabricUpsertProviderInput
  /** The reader was told that the saved keys are dropped, because they belong to the previous address. */
  dropSavedKeys: boolean
  newKey: string | null
  tryIt: boolean
  target?: ZtcSharedRuntimeTarget
  t: Translate
}): Promise<SavedModelFabricEndpoint> {
  const { newKey, target, t } = args
  const saved = await upsertModelFabricProvider(
    { ...args.input, ...(args.dropSavedKeys ? { resetKeysOnOriginChange: true } : {}) },
    target
  )
  let provider = saved.provider
  if (newKey !== null) {
    try {
      const withKey = await addModelFabricKey(
        {
          providerId: provider.id,
          label: t('pelago.modelFabric.keys.defaultPrimaryLabel', 'Primary'),
          secret: newKey
        },
        target
      )
      provider = withKey.provider
    } catch (err: unknown) {
      const raw = err instanceof Error ? err.message : String(err)
      return { provider, check: null, keyError: scrubSubmittedSecrets(raw, [newKey]) }
    }
  }
  if (!args.tryIt) {
    return { provider, check: null }
  }
  // A new key is only asked for when no other key is left, so every key here is the new one.
  return newKey === null
    ? checkSavedProvider(provider, target, t)
    : checkNewKeys(provider, target, t)
}

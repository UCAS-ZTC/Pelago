// Serialized CRUD store for `pelago-model-providers.json` coordinated with the encrypted key vault.
import { randomBytes } from 'node:crypto'
import { join, resolve } from 'node:path'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import {
  ModelFabricProvidersFileSchema,
  validateRawApiKey,
  type ModelFabricLearnedAuthMode,
  type ModelFabricModelEntry,
  type ModelFabricProtocol,
  type ModelFabricProvider,
  type ModelFabricProvidersFile,
  type ModelFabricUpsertProviderInput
} from '../../shared/model-fabric/model-fabric-schemas'
import type { SecretAtRestProtection } from '../../shared/secure-storage/secret-at-rest-protection'
import { normalizeFileQueueKey, readLastGoodJson, writeLastGoodJson } from './lastgood-json-file'
import {
  createModelFabricKeyVault,
  defaultModelFabricDataDir,
  defaultModelFabricVaultPath,
  type ModelFabricKeyVault
} from './model-fabric-key-vault'
import {
  buildAddedKeyList,
  buildUpdatedKeyList,
  buildUpsertedProviderList,
  normalizeKeyOrder,
  parseProvidersFileList,
  reorderKeyMetadata,
  requireProviderIndex,
  validateUniqueModelEntries
} from './model-fabric-provider-mutations'

export const MODEL_FABRIC_PROVIDERS_FILENAME = 'pelago-model-providers.json'
const OWNER_TAG = 'pelago-model-fabric'
const fileQueues = new Map<string, Promise<void>>()

function validateProvidersFile(parsed: unknown): ModelFabricProvidersFile | null {
  const checked = ModelFabricProvidersFileSchema.safeParse(parsed)
  return checked.success ? checked.data : null
}

function assertValidSecret(secret: string): void {
  const err = validateRawApiKey(secret)
  if (err) {
    throw new Error(err)
  }
}

export type ActiveKeySecret = { keyId: string; label: string; secret: string }
export type ProvidersListSnapshot = {
  providers: ModelFabricProvider[]
  recoveredFromBackup: boolean
  recoveryReason?: string
}

export type ModelFabricProviderStore = {
  readonly filePath: string
  listProviders: () => Promise<ProvidersListSnapshot>
  getProvider: (providerId: string) => Promise<ModelFabricProvider | null>
  hasAnyEnabledProvider: () => Promise<boolean>
  upsertProvider: (input: ModelFabricUpsertProviderInput) => Promise<ModelFabricProvider>
  deleteProvider: (providerId: string) => Promise<boolean>
  addProviderKey: (
    providerId: string,
    input: { label: string; secret: string; enabled?: boolean }
  ) => Promise<ModelFabricProvider>
  updateProviderKey: (
    providerId: string,
    keyId: string,
    patch: { label?: string; secret?: string; enabled?: boolean }
  ) => Promise<ModelFabricProvider>
  reorderProviderKeys: (
    providerId: string,
    orderedKeyIds: readonly string[]
  ) => Promise<ModelFabricProvider>
  removeProviderKey: (providerId: string, keyId: string) => Promise<ModelFabricProvider>
  recordLearnedAuthHeader: (
    providerId: string,
    mode: ModelFabricLearnedAuthMode,
    expected?: { baseUrl?: string; protocol?: ModelFabricProtocol }
  ) => Promise<void>
  replaceProviderModels: (
    providerId: string,
    models: readonly ModelFabricModelEntry[],
    syncedAt?: number
  ) => Promise<ModelFabricProvider>
  resolveActiveKeySecrets: (providerId: string) => Promise<ActiveKeySecret[]>
  protectionStatus: () => Promise<SecretAtRestProtection | null>
}

export function createModelFabricProviderStore(
  options: { dataDir?: string; vault?: ModelFabricKeyVault } = {}
): ModelFabricProviderStore {
  const dataDir = resolve(options.dataDir ?? defaultModelFabricDataDir())
  const filePath = join(dataDir, MODEL_FABRIC_PROVIDERS_FILENAME)
  const queueKey = normalizeFileQueueKey(filePath)
  const vault = options.vault ?? createModelFabricKeyVault(defaultModelFabricVaultPath(dataDir))
  const serialized = <T>(fn: () => Promise<T>): Promise<T> =>
    runKeyedSerializedOperation(fileQueues, queueKey, fn)

  async function readSnapshot(): Promise<ProvidersListSnapshot> {
    const result = await readLastGoodJson(filePath, validateProvidersFile)
    if (result.status === 'missing') {
      return { providers: [], recoveredFromBackup: false }
    }
    return result.status === 'recovered'
      ? {
          providers: result.value.providers,
          recoveredFromBackup: true,
          recoveryReason: result.reason
        }
      : { providers: result.value.providers, recoveredFromBackup: false }
  }

  async function writeProviders(providers: ModelFabricProvider[]): Promise<void> {
    await writeLastGoodJson(filePath, parseProvidersFileList(providers), validateProvidersFile, {
      ownerTag: OWNER_TAG,
      protectHandEdits: true
    })
  }

  function mutateProvider(
    providerId: string,
    transform: (current: ModelFabricProvider) => ModelFabricProvider
  ): Promise<ModelFabricProvider> {
    return serialized(async () => {
      const { providers } = await readSnapshot()
      const idx = requireProviderIndex(providers, providerId)
      const updated = transform(providers[idx]!)
      const next = [...providers]
      next[idx] = updated
      await writeProviders(next)
      return updated
    })
  }

  return {
    filePath,
    listProviders: () => serialized(() => readSnapshot()),
    getProvider: (providerId) =>
      serialized(
        async () =>
          (await readSnapshot()).providers.find((entry) => entry.id === providerId) ?? null
      ),
    hasAnyEnabledProvider: () =>
      serialized(async () => (await readSnapshot()).providers.some((entry) => entry.enabled)),

    upsertProvider: (input) =>
      serialized(async () => {
        const { providers } = await readSnapshot()
        const { next, record } = buildUpsertedProviderList(providers, input)
        await writeProviders(next)
        return record
      }),

    deleteProvider: (providerId) =>
      serialized(async () => {
        const { providers } = await readSnapshot()
        const next = providers.filter((entry) => entry.id !== providerId)
        if (next.length === providers.length) {
          return false
        }
        await writeProviders(next)
        try {
          await vault.deleteProviderKeys(providerId)
        } catch (error) {
          await writeProviders(providers).catch(() => undefined)
          throw error
        }
        return true
      }),

    addProviderKey: (providerId, input) =>
      serialized(async () => {
        assertValidSecret(input.secret)
        const { providers } = await readSnapshot()
        const keyId = `k_${randomBytes(6).toString('hex')}`
        const { next, updated } = buildAddedKeyList(providers, providerId, keyId, input)
        await vault.setKey(providerId, keyId, input.secret)
        try {
          await writeProviders(next)
          return updated
        } catch (error) {
          await vault.deleteKey(providerId, keyId).catch(() => undefined)
          throw error
        }
      }),

    updateProviderKey: (providerId, keyId, patch) =>
      serialized(async () => {
        if (patch.secret !== undefined) {
          assertValidSecret(patch.secret)
        }
        const { providers } = await readSnapshot()
        const { next, updated } = buildUpdatedKeyList(providers, providerId, keyId, patch)
        const previousSecret =
          patch.secret !== undefined ? await vault.getKey(providerId, keyId) : null
        if (patch.secret !== undefined) {
          await vault.setKey(providerId, keyId, patch.secret)
        }
        try {
          await writeProviders(next)
          return updated
        } catch (error) {
          if (patch.secret !== undefined) {
            const rollback =
              previousSecret !== null
                ? vault.setKey(providerId, keyId, previousSecret)
                : vault.deleteKey(providerId, keyId)
            await rollback.catch(() => undefined)
          }
          throw error
        }
      }),

    reorderProviderKeys: (providerId, orderedKeyIds) =>
      mutateProvider(providerId, (current) => ({
        ...current,
        keys: reorderKeyMetadata(current.keys, orderedKeyIds),
        updatedAt: Date.now()
      })),

    removeProviderKey: (providerId, keyId) =>
      serialized(async () => {
        const { providers } = await readSnapshot()
        const idx = requireProviderIndex(providers, providerId)
        const current = providers[idx]!
        const filtered = current.keys.filter((entry) => entry.keyId !== keyId)
        if (filtered.length === current.keys.length) {
          return current
        }
        const updated: ModelFabricProvider = {
          ...current,
          keys: normalizeKeyOrder(filtered),
          updatedAt: Date.now()
        }
        const next = [...providers]
        next[idx] = updated
        await writeProviders(next)
        try {
          await vault.deleteKey(providerId, keyId)
        } catch (error) {
          await writeProviders(providers).catch(() => undefined)
          throw error
        }
        return updated
      }),

    recordLearnedAuthHeader: (providerId, mode, expected) =>
      serialized(async () => {
        const { providers } = await readSnapshot()
        const idx = providers.findIndex((entry) => entry.id === providerId)
        if (idx === -1) {
          return
        }
        const current = providers[idx]!
        if (
          current.authHeaderMode !== 'auto' ||
          current.learnedAuthHeader === mode ||
          (expected?.baseUrl !== undefined && current.baseUrl !== expected.baseUrl) ||
          (expected?.protocol !== undefined && current.protocol !== expected.protocol)
        ) {
          return
        }
        const next = [...providers]
        next[idx] = { ...current, learnedAuthHeader: mode, updatedAt: Date.now() }
        await writeProviders(next)
      }),

    replaceProviderModels: (providerId, models, syncedAt) =>
      mutateProvider(providerId, (current) => ({
        ...current,
        models: validateUniqueModelEntries(models),
        updatedAt: Date.now(),
        ...(syncedAt !== undefined ? { lastSyncedAt: syncedAt } : {})
      })),

    resolveActiveKeySecrets: (providerId) =>
      serialized(async () => {
        const current = (await readSnapshot()).providers.find((entry) => entry.id === providerId)
        if (!current) {
          return []
        }
        const out: ActiveKeySecret[] = []
        for (const meta of normalizeKeyOrder(current.keys)) {
          if (!meta.enabled) {
            continue
          }
          const secret = await vault.getKey(providerId, meta.keyId)
          if (secret) {
            out.push({ keyId: meta.keyId, label: meta.label, secret })
          }
        }
        return out
      }),

    protectionStatus: () => vault.protection()
  }
}

let sharedHostStore: ModelFabricProviderStore | null = null

export function getHostModelFabricProviderStore(): ModelFabricProviderStore {
  sharedHostStore ??= createModelFabricProviderStore()
  return sharedHostStore
}

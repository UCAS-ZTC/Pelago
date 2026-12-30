// Serialized CRUD store for `pelago-model-providers.json` (providers + routeGroups) and encrypted vault.
import { randomBytes } from 'node:crypto'
import { join, resolve } from 'node:path'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import {
  ModelFabricProvidersFileSchema,
  validateRawApiKey,
  type ModelFabricProvider,
  type ModelFabricProvidersFile,
  type ModelFabricRouteGroup
} from '../../shared/model-fabric/model-fabric-schemas'
import { notifyModelFabricProvidersChanged } from './model-fabric-change-events'
import { normalizeFileQueueKey, readLastGoodJson, writeLastGoodJson } from './lastgood-json-file'
import {
  createModelFabricKeyVault,
  defaultModelFabricDataDir,
  defaultModelFabricVaultPath,
  type ModelFabricKeyVault
} from './model-fabric-key-vault'
import { buildAddedKeyList, buildUpdatedKeyList, buildUpsertedProviderList, normalizeKeyOrder, parseProvidersFileList, reorderKeyMetadata, requireProviderIndex, validateUniqueModelEntries } from './model-fabric-provider-mutations'
import { buildProbedVisionProviderUpdate, normalizeModelVisionSources } from './model-fabric-model-vision-mutation'
import { buildUpsertedRouteGroupList, pruneDeletedProviderFromRouteGroups, type ActiveKeySecret, type ModelFabricProviderStore, type ProvidersListSnapshot } from './model-fabric-route-group-mutations'

export type { ActiveKeySecret, ModelFabricProviderStore, ProvidersListSnapshot } from './model-fabric-route-group-mutations'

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
      return { providers: [], routeGroups: [], recoveredFromBackup: false }
    }
    const routeGroups = result.value.routeGroups ?? []
    return result.status === 'recovered'
      ? {
          providers: result.value.providers,
          routeGroups,
          recoveredFromBackup: true,
          recoveryReason: result.reason
        }
      : { providers: result.value.providers, routeGroups, recoveredFromBackup: false }
  }

  async function writeFileState(
    providers: ModelFabricProvider[],
    routeGroups: ModelFabricRouteGroup[]
  ): Promise<void> {
    await writeLastGoodJson(
      filePath,
      parseProvidersFileList(providers, routeGroups),
      validateProvidersFile,
      { ownerTag: OWNER_TAG, protectHandEdits: true }
    )
    notifyModelFabricProvidersChanged()
  }

  function mutateProvider(
    providerId: string,
    transform: (current: ModelFabricProvider) => ModelFabricProvider
  ): Promise<ModelFabricProvider> {
    return serialized(async () => {
      const { providers, routeGroups } = await readSnapshot()
      const idx = requireProviderIndex(providers, providerId)
      const updated = transform(providers[idx]!)
      const next = [...providers]
      next[idx] = updated
      await writeFileState(next, routeGroups)
      return updated
    })
  }

  return {
    filePath,
    listProviders: () => serialized(() => readSnapshot()),
    getProvider: (providerId) =>
      serialized(
        async () => (await readSnapshot()).providers.find((e) => e.id === providerId) ?? null
      ),
    getRouteGroup: (groupId) =>
      serialized(
        async () => (await readSnapshot()).routeGroups.find((g) => g.id === groupId) ?? null
      ),
    hasAnyEnabledProvider: () =>
      serialized(async () => (await readSnapshot()).providers.some((entry) => entry.enabled)),
    upsertProvider: (input) =>
      serialized(async () => {
        const { providers, routeGroups } = await readSnapshot()
        const { next, record, keysClearedForOriginChange, originChangeReasons } =
          buildUpsertedProviderList(providers, input)
        await writeFileState(next, routeGroups)
        if (keysClearedForOriginChange) {
          try {
            await vault.deleteProviderKeys(record.id)
          } catch (error) {
            await writeFileState(providers, routeGroups).catch(() => undefined)
            throw error
          }
          console.warn(
            `[model-fabric-security] Purged saved vault keys for provider "${record.id}" due to target change (${originChangeReasons.join(', ')}).`
          )
        } else if (originChangeReasons.length > 0) {
          console.info(
            `[model-fabric-security] Updated provider "${record.id}" target (${originChangeReasons.join(', ')}).`
          )
        }
        return record
      }),
    deleteProvider: (providerId) =>
      serialized(async () => {
        const { providers, routeGroups } = await readSnapshot()
        const next = providers.filter((entry) => entry.id !== providerId)
        if (next.length === providers.length) {
          return false
        }
        const nextGroups = pruneDeletedProviderFromRouteGroups(routeGroups, providerId)
        await writeFileState(next, nextGroups)
        try {
          await vault.deleteProviderKeys(providerId)
        } catch (error) {
          await writeFileState(providers, routeGroups).catch(() => undefined)
          throw error
        }
        return true
      }),
    upsertRouteGroup: (input) =>
      serialized(async () => {
        const { providers, routeGroups } = await readSnapshot()
        const { next, record } = buildUpsertedRouteGroupList(routeGroups, providers, input)
        await writeFileState(providers, next)
        return record
      }),
    deleteRouteGroup: (groupId) =>
      serialized(async () => {
        const { providers, routeGroups } = await readSnapshot()
        const next = routeGroups.filter((g) => g.id !== groupId)
        if (next.length === routeGroups.length) {
          return false
        }
        await writeFileState(providers, next)
        return true
      }),
    addProviderKey: (providerId, input) =>
      serialized(async () => {
        assertValidSecret(input.secret)
        const { providers, routeGroups } = await readSnapshot()
        const keyId = `k_${randomBytes(6).toString('hex')}`
        const { next, updated } = buildAddedKeyList(providers, providerId, keyId, input)
        await vault.setKey(providerId, keyId, input.secret)
        try {
          await writeFileState(next, routeGroups)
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
        const { providers, routeGroups } = await readSnapshot()
        const { next, updated } = buildUpdatedKeyList(providers, providerId, keyId, patch)
        const previousSecret =
          patch.secret !== undefined ? await vault.getKey(providerId, keyId) : null
        if (patch.secret !== undefined) {
          await vault.setKey(providerId, keyId, patch.secret)
        }
        try {
          await writeFileState(next, routeGroups)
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
        const { providers, routeGroups } = await readSnapshot()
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
        await writeFileState(next, routeGroups)
        try {
          await vault.deleteKey(providerId, keyId)
        } catch (error) {
          await writeFileState(providers, routeGroups).catch(() => undefined)
          throw error
        }
        return updated
      }),
    recordLearnedAuthHeader: (providerId, mode, expected) =>
      serialized(async () => {
        const { providers, routeGroups } = await readSnapshot()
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
        await writeFileState(next, routeGroups)
      }),
    replaceProviderModels: (providerId, models, syncedAt) =>
      mutateProvider(providerId, (current) => ({
        ...current,
        models: normalizeModelVisionSources(validateUniqueModelEntries(models), current.models),
        updatedAt: Date.now(),
        ...(syncedAt !== undefined ? { lastSyncedAt: syncedAt } : {})
      })),
    recordProbedModelVision: (providerId, modelId, supportsVision) =>
      serialized(async () => {
        const { providers, routeGroups } = await readSnapshot()
        const { next, result } = buildProbedVisionProviderUpdate(providers, providerId, modelId, supportsVision)
        if (next) {
          await writeFileState(next, routeGroups)
        }
        return result
      }),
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
    listAllVaultSecrets: () => vault.listAllSecrets?.() ?? Promise.resolve([]),
    protectionStatus: () => vault.protection()
  }
}

let sharedHostStore: { dataDir: string; store: ModelFabricProviderStore } | null = null

/** The store of the profile in use; another profile's folder gets a store of its own. */
export function getHostModelFabricProviderStore(): ModelFabricProviderStore {
  const dataDir = resolve(defaultModelFabricDataDir())
  if (sharedHostStore?.dataDir !== dataDir) {
    sharedHostStore = { dataDir, store: createModelFabricProviderStore({ dataDir }) }
  }
  return sharedHostStore.store
}

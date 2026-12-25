// RPC methods for Pelago Model Fabric (`pelago.modelFabric.*`). All methods require `accounts-admin` & owner caller.
import {
  PelagoModelFabricAddKeyParams,
  PelagoModelFabricDeleteProviderParams,
  PelagoModelFabricDeleteRouteGroupParams,
  PelagoModelFabricDetectLocalMagpieParams,
  PelagoModelFabricListParams,
  PelagoModelFabricProbeProviderParams,
  PelagoModelFabricRemoveKeyParams,
  PelagoModelFabricReorderKeysParams,
  PelagoModelFabricReplaceModelsParams,
  PelagoModelFabricStatusParams,
  PelagoModelFabricSyncModelsParams,
  PelagoModelFabricUpdateKeyParams,
  PelagoModelFabricUpsertProviderParams,
  PelagoModelFabricUpsertRouteGroupParams
} from '../../../../shared/model-fabric/model-fabric-rpc-params'
import type { ModelFabricProvider } from '../../../../shared/model-fabric/model-fabric-schemas'
import { scrubUrlSecrets } from '../../../../shared/model-fabric/model-fabric-url-normalization'
import {
  LastGoodHandEditedError,
  LastGoodUnreadableError
} from '../../../model-fabric/lastgood-json-file'
import {
  mergeDiscoveredModels,
  probeModelFabricProvider
} from '../../../model-fabric/model-fabric-provider-probe'
import {
  runLocalMagpieDetection,
  runOwnerProviderProbe
} from '../../../model-fabric/model-fabric-provider-probe-rpc'
import { getHostModelFabricService } from '../../../model-fabric/model-fabric-runtime-service'
import { clearModelToolsUnsupportedCache } from '../../../pelago-direct/pelago-direct-error-recovery'
import { assertHostDesktopOwner } from './bots-caller-gates'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'

const OWNER_REFUSAL = 'Only the owner can access or manage Model Routing Center providers, keys, or probes.'
const PATH_LIKE_RE = /(?:[A-Za-z]:\\|\/(?:Users|home|var|etc|tmp|opt)\/)[^\s"'`]+/g

function requireModelFabricOwner(context: RpcContext): void {
  assertHostDesktopOwner(context, OWNER_REFUSAL)
}

function mapStoreError(error: unknown): never {
  if (error instanceof InvalidArgumentError) {
    throw error
  }
  if (error instanceof LastGoodHandEditedError) {
    throw new InvalidArgumentError(
      'Model Routing Center config file contains invalid hand-edited JSON; fix or remove it to proceed.'
    )
  }
  if (error instanceof LastGoodUnreadableError) {
    throw new InvalidArgumentError(
      'Model Routing Center config or encrypted key vault could not be read on this host.'
    )
  }
  const raw = error instanceof Error ? error.message : 'Model Routing Center operation failed.'
  const sanitized = scrubUrlSecrets(raw).replace(PATH_LIKE_RE, '<path>').slice(0, 300)
  throw new InvalidArgumentError(sanitized || 'Model Routing Center operation failed.')
}

async function revokeIfNoActiveKeys(provider: ModelFabricProvider): Promise<void> {
  const svc = getHostModelFabricService()
  if (provider.authHeaderMode !== 'none') {
    const active = await svc.store.resolveActiveKeySecrets(provider.id).catch(() => [])
    if (active.length === 0) {
      svc.revokeProvider(provider.id)
      return
    }
  }
  svc.gateway.clearProviderCooldowns(provider.id)
}

export const PELAGO_MODEL_FABRIC_METHODS = [
  defineMethod({
    name: 'pelago.modelFabric.list',
    permission: 'accounts-admin',
    params: PelagoModelFabricListParams,
    handler: async (_params, context) => {
      requireModelFabricOwner(context)
      const svc = getHostModelFabricService()
      const bots = context.runtime.bots.list()
      const [snapshot, status] = await Promise.all([
        svc.store.listProviders().catch(mapStoreError),
        svc.status(bots).catch(mapStoreError)
      ])
      return { providers: snapshot.providers, routeGroups: snapshot.routeGroups, status }
    }
  }),

  defineMethod({
    name: 'pelago.modelFabric.status',
    permission: 'accounts-admin',
    params: PelagoModelFabricStatusParams,
    handler: async (_params, context) => {
      requireModelFabricOwner(context)
      return getHostModelFabricService().status(context.runtime.bots.list()).catch(mapStoreError)
    }
  }),

  defineMethod({
    name: 'pelago.modelFabric.upsertProvider',
    permission: 'accounts-admin',
    params: PelagoModelFabricUpsertProviderParams,
    handler: async (params, context) => {
      requireModelFabricOwner(context)
      const svc = getHostModelFabricService()
      const prev = await svc.store.getProvider(params.id).catch(() => null)
      const provider = await svc.store.upsertProvider(params).catch(mapStoreError)
      if (
        !provider.enabled ||
        (prev &&
          (prev.protocol !== provider.protocol ||
            prev.baseUrl !== provider.baseUrl ||
            prev.authHeaderMode !== provider.authHeaderMode ||
            prev.allowPrivateNetwork !== provider.allowPrivateNetwork ||
            (prev.keys.length > 0 && provider.keys.length === 0)))
      ) {
        svc.revokeProvider(provider.id)
      } else {
        svc.gateway.clearProviderCooldowns(provider.id)
        svc.gateway.invalidateProviderAffinity(provider.id)
      }
      return { provider }
    }
  }),

  defineMethod({
    name: 'pelago.modelFabric.deleteProvider',
    permission: 'accounts-admin',
    params: PelagoModelFabricDeleteProviderParams,
    handler: async (params, context) => {
      requireModelFabricOwner(context)
      const svc = getHostModelFabricService()
      const before = await svc.store.listProviders().catch(() => null)
      const affectedGroupIds = (before?.routeGroups ?? [])
        .filter((g) => g.targets.some((t) => t.providerId === params.providerId))
        .map((g) => g.id)
      const deleted = await svc.store.deleteProvider(params.providerId).catch(mapStoreError)
      svc.revokeProvider(params.providerId)
      for (const gid of affectedGroupIds) {
        svc.revokeRouteGroup(gid)
      }
      return { deleted }
    }
  }),

  defineMethod({
    name: 'pelago.modelFabric.addKey',
    permission: 'accounts-admin',
    params: PelagoModelFabricAddKeyParams,
    handler: async (params, context) => {
      requireModelFabricOwner(context)
      const svc = getHostModelFabricService()
      const provider = await svc.store
        .addProviderKey(params.providerId, {
          label: params.label ?? '',
          secret: params.secret,
          enabled: params.enabled
        })
        .catch(mapStoreError)
      svc.gateway.clearProviderCooldowns(params.providerId)
      return { provider }
    }
  }),

  defineMethod({
    name: 'pelago.modelFabric.updateKey',
    permission: 'accounts-admin',
    params: PelagoModelFabricUpdateKeyParams,
    handler: async (params, context) => {
      requireModelFabricOwner(context)
      const svc = getHostModelFabricService()
      const provider = await svc.store
        .updateProviderKey(params.providerId, params.keyId, {
          label: params.label,
          secret: params.secret,
          enabled: params.enabled
        })
        .catch(mapStoreError)
      if (params.enabled === false || params.secret !== undefined) {
        svc.gateway.invalidateKeyAffinity(params.providerId, params.keyId)
      }
      await revokeIfNoActiveKeys(provider)
      return { provider }
    }
  }),

  defineMethod({
    name: 'pelago.modelFabric.reorderKeys',
    permission: 'accounts-admin',
    params: PelagoModelFabricReorderKeysParams,
    handler: async (params, context) => {
      requireModelFabricOwner(context)
      const provider = await getHostModelFabricService()
        .store.reorderProviderKeys(params.providerId, params.orderedKeyIds)
        .catch(mapStoreError)
      return { provider }
    }
  }),

  defineMethod({
    name: 'pelago.modelFabric.removeKey',
    permission: 'accounts-admin',
    params: PelagoModelFabricRemoveKeyParams,
    handler: async (params, context) => {
      requireModelFabricOwner(context)
      const svc = getHostModelFabricService()
      const provider = await svc.store
        .removeProviderKey(params.providerId, params.keyId)
        .catch(mapStoreError)
      svc.gateway.invalidateKeyAffinity(params.providerId, params.keyId)
      await revokeIfNoActiveKeys(provider)
      return { provider }
    }
  }),

  defineMethod({
    name: 'pelago.modelFabric.probeProvider',
    permission: 'accounts-admin',
    params: PelagoModelFabricProbeProviderParams,
    handler: async (params, context) => {
      requireModelFabricOwner(context)
      return runOwnerProviderProbe(getHostModelFabricService(), params, (msg) => {
        throw new InvalidArgumentError(msg)
      }).catch(mapStoreError)
    }
  }),

  defineMethod({
    name: 'pelago.modelFabric.syncModels',
    permission: 'accounts-admin',
    params: PelagoModelFabricSyncModelsParams,
    handler: async (params, context) => {
      requireModelFabricOwner(context)
      const svc = getHostModelFabricService()
      const saved = await svc.store.getProvider(params.providerId).catch(mapStoreError)
      if (!saved) {
        throw new InvalidArgumentError(`Provider "${params.providerId}" not found.`)
      }
      const keys = await svc.store.resolveActiveKeySecrets(saved.id).catch(mapStoreError)
      const probe = await probeModelFabricProvider({ provider: saved, keys, store: svc.store })
      if (!probe.ok) {
        return { probe, provider: saved }
      }
      const merged = mergeDiscoveredModels(saved.models, probe.discoveredModels)
      const provider = await svc.store
        .replaceProviderModels(saved.id, merged, Date.now())
        .catch(mapStoreError)
      clearModelToolsUnsupportedCache(saved.id)
      return { probe, provider }
    }
  }),

  defineMethod({
    name: 'pelago.modelFabric.replaceModels',
    permission: 'accounts-admin',
    params: PelagoModelFabricReplaceModelsParams,
    handler: async (params, context) => {
      requireModelFabricOwner(context)
      const provider = await getHostModelFabricService()
        .store.replaceProviderModels(params.providerId, params.models)
        .catch(mapStoreError)
      clearModelToolsUnsupportedCache(params.providerId)
      return { provider }
    }
  }),

  defineMethod({
    name: 'pelago.modelFabric.detectLocalMagpie',
    permission: 'accounts-admin',
    params: PelagoModelFabricDetectLocalMagpieParams,
    handler: async (params, context) => {
      requireModelFabricOwner(context)
      return runLocalMagpieDetection(params).catch(mapStoreError)
    }
  }),

  defineMethod({
    name: 'pelago.modelFabric.upsertRouteGroup',
    permission: 'accounts-admin',
    params: PelagoModelFabricUpsertRouteGroupParams,
    handler: async (params, context) => {
      requireModelFabricOwner(context)
      const svc = getHostModelFabricService()
      const routeGroup = await svc.store.upsertRouteGroup(params).catch(mapStoreError)
      if (!routeGroup.enabled) {
        svc.revokeRouteGroup(routeGroup.id)
      } else {
        svc.gateway.invalidateRouteGroupAffinity(routeGroup.id)
      }
      return { routeGroup }
    }
  }),

  defineMethod({
    name: 'pelago.modelFabric.deleteRouteGroup',
    permission: 'accounts-admin',
    params: PelagoModelFabricDeleteRouteGroupParams,
    handler: async (params, context) => {
      requireModelFabricOwner(context)
      const svc = getHostModelFabricService()
      const deleted = await svc.store.deleteRouteGroup(params.groupId).catch(mapStoreError)
      svc.revokeRouteGroup(params.groupId)
      return { deleted }
    }
  })
] as const

// Typed renderer RPC client for Pelago Model Fabric (`pelago.modelFabric.*`).
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  ModelFabricAuthMode,
  ModelFabricGatewayStatus,
  ModelFabricModelEntry,
  ModelFabricPresetId,
  ModelFabricProbeResult,
  ModelFabricProtocol,
  ModelFabricProvider,
  ModelFabricRouteGroup,
  ModelFabricUpsertProviderInput,
  ModelFabricUpsertRouteGroupInput
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

const defaultTarget = (): ZtcSharedRuntimeTarget => ownBotHost().target

export type ModelFabricListResponse = {
  providers: ModelFabricProvider[]
  routeGroups?: ModelFabricRouteGroup[]
  status: ModelFabricGatewayStatus
}

export type LocalMagpieDetectionResult = {
  detected: boolean
  baseUrl: string
  latencyMs: number
  models: ModelFabricModelEntry[]
  routeGroupCount: number
  error?: string
}

export function listModelFabricProviders(
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<ModelFabricListResponse> {
  return callRuntimeRpc<ModelFabricListResponse>(target, 'pelago.modelFabric.list', {})
}

export function fetchModelFabricStatus(
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<ModelFabricGatewayStatus> {
  return callRuntimeRpc<ModelFabricGatewayStatus>(target, 'pelago.modelFabric.status', {})
}

export function upsertModelFabricProvider(
  input: ModelFabricUpsertProviderInput,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ provider: ModelFabricProvider }> {
  return callRuntimeRpc<{ provider: ModelFabricProvider }>(
    target,
    'pelago.modelFabric.upsertProvider',
    input
  )
}

export function deleteModelFabricProvider(
  providerId: string,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ deleted: boolean }> {
  return callRuntimeRpc<{ deleted: boolean }>(target, 'pelago.modelFabric.deleteProvider', {
    providerId
  })
}

export function addModelFabricKey(
  input: { providerId: string; label?: string; secret: string; enabled?: boolean },
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ provider: ModelFabricProvider }> {
  return callRuntimeRpc<{ provider: ModelFabricProvider }>(
    target,
    'pelago.modelFabric.addKey',
    input
  )
}

export function updateModelFabricKey(
  input: {
    providerId: string
    keyId: string
    label?: string
    secret?: string
    enabled?: boolean
  },
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ provider: ModelFabricProvider }> {
  return callRuntimeRpc<{ provider: ModelFabricProvider }>(
    target,
    'pelago.modelFabric.updateKey',
    input
  )
}

export function reorderModelFabricKeys(
  providerId: string,
  orderedKeyIds: readonly string[],
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ provider: ModelFabricProvider }> {
  return callRuntimeRpc<{ provider: ModelFabricProvider }>(
    target,
    'pelago.modelFabric.reorderKeys',
    { providerId, orderedKeyIds }
  )
}

export function removeModelFabricKey(
  providerId: string,
  keyId: string,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ provider: ModelFabricProvider }> {
  return callRuntimeRpc<{ provider: ModelFabricProvider }>(target, 'pelago.modelFabric.removeKey', {
    providerId,
    keyId
  })
}

export function probeModelFabricEndpoint(
  input: {
    providerId?: string
    presetId?: ModelFabricPresetId
    protocol?: ModelFabricProtocol
    baseUrl?: string
    authHeaderMode?: ModelFabricAuthMode
    apiKey?: string
    allowPrivateNetwork?: boolean
  },
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<ModelFabricProbeResult> {
  return callRuntimeRpc<ModelFabricProbeResult>(target, 'pelago.modelFabric.probeProvider', input)
}

export function syncModelFabricModels(
  providerId: string,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ probe: ModelFabricProbeResult; provider: ModelFabricProvider }> {
  return callRuntimeRpc<{ probe: ModelFabricProbeResult; provider: ModelFabricProvider }>(
    target,
    'pelago.modelFabric.syncModels',
    { providerId }
  )
}

export function replaceModelFabricModels(
  providerId: string,
  models: readonly ModelFabricModelEntry[],
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ provider: ModelFabricProvider }> {
  return callRuntimeRpc<{ provider: ModelFabricProvider }>(
    target,
    'pelago.modelFabric.replaceModels',
    { providerId, models }
  )
}

export function detectLocalMagpieProvider(
  input: { port?: number; apiKey?: string } = {},
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<LocalMagpieDetectionResult> {
  return callRuntimeRpc<LocalMagpieDetectionResult>(
    target,
    'pelago.modelFabric.detectLocalMagpie',
    input
  )
}

export function upsertModelFabricRouteGroup(
  input: ModelFabricUpsertRouteGroupInput,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ routeGroup: ModelFabricRouteGroup }> {
  return callRuntimeRpc<{ routeGroup: ModelFabricRouteGroup }>(
    target,
    'pelago.modelFabric.upsertRouteGroup',
    input
  )
}

export function deleteModelFabricRouteGroup(
  groupId: string,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ deleted: boolean }> {
  return callRuntimeRpc<{ deleted: boolean }>(target, 'pelago.modelFabric.deleteRouteGroup', {
    groupId
  })
}

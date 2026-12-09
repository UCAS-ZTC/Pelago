// Resolves single-provider or Route-Group grant targets & performs pre-first-byte target failover.
import type { IncomingMessage } from 'node:http'
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import {
  isRouteGroupSelection,
  resolveEffectiveCacheAffinity,
  type ModelFabricCacheAffinityMode,
  type ModelFabricRouteGroup
} from '../../shared/model-fabric/model-fabric-routing-schemas'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import {
  buildCacheAffinityScopeKey,
  type CacheAffinityCoordinator,
  type CacheAffinityEntry
} from './model-fabric-cache-affinity'
import { computePromptPrefixHash } from './model-fabric-cache-signal'
import { firstIncomingHeader } from './model-fabric-gateway-http'
import {
  buildGatewayUpstreamPayload,
  type BuiltUpstreamPayload,
  type GatewayHttpMethod,
  type IncomingGatewayRoute
} from './model-fabric-gateway-route-payload'
import { isFailoverStatusCode, type KeyCooldownTracker } from './model-fabric-key-cooldown'
import { waitCancellable, type KeyHealthTracker } from './model-fabric-key-health'
import type { UpstreamFetchFn } from './model-fabric-pinned-fetch'
import type { ActiveKeySecret, ModelFabricProviderStore } from './model-fabric-provider-store'
import {
  resolveTargetKeyDispatchOptions,
  selectRouteGroupCandidates
} from './model-fabric-route-group-selector'
import { dispatchWithKeyFailover } from './model-fabric-upstream-dispatch'

export type GatewayGrantTarget = {
  provider: ModelFabricProvider
  modelId: string
  keys: readonly ActiveKeySecret[]
}

export type ResolvedGrantPlan =
  | {
      kind: 'single'
      scopeId: string
      affinityMode: ModelFabricCacheAffinityMode
      target: GatewayGrantTarget
      allSecrets: string[]
    }
  | {
      kind: 'group'
      scopeId: string
      group: ModelFabricRouteGroup
      affinityMode: ModelFabricCacheAffinityMode
      targets: GatewayGrantTarget[]
      allSecrets: string[]
    }
  | { kind: 'error'; status: number; message: string }

/** Loads enabled provider(s) & active key secrets for either a direct provider or a Route Group. */
export async function resolveGatewayGrantPlan(
  store: ModelFabricProviderStore,
  grant: { providerId: string; modelId: string }
): Promise<ResolvedGrantPlan> {
  if (!isRouteGroupSelection(grant)) {
    const provider = await store.getProvider(grant.providerId)
    if (!provider || !provider.enabled) {
      return { kind: 'error', status: 503, message: `Provider "${grant.providerId}" is disabled.` }
    }
    const modelLower = grant.modelId.trim().toLowerCase()
    const modelEntry = provider.models.find((m) => m.id.trim().toLowerCase() === modelLower)
    if (modelEntry && modelEntry.enabled === false) {
      return { kind: 'error', status: 503, message: `Model "${grant.modelId}" is disabled.` }
    }
    const keys = await store.resolveActiveKeySecrets(provider.id)
    if (provider.authHeaderMode !== 'none' && keys.length === 0) {
      return {
        kind: 'error',
        status: 503,
        message: `Provider "${provider.label}" has no active API keys.`
      }
    }
    return {
      kind: 'single',
      scopeId: provider.id,
      affinityMode: resolveEffectiveCacheAffinity(provider.keyStrategy, provider.cacheAffinity),
      target: { provider, modelId: grant.modelId, keys },
      allSecrets: keys.map((k) => k.secret)
    }
  }

  const snapshot = await store.listProviders()
  const group = snapshot.routeGroups.find((g) => g.id === grant.modelId)
  if (!group || !group.enabled) {
    return { kind: 'error', status: 503, message: `Route group "${grant.modelId}" is disabled.` }
  }
  const byId = new Map(snapshot.providers.map((p) => [p.id, p]))
  const keysByProvider = new Map<string, ActiveKeySecret[]>()
  const targets: GatewayGrantTarget[] = []
  const allSecrets: string[] = []
  for (const t of group.targets) {
    if (t.enabled === false) {
      continue
    }
    const provider = byId.get(t.providerId)
    if (!provider || !provider.enabled) {
      continue
    }
    const targetModelLower = t.modelId.trim().toLowerCase()
    const targetModelEntry = provider.models.find(
      (m) => m.id.trim().toLowerCase() === targetModelLower
    )
    if (targetModelEntry && targetModelEntry.enabled === false) {
      continue
    }
    let keys = keysByProvider.get(provider.id)
    if (!keys) {
      keys = await store.resolveActiveKeySecrets(provider.id)
      keysByProvider.set(provider.id, keys)
      for (const k of keys) {
        allSecrets.push(k.secret)
      }
    }
    if (provider.authHeaderMode !== 'none' && keys.length === 0) {
      continue
    }
    targets.push({ provider, modelId: t.modelId, keys })
  }
  if (targets.length === 0) {
    return {
      kind: 'error',
      status: 503,
      message: `Route group "${group.label}" has no enabled targets with active API keys.`
    }
  }
  return {
    kind: 'group',
    scopeId: `group:${group.id}`,
    group,
    affinityMode: resolveEffectiveCacheAffinity(group.strategy, group.cacheAffinity),
    targets,
    allSecrets
  }
}

export type DispatchedGatewayTarget = {
  target: GatewayGrantTarget
  built: Extract<BuiltUpstreamPayload, { url: string }>
  response: Response
  usedKeyId: string | null
  scopeKey: string | null
}

/** Selects candidate targets (applying cache affinity & `Cheapest`/`Pace`) and dispatches with failover. */
export async function dispatchAcrossGrantTargets(params: {
  plan: Exclude<ResolvedGrantPlan, { kind: 'error' }>
  sessionId: string
  req: IncomingMessage
  method: GatewayHttpMethod
  route: IncomingGatewayRoute
  parsedUrl: URL
  rawBody: Buffer
  parsedBody: Record<string, unknown> | null
  approxInputTokens: number
  signal: AbortSignal
  cooldowns: KeyCooldownTracker
  health: KeyHealthTracker
  affinity: CacheAffinityCoordinator
  fetchUpstream: UpstreamFetchFn
  store: ModelFabricProviderStore
  resolveThoughtSignature?: (callId: string) => string | undefined
}): Promise<DispatchedGatewayTarget | { error: string; status: number }> {
  const { plan, route, parsedBody, affinity, cooldowns, health } = params
  const prefixHash =
    plan.affinityMode === 'prefix' ? computePromptPrefixHash(parsedBody, route.protocol) : null
  const scopeKey = buildCacheAffinityScopeKey({
    mode: plan.affinityMode,
    scopeId: plan.scopeId,
    sessionId: params.sessionId,
    prefixHash
  })
  let sticky: CacheAffinityEntry | null = affinity.lookup(scopeKey)
  let ordered: (GatewayGrantTarget & { primaryKeyId?: string | null })[]
  let waitedForPace = false
  if (plan.kind === 'single') {
    ordered = [plan.target]
  } else {
    const pick = () =>
      selectRouteGroupCandidates({
        group: plan.group,
        resolvedProviders: plan.targets,
        sticky,
        cooldowns,
        health,
        approxInputTokens: params.approxInputTokens
      })
    let selected = pick()
    if (selected.paceWaitMs > 0) {
      waitedForPace = true
      const ok = await waitCancellable(selected.paceWaitMs, params.signal)
      if (!ok || params.signal.aborted) {
        throw params.signal.reason instanceof Error
          ? params.signal.reason
          : new Error('Request aborted during pace backoff.')
      }
      sticky = affinity.lookup(scopeKey)
      selected = pick()
    }
    ordered = selected.ordered
  }

  let lastError: unknown = null
  let lastBuildErr: { error: string; status: number } | null = null
  for (let i = 0; i < ordered.length; i += 1) {
    const target = ordered[i]!
    const hasMoreTargets = i + 1 < ordered.length
    const keyOpts = resolveTargetKeyDispatchOptions({
      isGroup: plan.kind === 'group',
      groupStrategy: plan.kind === 'group' ? plan.group.strategy : undefined,
      providerId: target.provider.id,
      modelId: target.modelId,
      primaryKeyId: target.primaryKeyId,
      sticky
    })
    try {
      const built = buildGatewayUpstreamPayload({
        method: params.method,
        route,
        provider: target.provider,
        parsedUrl: params.parsedUrl,
        rawBody: params.rawBody,
        parsedBody,
        targetModel: target.modelId,
        resolveThoughtSignature: params.resolveThoughtSignature
      })
      if ('error' in built) {
        lastBuildErr = { error: built.error, status: built.status ?? 400 }
        if (hasMoreTargets) {
          continue
        }
        return lastBuildErr
      }
      const result = await dispatchWithKeyFailover({
        provider: target.provider,
        keys: target.keys,
        url: built.url,
        method: params.method,
        extraHeaders: {
          ...(built.body ? { 'content-type': 'application/json' } : {}),
          accept: built.wantStream ? 'text/event-stream' : 'application/json'
        },
        body: built.body,
        signal: params.signal,
        anthropicVersion: firstIncomingHeader(params.req, 'anthropic-version'),
        anthropicBeta: firstIncomingHeader(params.req, 'anthropic-beta'),
        cooldowns,
        health,
        ...keyOpts,
        approxInputTokens: params.approxInputTokens,
        skipPaceWait: waitedForPace || hasMoreTargets,
        fetchUpstream: params.fetchUpstream,
        onLearnedAuthHeader: (mode) =>
          params.store.recordLearnedAuthHeader(target.provider.id, mode, {
            baseUrl: target.provider.baseUrl,
            protocol: target.provider.protocol
          }),
        onAuthFailureKey: (keyId) => affinity.invalidateKey(target.provider.id, keyId)
      })
      const status = result.response.status
      if (hasMoreTargets && (isFailoverStatusCode(status) || status === 401 || status === 403)) {
        await result.response.body?.cancel().catch(() => undefined)
        continue
      }
      return { target, built, response: result.response, usedKeyId: result.usedKeyId, scopeKey }
    } catch (error) {
      if (params.signal.aborted || !hasMoreTargets) {
        throw error
      }
      lastError = error
    }
  }
  if (lastBuildErr && !lastError) {
    return lastBuildErr
  }
  throw lastError instanceof Error ? lastError : new Error('All route group targets failed.')
}

export function singleProtocolOrNull(
  plan: Exclude<ResolvedGrantPlan, { kind: 'error' }>
): ModelFabricProtocol | null {
  return plan.kind === 'single' ? plan.target.provider.protocol : null
}

export function extractGrantPlanLaunchMeta(plan: Exclude<ResolvedGrantPlan, { kind: 'error' }>): {
  primaryTarget: GatewayGrantTarget
  memberProviderIds?: ReadonlySet<string>
  tier?: PelagoRoutableTier
} {
  if (plan.kind === 'group') {
    return {
      primaryTarget: plan.targets[0]!,
      memberProviderIds: new Set(plan.targets.map((t) => t.provider.id))
    }
  }
  const meta = plan.target.provider.models.find(
    (m) => m.id.toLowerCase() === plan.target.modelId.toLowerCase()
  )
  return {
    primaryTarget: plan.target,
    tier: meta?.tier && meta.tier !== 'excluded' ? meta.tier : undefined
  }
}

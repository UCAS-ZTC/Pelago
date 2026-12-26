// Dispatches single-provider or Route-Group grant targets with pre-first-byte failover.
import type { IncomingMessage } from 'node:http'
import {
  buildCacheAffinityScopeKey,
  type CacheAffinityCoordinator,
  type CacheAffinityEntry
} from './model-fabric-cache-affinity'
import { computePromptPrefixHash } from './model-fabric-cache-signal'
import {
  extractGrantPlanLaunchMeta,
  resolveGatewayGrantPlan,
  singleProtocolOrNull,
  type GatewayGrantTarget,
  type ResolvedGrantPlan
} from './model-fabric-gateway-grant-plan'
import { firstIncomingHeader } from './model-fabric-gateway-http'
import {
  buildGatewayUpstreamPayload,
  type BuiltUpstreamPayload,
  type GatewayHttpMethod,
  type IncomingGatewayRoute
} from './model-fabric-gateway-route-payload'
import {
  isHtmlContentType,
  UPSTREAM_HTML_RESPONSE_MESSAGE
} from './model-fabric-inprocess-body'
import { isFailoverStatusCode, type KeyCooldownTracker } from './model-fabric-key-cooldown'
import type { KeyHealthTracker } from './model-fabric-key-health'
import type { UpstreamFetchFn } from './model-fabric-pinned-fetch'
import type { ModelFabricProviderStore } from './model-fabric-provider-store'
import { orderRouteGroupTargetsWithPace } from './model-fabric-route-group-order'
import { resolveTargetKeyDispatchOptions } from './model-fabric-route-group-selector'
import { dispatchWithKeyFailover } from './model-fabric-upstream-dispatch'

export {
  extractGrantPlanLaunchMeta,
  resolveGatewayGrantPlan,
  singleProtocolOrNull,
  type GatewayGrantTarget,
  type ResolvedGrantPlan
}

export type DispatchedGatewayTarget = {
  target: GatewayGrantTarget
  built: Extract<BuiltUpstreamPayload, { url: string }>
  response: Response
  usedKeyId: string | null
  scopeKey: string | null
  streamingFallbackUsed?: boolean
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
    const res = await orderRouteGroupTargetsWithPace({
      group: plan.group,
      targets: plan.targets,
      scopeKey,
      affinity,
      cooldowns,
      health,
      approxInputTokens: params.approxInputTokens,
      signal: params.signal,
      onPaceAbort: () =>
        params.signal.reason instanceof Error
          ? params.signal.reason
          : new Error('Request aborted during pace backoff.')
    })
    ordered = res.ordered
    sticky = res.sticky
    waitedForPace = res.waitedForPace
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
        rejectHtmlResponse: route.kind === 'infer',
        fetchUpstream: params.fetchUpstream,
        onLearnedAuthHeader: (mode) =>
          params.store.recordLearnedAuthHeader(target.provider.id, mode, {
            baseUrl: target.provider.baseUrl,
            protocol: target.provider.protocol
          }),
        onAuthFailureKey: (keyId) => affinity.invalidateKey(target.provider.id, keyId)
      })
      const status = result.response.status
      if (
        route.kind === 'infer' &&
        result.response.ok &&
        isHtmlContentType(result.response.headers.get('content-type'))
      ) {
        await result.response.body?.cancel().catch(() => undefined)
        if (hasMoreTargets) {
          continue
        }
        return { error: UPSTREAM_HTML_RESPONSE_MESSAGE, status: 502 }
      }
      if (hasMoreTargets && (isFailoverStatusCode(status) || status === 401 || status === 403)) {
        await result.response.body?.cancel().catch(() => undefined)
        continue
      }
      return {
        target,
        built,
        response: result.response,
        usedKeyId: result.usedKeyId,
        scopeKey,
        ...(result.streamingFallbackUsed ? { streamingFallbackUsed: true } : {})
      }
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

// Pre-first-byte multi-key failover, rate-limit header ingestion, and strategy-aware dispatching.
import type {
  ModelFabricKeyStrategy,
  ModelFabricLearnedAuthMode,
  ModelFabricProvider
} from '../../shared/model-fabric/model-fabric-schemas'
import {
  ONE_AUTH_RETRY_ORDER,
  buildUpstreamAuthHeaders,
  isBothAuthRefused,
  mergeUpstreamHeaders
} from './model-fabric-auth-headers'
import { isHtmlContentType } from './model-fabric-inprocess-body'
import { isFailoverStatusCode, type KeyCooldownTracker } from './model-fabric-key-cooldown'
import { waitCancellable, type KeyHealthTracker } from './model-fabric-key-health'
import type { UpstreamFetchFn } from './model-fabric-pinned-fetch'
import type { ActiveKeySecret } from './model-fabric-provider-store'
import {
  parseOfficialRateLimitHeaders,
  parseRateLimitResetAtFromText
} from './model-fabric-ratelimit-headers'
import {
  applyUpstreamCompatGuards,
  prepareRequestBodyWithCompatCache
} from './model-fabric-stream-fold'
import {
  bufferedResponse,
  readBoundedResponseText,
  selectDispatchKeyCandidates
} from './model-fabric-upstream-dispatch-helpers'

export { readBoundedResponseText }

const MAX_ERROR_SNIFF_BYTES = 64 * 1024

export type DispatchResult = {
  response: Response
  usedKeyId: string | null
  learnedAuthHeader?: ModelFabricLearnedAuthMode
  attempts: number
  streamingFallbackUsed?: boolean
  cacheControlStripped?: boolean
}

/** Dispatches upstream calls with strategy-ordered keys, header ingestion, and dual-auth learning. */
export async function dispatchWithKeyFailover(params: {
  provider: ModelFabricProvider
  keys: readonly ActiveKeySecret[]
  url: string
  method: 'GET' | 'POST'
  extraHeaders?: Record<string, string>
  body?: Uint8Array
  signal?: AbortSignal
  anthropicVersion?: string
  anthropicBeta?: string
  cooldowns: KeyCooldownTracker
  health?: KeyHealthTracker
  stickyKeyId?: string | null
  preferredKeyId?: string | null
  strategyOverride?: ModelFabricKeyStrategy
  approxInputTokens?: number
  skipPaceWait?: boolean
  connectTimeoutMs?: number
  rejectHtmlResponse?: boolean
  fetchUpstream: UpstreamFetchFn
  onLearnedAuthHeader?: (mode: ModelFabricLearnedAuthMode) => Promise<void> | void
  onAuthFailureKey?: (keyId: string) => void
}): Promise<DispatchResult> {
  const { provider, cooldowns, health, fetchUpstream } = params
  if (provider.authHeaderMode !== 'none' && params.keys.length === 0) {
    throw new Error(`Provider "${provider.label}" has no active API keys configured.`)
  }
  let selection = selectDispatchKeyCandidates(params)
  if (!params.skipPaceWait && selection.paceWaitMs > 0) {
    const ok = await waitCancellable(selection.paceWaitMs, params.signal)
    if (!ok || params.signal?.aborted) {
      throw params.signal?.reason instanceof Error
        ? params.signal.reason
        : new Error('Request aborted during pace backoff.')
    }
    selection = selectDispatchKeyCandidates(params)
  }
  const { candidates } = selection

  let lastError: unknown = null
  let learnedAuthHeader: ModelFabricLearnedAuthMode | undefined
  let attempts = 0

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!
    const metricKeyId = candidate?.keyId ?? '__keyless__'
    const hasMore = i + 1 < candidates.length
    attempts += 1
    const startedAt = Date.now()
    const prepared =
      params.method === 'POST'
        ? prepareRequestBodyWithCompatCache(params.url, params.body)
        : { body: params.body, bodyObj: null, hadCacheControl: false }
    health?.beginInflight(provider.id, metricKeyId, startedAt)

    const sendOnce = async (
      overrideSingleAuth?: ModelFabricLearnedAuthMode,
      overrideBody?: Uint8Array,
      overrideAccept?: string
    ) => {
      const auth = buildUpstreamAuthHeaders({
        protocol: provider.protocol,
        baseUrl: provider.baseUrl,
        authHeaderMode: provider.authHeaderMode,
        learnedAuthHeader: learnedAuthHeader ?? provider.learnedAuthHeader,
        overrideSingleAuth,
        apiKey: candidate?.secret ?? null,
        anthropicVersion: params.anthropicVersion,
        anthropicBeta: params.anthropicBeta
      })
      const baseExtra = overrideAccept
        ? { ...params.extraHeaders, accept: overrideAccept }
        : params.extraHeaders
      const res = await fetchUpstream({
        url: params.url,
        method: params.method,
        headers: mergeUpstreamHeaders(baseExtra, auth.headers),
        body: overrideBody ?? prepared.body,
        signal: params.signal,
        ...(params.connectTimeoutMs !== undefined ? { connectTimeoutMs: params.connectTimeoutMs } : {}),
        allowPrivateNetwork: provider.allowPrivateNetwork
      })
      return { res, sentDual: auth.sentDualAnthropicAuth }
    }

    try {
      let { res, sentDual } = await sendOnce()
      if (sentDual && res.status === 401 && provider.authHeaderMode === 'auto' && candidate) {
        const bodyText = await readBoundedResponseText(res, MAX_ERROR_SNIFF_BYTES)
        if (isBothAuthRefused(res.status, bodyText)) {
          let chosen: Response | null = null
          for (const single of ONE_AUTH_RETRY_ORDER) {
            const { res: retryRes } = await sendOnce(single)
            const retryHtml =
              params.rejectHtmlResponse === true &&
              retryRes.ok &&
              isHtmlContentType(retryRes.headers.get('content-type'))
            if ((retryRes.ok && !retryHtml) || retryRes.status === 429) {
              await chosen?.body?.cancel().catch(() => undefined)
              chosen = retryRes
              learnedAuthHeader = single
              try {
                await params.onLearnedAuthHeader?.(single)
              } catch {
                // Persistence errors must never discard a live 200 response.
              }
              break
            }
            if (isFailoverStatusCode(retryRes.status)) {
              await chosen?.body?.cancel().catch(() => undefined)
              chosen = retryRes
              break
            }
            if (retryRes.status !== 401 && retryRes.status !== 403 && chosen === null) {
              chosen = retryRes
            } else if (single === ONE_AUTH_RETRY_ORDER.at(-1) && chosen === null) {
              chosen = retryRes
            } else {
              await retryRes.body?.cancel().catch(() => undefined)
            }
          }
          res = chosen ?? bufferedResponse(res, bodyText)
        } else {
          res = bufferedResponse(res, bodyText)
        }
      }

      const compat =
        params.method === 'POST'
          ? await applyUpstreamCompatGuards({
              url: params.url,
              response: res,
              bodyObj: prepared.bodyObj,
              hadCacheControl: prepared.hadCacheControl,
              retrySend: async (nextBody, acceptOverride) =>
                (await sendOnce(undefined, nextBody, acceptOverride)).res
            })
          : { response: res, cacheControlStrippedRetry: false, streamingFallbackUsed: false }
      res = compat.response

      const now = Date.now()
      const rlSnap = parseOfficialRateLimitHeaders(res.headers, now)
      if (rlSnap) {
        health?.recordRateLimit(provider.id, metricKeyId, rlSnap)
      }

      const htmlResponse =
        params.rejectHtmlResponse === true &&
        res.ok &&
        isHtmlContentType(res.headers.get('content-type'))
      if (htmlResponse) {
        const cooldownMs = Math.max(2_000, Math.min(provider.failover.cooldownMs, 30_000))
        cooldowns.markCooldown(provider.id, metricKeyId, cooldownMs, now)
        health?.recordFailure(provider.id, metricKeyId, 2, now)
        if (hasMore) {
          await res.body?.cancel().catch(() => undefined)
          continue
        }
      } else if (isFailoverStatusCode(res.status)) {
        let textCooldownMs: number | undefined
        if (
          res.status === 429 &&
          rlSnap?.retryAfterMs === undefined &&
          rlSnap?.preemptiveCooldownMs === undefined
        ) {
          const errBody = await readBoundedResponseText(res, MAX_ERROR_SNIFF_BYTES)
          const resetAt = parseRateLimitResetAtFromText(errBody, now)
          if (resetAt !== undefined && resetAt > now) {
            textCooldownMs = resetAt - now
          }
          res = bufferedResponse(res, errBody)
        }
        const cooldownMs =
          rlSnap?.retryAfterMs ??
          rlSnap?.preemptiveCooldownMs ??
          textCooldownMs ??
          provider.failover.cooldownMs
        cooldowns.markCooldown(provider.id, metricKeyId, cooldownMs, now)
        health?.recordFailure(provider.id, metricKeyId, res.status === 429 ? 1.5 : 1, now)
        if (hasMore) {
          await res.body?.cancel().catch(() => undefined)
          continue
        }
      } else if (res.status === 401 || res.status === 403) {
        cooldowns.markCooldown(provider.id, metricKeyId, provider.failover.cooldownMs, now)
        health?.recordFailure(provider.id, metricKeyId, 2, now)
        params.onAuthFailureKey?.(metricKeyId)
        if (hasMore) {
          await res.body?.cancel().catch(() => undefined)
          continue
        }
      } else if (res.ok) {
        health?.recordSuccess(provider.id, metricKeyId, now - startedAt, now)
        if (rlSnap?.preemptiveCooldownMs !== undefined) {
          cooldowns.markCooldown(provider.id, metricKeyId, rlSnap.preemptiveCooldownMs, now)
        } else {
          cooldowns.clearKey(provider.id, metricKeyId)
        }
      }

      return {
        response: res,
        usedKeyId: candidate?.keyId ?? null,
        learnedAuthHeader,
        attempts,
        ...(compat.streamingFallbackUsed ? { streamingFallbackUsed: true } : {}),
        ...(compat.cacheControlStrippedRetry ? { cacheControlStripped: true } : {})
      }
    } catch (error) {
      if (params.signal?.aborted) {
        throw error
      }
      lastError = error
      cooldowns.markCooldown(provider.id, metricKeyId, provider.failover.cooldownMs)
      health?.recordFailure(provider.id, metricKeyId, 1.5)
      if (!hasMore) {
        throw error
      }
    } finally {
      health?.endInflight(provider.id, metricKeyId)
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Upstream request failed.')
}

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
import { isFailoverStatusCode, type KeyCooldownTracker } from './model-fabric-key-cooldown'
import { waitCancellable, type KeyHealthTracker } from './model-fabric-key-health'
import type { UpstreamFetchFn } from './model-fabric-pinned-fetch'
import type { ActiveKeySecret } from './model-fabric-provider-store'
import { parseOfficialRateLimitHeaders } from './model-fabric-ratelimit-headers'

const MAX_ERROR_SNIFF_BYTES = 64 * 1024

export async function readBoundedResponseText(
  response: Response,
  limitBytes: number
): Promise<string> {
  if (!response.body) {
    return ''
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (total < limitBytes) {
      const { value, done } = await reader.read()
      if (done) {
        break
      }
      if (value && value.byteLength > 0) {
        const slice =
          total + value.byteLength > limitBytes ? value.subarray(0, limitBytes - total) : value
        chunks.push(slice)
        total += slice.byteLength
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8')
}

function bufferedResponse(base: Response, bodyText: string): Response {
  const headers = new Headers(base.headers)
  headers.delete('content-encoding')
  headers.set('content-length', String(Buffer.byteLength(bodyText, 'utf8')))
  return new Response(bodyText, { status: base.status, statusText: base.statusText, headers })
}

export type DispatchResult = {
  response: Response
  usedKeyId: string | null
  learnedAuthHeader?: ModelFabricLearnedAuthMode
  attempts: number
}

function pinPreferredKey(
  candidates: ActiveKeySecret[],
  preferredKeyId: string | null | undefined,
  limit: number
): ActiveKeySecret[] {
  const idx = preferredKeyId ? candidates.findIndex((k) => k.keyId === preferredKeyId) : -1
  if (idx <= 0) {
    return candidates.slice(0, limit)
  }
  const copy = [...candidates]
  const [picked] = copy.splice(idx, 1)
  copy.unshift(picked!)
  return copy.slice(0, limit)
}

function selectCandidates(params: {
  provider: ModelFabricProvider
  keys: readonly ActiveKeySecret[]
  cooldowns: KeyCooldownTracker
  health?: KeyHealthTracker
  stickyKeyId?: string | null
  preferredKeyId?: string | null
  strategyOverride?: ModelFabricKeyStrategy
  approxInputTokens?: number
}): { candidates: (ActiveKeySecret | null)[]; paceWaitMs: number } {
  const { provider, keys, cooldowns, health, stickyKeyId, preferredKeyId, approxInputTokens } =
    params
  const strategy = params.strategyOverride ?? provider.keyStrategy ?? 'order'
  const now = Date.now()
  if (provider.authHeaderMode === 'none') {
    if (health && strategy === 'pace') {
      const ordered = health.orderCandidates({
        scopeId: provider.id,
        strategy: 'pace',
        items: [null],
        idOf: () => ({ providerId: provider.id, keyId: '__keyless__' }),
        stickyIndex: -1,
        approxInputTokens,
        now
      })
      return { candidates: ordered.ordered, paceWaitMs: ordered.paceWaitMs }
    }
    return { candidates: [null], paceWaitMs: 0 }
  }
  const ready: ActiveKeySecret[] = []
  const cooled: { entry: ActiveKeySecret; remaining: number }[] = []
  for (const entry of keys) {
    const remaining = cooldowns.cooldownRemainingMs(provider.id, entry.keyId, now)
    if (remaining === 0) {
      ready.push(entry)
    } else {
      cooled.push({ entry, remaining })
    }
  }
  const cooledEntries = cooled
    .toSorted((a, b) => a.remaining - b.remaining)
    .map((item) => item.entry)
  const safeMax = Number.isFinite(provider.failover.maxAttempts)
    ? Math.floor(provider.failover.maxAttempts)
    : 1
  const limit = Math.max(1, Math.min(safeMax, keys.length))
  if (ready.length === 0) {
    return { candidates: cooledEntries.slice(0, 1), paceWaitMs: 0 }
  }
  const stickyIndex = stickyKeyId ? ready.findIndex((k) => k.keyId === stickyKeyId) : -1
  if (!health) {
    const primary = pinPreferredKey(ready, preferredKeyId ?? stickyKeyId, ready.length)
    return { candidates: [...primary, ...cooledEntries].slice(0, limit), paceWaitMs: 0 }
  }
  const ordered = health.orderCandidates({
    scopeId: provider.id,
    strategy,
    items: ready,
    idOf: (k) => ({ providerId: provider.id, keyId: k.keyId }),
    stickyIndex,
    approxInputTokens,
    now
  })
  const primary = pinPreferredKey(ordered.ordered, preferredKeyId, ordered.ordered.length)
  return {
    candidates: [...primary, ...cooledEntries].slice(0, limit),
    paceWaitMs: ordered.paceWaitMs
  }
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
  fetchUpstream: UpstreamFetchFn
  onLearnedAuthHeader?: (mode: ModelFabricLearnedAuthMode) => Promise<void> | void
  onAuthFailureKey?: (keyId: string) => void
}): Promise<DispatchResult> {
  const { provider, cooldowns, health, fetchUpstream } = params
  if (provider.authHeaderMode !== 'none' && params.keys.length === 0) {
    throw new Error(`Provider "${provider.label}" has no active API keys configured.`)
  }
  let selection = selectCandidates(params)
  if (!params.skipPaceWait && selection.paceWaitMs > 0) {
    const ok = await waitCancellable(selection.paceWaitMs, params.signal)
    if (!ok || params.signal?.aborted) {
      throw params.signal?.reason instanceof Error
        ? params.signal.reason
        : new Error('Request aborted during pace backoff.')
    }
    selection = selectCandidates(params)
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
    health?.beginInflight(provider.id, metricKeyId, startedAt)

    const sendOnce = async (overrideSingleAuth?: ModelFabricLearnedAuthMode) => {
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
      const res = await fetchUpstream({
        url: params.url,
        method: params.method,
        headers: mergeUpstreamHeaders(params.extraHeaders, auth.headers),
        body: params.body,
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
            if (retryRes.ok || retryRes.status === 429) {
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

      const now = Date.now()
      const rlSnap = parseOfficialRateLimitHeaders(res.headers, now)
      if (rlSnap) {
        health?.recordRateLimit(provider.id, metricKeyId, rlSnap)
      }

      if (isFailoverStatusCode(res.status)) {
        const cooldownMs =
          rlSnap?.retryAfterMs ?? rlSnap?.preemptiveCooldownMs ?? provider.failover.cooldownMs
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

      return { response: res, usedKeyId: candidate?.keyId ?? null, learnedAuthHeader, attempts }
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

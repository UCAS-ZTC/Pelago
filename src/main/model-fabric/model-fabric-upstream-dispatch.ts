// Pre-first-byte multi-key failover and Anthropic 401 dual-auth header auto-learning dispatcher.
import type {
  ModelFabricLearnedAuthMode,
  ModelFabricProvider
} from '../../shared/model-fabric/model-fabric-schemas'
import {
  ONE_AUTH_RETRY_ORDER,
  buildUpstreamAuthHeaders,
  isBothAuthRefused,
  mergeUpstreamHeaders
} from './model-fabric-auth-headers'
import {
  isFailoverStatusCode,
  parseRetryAfterMs,
  type KeyCooldownTracker
} from './model-fabric-key-cooldown'
import type { UpstreamFetchFn } from './model-fabric-pinned-fetch'
import type { ActiveKeySecret } from './model-fabric-provider-store'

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

/** Dispatches an upstream call with `Order` pre-first-byte failover and Anthropic dual-auth learning. */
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
  fetchUpstream: UpstreamFetchFn
  onLearnedAuthHeader?: (mode: ModelFabricLearnedAuthMode) => Promise<void> | void
}): Promise<DispatchResult> {
  const { provider, cooldowns, fetchUpstream } = params
  const isKeyless = provider.authHeaderMode === 'none'
  if (!isKeyless && params.keys.length === 0) {
    throw new Error(`Provider "${provider.label}" has no active API keys configured.`)
  }
  const candidates: (ActiveKeySecret | null)[] = isKeyless
    ? [null]
    : cooldowns.selectOrderedKeys(provider.id, params.keys, provider.failover.maxAttempts)

  let lastError: unknown = null
  let learnedAuthHeader: ModelFabricLearnedAuthMode | undefined
  let attempts = 0

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!
    const hasMore = i + 1 < candidates.length
    attempts += 1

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
            // Only learn when the server definitively authenticated the key (`2xx` or `429`).
            if (retryRes.ok || retryRes.status === 429) {
              await chosen?.body?.cancel().catch(() => undefined)
              chosen = retryRes
              learnedAuthHeader = single
              try {
                await params.onLearnedAuthHeader?.(single)
              } catch {
                // Persistence errors (e.g. hand-edited file) must never discard a live 200 response.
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

      if (candidate && isFailoverStatusCode(res.status)) {
        const retryAfter = parseRetryAfterMs(res.headers.get('retry-after'))
        cooldowns.markCooldown(
          provider.id,
          candidate.keyId,
          retryAfter ?? provider.failover.cooldownMs
        )
        if (hasMore) {
          await res.body?.cancel().catch(() => undefined)
          continue
        }
      } else if (candidate && res.ok) {
        cooldowns.clearKey(provider.id, candidate.keyId)
      }

      return { response: res, usedKeyId: candidate?.keyId ?? null, learnedAuthHeader, attempts }
    } catch (error) {
      if (params.signal?.aborted) {
        throw error
      }
      lastError = error
      if (candidate) {
        cooldowns.markCooldown(provider.id, candidate.keyId, provider.failover.cooldownMs)
      }
      if (!hasMore) {
        throw error
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Upstream request failed.')
}

// Fixed-pool concurrency slots and pinned protocol-level request handler for Channel 3 offscreen rendering.
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import { dispatchGuardedWebHop, stripCrossOriginHeaders } from './pelago-direct-web-http-hop'
import { assertPublicWebUrlSyntactic } from './pelago-direct-web-url-guard'

const SLOT_PARTITIONS = ['pelago-web-render-slot-0', 'pelago-web-render-slot-1'] as const
const freePartitions: string[] = [...SLOT_PARTITIONS]
const slotWaitQueue: ((partition: string) => void)[] = []

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const ALLOWED_RENDER_METHODS = new Set(['GET', 'HEAD'])
const PASSIVE_SUBRESOURCE_DESTINATIONS = new Set(['script', 'style', 'font', 'image'])
const STRIPPED_REQ_HEADERS = new Set([
  'cookie',
  'authorization',
  'proxy-authorization',
  'host',
  'content-length',
  'connection',
  'upgrade'
])
const STRIPPED_RES_HEADERS = new Set(['set-cookie', 'set-cookie2', 'content-encoding', 'content-length'])
const MAX_PROTOCOL_REDIRECTS = 5

export type AcquiredRenderSlot = {
  partition: string
  release: () => void
}

function releasePartition(partition: string): void {
  const next = slotWaitQueue.shift()
  if (next) {
    next(partition)
  } else if (!freePartitions.includes(partition)) {
    freePartitions.push(partition)
  }
}

/** Acquires one of the 2 fixed in-memory render partitions with an idempotent once-guarded release. */
export async function acquireWebRenderSlot(signal?: AbortSignal): Promise<AcquiredRenderSlot> {
  if (signal?.aborted) {
    throw new Error('Dynamic web render aborted.')
  }
  const makeHandle = (partition: string): AcquiredRenderSlot => {
    let released = false
    return {
      partition,
      release: () => {
        if (!released) {
          released = true
          releasePartition(partition)
        }
      }
    }
  }
  const immediate = freePartitions.shift()
  if (immediate) {
    return makeHandle(immediate)
  }
  const partition = await new Promise<string>((resolve, reject) => {
    const onWake = (assigned: string) => {
      signal?.removeEventListener('abort', onAbort)
      resolve(assigned)
    }
    const onAbort = () => {
      const idx = slotWaitQueue.indexOf(onWake)
      if (idx !== -1) {
        slotWaitQueue.splice(idx, 1)
      }
      reject(new Error('Dynamic web render aborted while waiting for renderer slot.'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    slotWaitQueue.push(onWake)
  })
  return makeHandle(partition)
}

function sanitizeIncomingHeaders(raw: Headers): Record<string, string> {
  const out: Record<string, string> = {}
  raw.forEach((value, key) => {
    const lower = key.toLowerCase()
    if (!STRIPPED_REQ_HEADERS.has(lower)) {
      out[lower] = value
    }
  })
  return out
}

function sanitizeOutgoingResponse(upstream: Response): Response {
  const headers = new Headers()
  upstream.headers.forEach((value, key) => {
    if (!STRIPPED_RES_HEADERS.has(key.toLowerCase())) {
      headers.append(key, value)
    }
  })
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers
  })
}

export function assertRenderUrlAllowed(
  rawUrl: string,
  input: {
    domainPolicy?: Pick<PelagoWebAccessPolicy, 'allowedDomains' | 'blockedDomains'>
    allowedRedirectHost?: string
    enforceRedirectHost?: boolean
    vaultSecrets?: readonly string[]
  }
): URL {
  const parsed = assertPublicWebUrlSyntactic(rawUrl, {
    domainPolicy: input.domainPolicy,
    enforceDomainPolicy: true,
    vaultSecrets: input.vaultSecrets
  })
  if (
    input.enforceRedirectHost !== false &&
    input.allowedRedirectHost &&
    parsed.hostname.toLowerCase() !== input.allowedRedirectHost.toLowerCase()
  ) {
    throw new Error(
      `Blocked cross-host request to "${parsed.hostname}" outside Founder-approved host "${input.allowedRedirectHost}".`
    )
  }
  return parsed
}

/**
 * Protocol-level pinned HTTP(S) handler for Channel 3: EVERY request from Chromium passes through
 * Pelago's pinned-IP SSRF guard with zero DNS cache reuse, zero cookies, and strict domain/Mode-C enforcement.
 */
export function createPinnedRenderProtocolHandler(input: {
  domainPolicy?: Pick<PelagoWebAccessPolicy, 'allowedDomains' | 'blockedDomains'>
  allowedRedirectHost?: string
  vaultSecrets?: readonly string[]
  resolveDns?: AddressLookup
  deadline: number
  signal?: AbortSignal
  onBlockedMainFrame?: (reason: string) => void
}): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    const isMainDocument = request.destination === 'document'
    const isPassiveAsset = PASSIVE_SUBRESOURCE_DESTINATIONS.has(request.destination)
    const recordMainBlock = (reason: string) => {
      if (isMainDocument) {
        input.onBlockedMainFrame?.(reason)
      }
    }
    if (!ALLOWED_RENDER_METHODS.has(request.method.toUpperCase())) {
      recordMainBlock(`Blocked ${request.method} request in read-only webpage renderer.`)
      return Response.error()
    }
    const remainingMs = input.deadline - Date.now()
    if (remainingMs <= 100 || input.signal?.aborted) {
      return Response.error()
    }

    const reqController = new AbortController()
    const timer = setTimeout(
      () => reqController.abort(new Error('Render subrequest timed out.')),
      Math.min(12_000, remainingMs)
    )
    timer.unref?.()
    const onParentAbort = () => reqController.abort(new Error('Render aborted.'))
    input.signal?.addEventListener('abort', onParentAbort, { once: true })

    try {
      const renderGuardInput = { ...input, enforceRedirectHost: !isPassiveAsset }
      let currentUrl = assertRenderUrlAllowed(request.url, renderGuardInput)
      let hopHeaders = sanitizeIncomingHeaders(request.headers)
      let redirects = 0
      while (true) {
        const res = await dispatchGuardedWebHop({
          url: currentUrl,
          method: 'GET',
          headers: hopHeaders,
          signal: reqController.signal,
          timeoutMs: Math.min(12_000, Math.max(1_000, input.deadline - Date.now())),
          allowPrivateNetwork: false,
          resolveDns: input.resolveDns
        })
        if (res.type === 'opaqueredirect' || res.status === 0) {
          await res.body?.cancel().catch(() => undefined)
          recordMainBlock('Blocked opaque redirect response.')
          return Response.error()
        }
        if (!REDIRECT_STATUSES.has(res.status)) {
          return sanitizeOutgoingResponse(res)
        }
        const location = res.headers.get('location')
        await res.body?.cancel().catch(() => undefined)
        if (!location || redirects >= MAX_PROTOCOL_REDIRECTS) {
          recordMainBlock('Blocked excessive or malformed redirect during webpage render.')
          return Response.error()
        }
        const nextUrlStr = new URL(location, currentUrl).toString()
        const nextUrl = assertRenderUrlAllowed(nextUrlStr, renderGuardInput)
        if (nextUrl.origin !== currentUrl.origin) {
          hopHeaders = stripCrossOriginHeaders(hopHeaders)
        }
        currentUrl = nextUrl
        redirects += 1
      }
    } catch (err) {
      recordMainBlock(err instanceof Error ? err.message : 'Blocked network request in webpage renderer.')
      return Response.error()
    } finally {
      clearTimeout(timer)
      input.signal?.removeEventListener('abort', onParentAbort)
    }
  }
}

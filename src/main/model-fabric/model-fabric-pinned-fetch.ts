// DNS-pinned HTTP/HTTPS upstream transport: handles decompression, NO_PROXY, IP SNI & SSRF redirects.
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import { assertUpstreamUrlAllowed } from './model-fabric-address-guard'
import {
  createDefaultEnvProxyFetch,
  incomingHeadersToWeb,
  maybeDecompressResponse,
  resolveEnvProxyUrl
} from './model-fabric-env-proxy'

export type UpstreamFetchInput = {
  url: string
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  headers: Record<string, string>
  body?: Uint8Array
  signal?: AbortSignal
  allowPrivateNetwork?: boolean
  connectTimeoutMs?: number
}

export type UpstreamFetchFn = (input: UpstreamFetchInput) => Promise<Response>

const DEFAULT_CONNECT_TIMEOUT_MS = 30_000
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])

function shouldUseProxyEnv(url: URL): boolean {
  return resolveEnvProxyUrl(url) !== null
}

function hasHeaderCaseInsensitive(headers: Record<string, string>, lowerName: string): boolean {
  return Object.keys(headers).some((k) => k.toLowerCase() === lowerName)
}

function abortReasonOf(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('Request aborted.')
}

/** Sends one request via `node:http(s)` pinned to a validated IP (no redirects, no proxy on loopback). */
function sendPinnedNodeRequest(
  url: URL,
  pinnedAddress: string,
  input: UpstreamFetchInput
): Promise<Response> {
  if (input.signal?.aborted) {
    return Promise.reject(abortReasonOf(input.signal))
  }
  return new Promise<Response>((resolve, reject) => {
    const isHttps = url.protocol === 'https:'
    const bareHostname = url.hostname.replace(/^\[(.*)\]$/, '$1')
    const port = url.port ? Number.parseInt(url.port, 10) : isHttps ? 443 : 80
    const headers: Record<string, string> = { ...input.headers }
    if (!hasHeaderCaseInsensitive(headers, 'accept-encoding')) {
      headers['accept-encoding'] = 'identity'
    }
    if (input.body && !hasHeaderCaseInsensitive(headers, 'content-length')) {
      headers['content-length'] = String(input.body.byteLength)
    }
    const family = isIP(pinnedAddress) === 6 ? 6 : 4
    const lookup: NonNullable<Parameters<typeof httpRequest>[1]>['lookup'] = (
      _host,
      opts,
      callback
    ) => {
      if (typeof opts === 'object' && opts && opts.all) {
        callback(null, [{ address: pinnedAddress, family }])
      } else {
        callback(null, pinnedAddress, family)
      }
    }

    let settled = false
    const finishReject = (error: Error) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(connectTimer)
      input.signal?.removeEventListener('abort', onAbort)
      reject(error)
    }

    const reqFn = isHttps ? httpsRequest : httpRequest
    const req = reqFn(
      {
        protocol: url.protocol,
        hostname: bareHostname,
        port,
        path: `${url.pathname}${url.search}`,
        method: input.method,
        headers,
        lookup: isIP(pinnedAddress) !== 0 ? lookup : undefined,
        // RFC 6066 §3 forbids IP literals in TLS SNI (also avoids Node DEP0123).
        ...(isHttps && isIP(bareHostname) === 0 ? { servername: bareHostname } : {})
      },
      (res) => {
        if (settled) {
          res.destroy()
          return
        }
        const status = res.statusCode ?? 502
        if (status >= 300 && status < 400) {
          res.destroy()
          req.destroy()
          finishReject(new Error(`Upstream redirect (${status}) blocked for security.`))
          return
        }
        settled = true
        clearTimeout(connectTimer)
        input.signal?.removeEventListener('abort', onAbort)
        const webHeaders = incomingHeadersToWeb(res.headers)
        if (NULL_BODY_STATUSES.has(status)) {
          res.resume()
          resolve(
            new Response(null, {
              status,
              statusText: res.statusMessage ?? '',
              headers: webHeaders
            })
          )
          return
        }
        const bodyStream = maybeDecompressResponse(res, webHeaders)
        const onBodyAbort = () => {
          const err = abortReasonOf(input.signal!)
          bodyStream.destroy(err)
          res.destroy(err)
          req.destroy(err)
        }
        if (input.signal) {
          if (input.signal.aborted) {
            onBodyAbort()
          } else {
            input.signal.addEventListener('abort', onBodyAbort, { once: true })
            const detachBodyAbort = () => input.signal?.removeEventListener('abort', onBodyAbort)
            bodyStream.once('close', detachBodyAbort)
            res.once('close', detachBodyAbort)
          }
        }
        const webBody = Readable.toWeb(bodyStream) as ReadableStream<Uint8Array>
        resolve(
          new Response(webBody, {
            status,
            statusText: res.statusMessage ?? '',
            headers: webHeaders
          })
        )
      }
    )

    // Attach `'error'` immediately before any possible `req.destroy(...)` call.
    req.on('error', (error) => {
      finishReject(error instanceof Error ? error : new Error(String(error)))
    })

    const timeoutMs = input.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS
    const connectTimer = setTimeout(() => {
      req.destroy(new Error(`Upstream connection timed out after ${timeoutMs}ms.`))
    }, timeoutMs)
    connectTimer.unref?.()

    const onAbort = () => {
      const err = abortReasonOf(input.signal!)
      req.destroy(err)
      finishReject(err)
    }
    input.signal?.addEventListener('abort', onAbort, { once: true })
    req.once('close', () => {
      clearTimeout(connectTimer)
      input.signal?.removeEventListener('abort', onAbort)
    })

    if (input.body && input.body.byteLength > 0) {
      req.end(Buffer.from(input.body.buffer, input.body.byteOffset, input.body.byteLength))
    } else {
      req.end()
    }
  })
}

/** Creates the SSRF-checked upstream fetcher (DNS-pinned when direct; honors env proxy & `NO_PROXY`). */
export function createGuardedUpstreamFetch(
  options: {
    resolveDns?: AddressLookup
    /** Custom proxy transport, `null` to force direct-only, or omit for built-in env-proxy support. */
    proxyFetch?: ((url: string, init?: RequestInit) => Promise<Response>) | null
  } = {}
): UpstreamFetchFn {
  const proxyFetch =
    options.proxyFetch === undefined ? createDefaultEnvProxyFetch() : options.proxyFetch
  return async (input) => {
    const checked = await assertUpstreamUrlAllowed(input.url, {
      allowPrivateNetwork: input.allowPrivateNetwork,
      resolve: options.resolveDns
    })
    if (!checked.isLoopback && proxyFetch && shouldUseProxyEnv(checked.url)) {
      const timeoutMs = input.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS
      const timeoutCtrl = new AbortController()
      const timer = setTimeout(() => {
        timeoutCtrl.abort(new Error(`Upstream connection timed out after ${timeoutMs}ms.`))
      }, timeoutMs)
      timer.unref?.()
      const signal = input.signal
        ? AbortSignal.any([input.signal, timeoutCtrl.signal])
        : timeoutCtrl.signal
      let response: Response
      try {
        response = await proxyFetch(checked.url.toString(), {
          method: input.method,
          headers: input.headers,
          body: input.body ? Buffer.from(input.body) : undefined,
          redirect: 'manual',
          signal
        })
      } finally {
        clearTimeout(timer)
      }
      if (input.signal?.aborted || timeoutCtrl.signal.aborted) {
        await response.body?.cancel().catch(() => undefined)
        throw abortReasonOf(input.signal?.aborted ? input.signal : timeoutCtrl.signal)
      }
      if (
        response.type === 'opaqueredirect' ||
        response.status === 0 ||
        (response.status >= 300 && response.status < 400)
      ) {
        await response.body?.cancel().catch(() => undefined)
        throw new Error(`Upstream redirect (${response.status}) blocked for security.`)
      }
      return response
    }
    return sendPinnedNodeRequest(checked.url, checked.dialableAddresses[0]!, input)
  }
}

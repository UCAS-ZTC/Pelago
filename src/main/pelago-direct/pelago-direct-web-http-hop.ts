// Low-level pinned direct HTTP(S) dial, abort racing, PAC strictness, and cross-origin header stripping.
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import { buildWebResponseFromIncoming } from '../model-fabric/model-fabric-env-proxy-helpers'
import { stripBracketsAndZone } from '../model-fabric/model-fabric-ip-parsing'

const SENSITIVE_REDIRECT_HEADERS = new Set([
  'authorization',
  'cookie',
  'proxy-authorization',
  'x-api-key',
  'x-goog-api-key',
  'host'
])

/** True only when EVERY PAC directive is an explicit proxy (never allows mixed `PROXY ...; DIRECT` unpinned fallback). */
export function isStrictProxyResolution(resolved: string): boolean {
  const parts = resolved
    .split(';')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s.length > 0)
  return parts.length > 0 && parts.every((p) => p !== 'DIRECT')
}

export function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('Web request aborted.'))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () =>
      reject(signal.reason instanceof Error ? signal.reason : new Error('Web request aborted.'))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (err: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(err)
      }
    )
  })
}

export function stripCrossOriginHeaders(headers: Record<string, string>): Record<string, string> {
  const next: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) {
    if (!SENSITIVE_REDIRECT_HEADERS.has(k.toLowerCase())) {
      next[k] = v
    }
  }
  return next
}

/** Dials a validated URL pinning all SSRF-checked dialable IPs (IPv4-preferred, `agent: false`). */
export function sendPinnedDirectGet(
  url: URL,
  dialableAddresses: readonly string[],
  headers: Record<string, string>,
  signal: AbortSignal
): Promise<Response> {
  if (signal.aborted) {
    return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('Web request aborted.'))
  }
  const entries = dialableAddresses.map((address) => ({
    address,
    family: (isIP(address) === 6 ? 6 : 4) as 4 | 6
  }))
  const ordered = [...entries.filter((e) => e.family === 4), ...entries.filter((e) => e.family === 6)]
  const primary = ordered[0]!
  return new Promise<Response>((resolve, reject) => {
    const isHttps = url.protocol === 'https:'
    const bareHost = stripBracketsAndZone(url.hostname)
    const port = url.port ? Number.parseInt(url.port, 10) : isHttps ? 443 : 80
    let settled = false
    const finishReject = (err: Error) => {
      if (settled) {
        return
      }
      settled = true
      signal.removeEventListener('abort', onAbort)
      reject(err)
    }
    const reqFn = isHttps ? httpsRequest : httpRequest
    const req = reqFn(
      {
        protocol: url.protocol,
        hostname: bareHost,
        port,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers,
        agent: false,
        lookup: (_h, opts, cb) => {
          if (typeof opts === 'object' && opts && opts.all) {
            cb(null, ordered)
          } else {
            cb(null, primary.address, primary.family)
          }
        },
        ...(isHttps && isIP(bareHost) === 0 ? { servername: bareHost } : {})
      },
      (res) => {
        if (settled) {
          res.destroy()
          return
        }
        settled = true
        signal.removeEventListener('abort', onAbort)
        resolve(buildWebResponseFromIncoming(res, req, signal))
      }
    )
    const onAbort = () => {
      req.destroy()
      finishReject(signal.reason instanceof Error ? signal.reason : new Error('Web request aborted.'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    req.on('error', (err) => finishReject(err instanceof Error ? err : new Error(String(err))))
    req.end()
  })
}

import http from 'node:http'
import https from 'node:https'
import type { LookupFunction } from 'node:net'
import { assertUpstreamUrlAllowed } from '../model-fabric/model-fabric-address-guard'
import { resolveEnvProxyUrl, sendEnvProxyRequest } from '../model-fabric/model-fabric-env-proxy'
import { guardedLookup, linkPreviewTarget } from './link-preview-address-guard'

const MAX_REDIRECTS = 4
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const USER_AGENT =
  'Mozilla/5.0 (compatible; PelagoLinkPreview/1.0; +https://github.com/UCAS-ZTC/Pelago)'

export type LinkPreviewResource = {
  /** The URL that answered, after redirects. */
  url: URL
  mimeType: string
  contentType: string
  body: Buffer
}

export type LinkPreviewResourceRequest = {
  /** A page keeps what it read up to the cap or `</head>`; an image over the cap is dropped. */
  kind: 'page' | 'image'
  mimeTypes: ReadonlySet<string>
  maxBytes: number
  signal: AbortSignal
  lookup?: LookupFunction
}

type Hop =
  | { kind: 'redirect'; location: string }
  | { kind: 'resource'; resource: LinkPreviewResource }

/** GET without cookies, re-guarding every redirect hop; honors env proxy safely when configured. */
export async function fetchLinkPreviewResource(
  target: string,
  request: LinkPreviewResourceRequest
): Promise<LinkPreviewResource | null> {
  let url = linkPreviewTarget(target)
  for (let redirects = 0; url; redirects++) {
    const hop = await requestOnce(url, request)
    if (hop?.kind !== 'redirect') {
      return hop?.resource ?? null
    }
    url = redirects < MAX_REDIRECTS ? linkPreviewTarget(hop.location, url) : null
  }
  return null
}

async function requestOnceViaEnvProxy(
  url: URL,
  proxyUrl: URL,
  request: LinkPreviewResourceRequest
): Promise<Hop | null> {
  try {
    await assertUpstreamUrlAllowed(url.toString(), { allowPrivateNetwork: false })
  } catch {
    return null
  }
  let response: Response
  try {
    response = await sendEnvProxyRequest(url, proxyUrl, {
      method: 'GET',
      headers: {
        accept: request.kind === 'page' ? 'text/html' : 'image/*',
        'user-agent': USER_AGENT
      },
      signal: request.signal
    })
  } catch {
    return null
  }
  const status = response.status
  const contentType = response.headers.get('content-type') ?? ''
  const mimeType = contentType.split(';')[0].trim().toLowerCase()
  const declaredBytes = Number(response.headers.get('content-length'))
  const location = response.headers.get('location')
  if (REDIRECT_STATUSES.has(status) || status < 200 || status >= 300) {
    await response.body?.cancel().catch(() => undefined)
    return REDIRECT_STATUSES.has(status) && location ? { kind: 'redirect', location } : null
  }
  if (
    !request.mimeTypes.has(mimeType) ||
    (request.kind === 'image' && declaredBytes > request.maxBytes)
  ) {
    await response.body?.cancel().catch(() => undefined)
    return null
  }
  if (!response.body) {
    return { kind: 'resource', resource: { url, mimeType, contentType, body: Buffer.alloc(0) } }
  }
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let size = 0
  let headTail = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) {
        break
      }
      if (!value || value.byteLength === 0) {
        continue
      }
      const chunk = Buffer.from(value)
      size += chunk.length
      if (size > request.maxBytes) {
        if (request.kind === 'image') {
          await reader.cancel().catch(() => undefined)
          return null
        }
        chunks.push(chunk.subarray(0, chunk.length - (size - request.maxBytes)))
        await reader.cancel().catch(() => undefined)
        break
      }
      chunks.push(chunk)
      if (request.kind === 'page') {
        const window = headTail + chunk.toString('latin1')
        if (/<\/head\s*>/i.test(window)) {
          await reader.cancel().catch(() => undefined)
          break
        }
        headTail = window.slice(-8)
      }
    }
    return {
      kind: 'resource',
      resource: { url, mimeType, contentType, body: Buffer.concat(chunks) }
    }
  } catch {
    await reader.cancel().catch(() => undefined)
    return null
  } finally {
    reader.releaseLock()
  }
}

function requestOnce(url: URL, request: LinkPreviewResourceRequest): Promise<Hop | null> {
  if (!request.lookup) {
    const proxyUrl = resolveEnvProxyUrl(url)
    if (proxyUrl) {
      return requestOnceViaEnvProxy(url, proxyUrl, request)
    }
  }
  return new Promise((resolve) => {
    let settled = false
    const settle = (hop: Hop | null): void => {
      if (!settled) {
        settled = true
        resolve(hop)
      }
    }
    const client = url.protocol === 'https:' ? https : http
    const outgoing = client.get(
      url,
      {
        agent: false,
        lookup: request.lookup ?? guardedLookup,
        signal: request.signal,
        headers: {
          accept: request.kind === 'page' ? 'text/html' : 'image/*',
          'user-agent': USER_AGENT
        }
      },
      (response) => {
        const status = response.statusCode ?? 0
        const contentType = response.headers['content-type'] ?? ''
        const mimeType = contentType.split(';')[0].trim().toLowerCase()
        const declaredBytes = Number(response.headers['content-length'])
        const location = response.headers.location
        if (REDIRECT_STATUSES.has(status) || status < 200 || status >= 300) {
          response.destroy()
          settle(REDIRECT_STATUSES.has(status) && location ? { kind: 'redirect', location } : null)
          return
        }
        if (
          !request.mimeTypes.has(mimeType) ||
          (request.kind === 'image' && declaredBytes > request.maxBytes)
        ) {
          response.destroy()
          settle(null)
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        let headTail = ''
        const finish = (): void => {
          response.destroy()
          settle({
            kind: 'resource',
            resource: { url, mimeType, contentType, body: Buffer.concat(chunks) }
          })
        }
        response.on('data', (chunk: Buffer) => {
          if (settled) {
            return
          }
          size += chunk.length
          if (size > request.maxBytes) {
            if (request.kind === 'image') {
              response.destroy()
              settle(null)
              return
            }
            chunks.push(chunk.subarray(0, chunk.length - (size - request.maxBytes)))
            finish()
            return
          }
          chunks.push(chunk)
          if (request.kind === 'page') {
            // Only the new chunk plus a short carry is searched, so the scan stays linear.
            const window = headTail + chunk.toString('latin1')
            if (/<\/head\s*>/i.test(window)) {
              finish()
              return
            }
            headTail = window.slice(-8)
          }
        })
        response.on('end', finish)
        response.on('error', () => settle(null))
        response.on('close', () => settle(null))
      }
    )
    outgoing.on('error', () => settle(null))
  })
}

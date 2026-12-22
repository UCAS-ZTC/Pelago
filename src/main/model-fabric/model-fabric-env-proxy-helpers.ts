// Stream decompression, header conversion, env proxy URL resolution, and Web Response adaptation.
import type { IncomingMessage } from 'node:http'
import { PassThrough, Readable, pipeline } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import { matchesProxyBypassRules } from '../../shared/network/proxy-bypass-rules'

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])
const SUPPORTED_PROXY_PROTOCOLS = new Set(['http:', 'https:', 'socks:', 'socks4:', 'socks5:'])

export function abortReasonOf(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('Request aborted.')
}

export function hasHeaderCaseInsensitive(
  headers: Record<string, string>,
  lowerName: string
): boolean {
  return Object.keys(headers).some((k) => k.toLowerCase() === lowerName)
}

export function incomingHeadersToWeb(raw: IncomingMessage['headers']): Headers {
  const headers = new Headers()
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) {
      continue
    }
    if (Array.isArray(v)) {
      for (const item of v) {
        headers.append(k, item)
      }
    } else {
      headers.set(k, v)
    }
  }
  return headers
}

const MAX_DECOMPRESSED_RESPONSE_BYTES = 16 * 1024 * 1024

export function maybeDecompressResponse(res: IncomingMessage, webHeaders: Headers): Readable {
  const rawEncoding = webHeaders.get('content-encoding')?.split(',')[0]?.trim().toLowerCase() ?? ''
  if (!rawEncoding || rawEncoding === 'identity') {
    return res
  }
  const zlibOpts = { maxOutputLength: MAX_DECOMPRESSED_RESPONSE_BYTES, chunkSize: 16 * 1024 }
  const decoder =
    rawEncoding === 'gzip' || rawEncoding === 'x-gzip'
      ? createGunzip(zlibOpts)
      : rawEncoding === 'deflate'
        ? createInflate(zlibOpts)
        : rawEncoding === 'br'
          ? createBrotliDecompress(zlibOpts)
          : null
  if (!decoder) {
    return res
  }
  webHeaders.delete('content-encoding')
  webHeaders.delete('content-length')
  const out = new PassThrough()
  pipeline(res, decoder, out, () => undefined)
  out.once('close', () => {
    if (!res.destroyed) {
      res.destroy()
    }
  })
  return out
}

function parseProxyUrlCandidate(raw: string): URL | null {
  const trimmed = raw.trim()
  if (!trimmed) {
    return null
  }
  const withScheme = trimmed.includes('://') ? trimmed : `http://${trimmed}`
  try {
    const parsed = new URL(withScheme)
    return SUPPORTED_PROXY_PROTOCOLS.has(parsed.protocol) && parsed.hostname ? parsed : null
  } catch {
    return null
  }
}

/** Resolves the active environment proxy URL for `targetUrl`, honoring `NO_PROXY` bypass rules. */
export function resolveEnvProxyUrl(
  targetUrl: URL,
  env: NodeJS.ProcessEnv = process.env
): URL | null {
  const keys =
    targetUrl.protocol === 'https:'
      ? ['HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy']
      : ['HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']
  let rawProxy = ''
  for (const key of keys) {
    const val = env[key]?.trim()
    if (val) {
      rawProxy = val
      break
    }
  }
  if (!rawProxy) {
    return null
  }
  const noProxy = (env.NO_PROXY ?? env.no_proxy ?? '').trim()
  if (noProxy) {
    const port = targetUrl.port
      ? Number.parseInt(targetUrl.port, 10)
      : targetUrl.protocol === 'https:'
        ? 443
        : 80
    if (
      matchesProxyBypassRules(
        { host: targetUrl.hostname, port },
        noProxy.replace(/,/g, ';'),
        'no-proxy'
      )
    ) {
      return null
    }
  }
  return parseProxyUrlCandidate(rawProxy)
}

export function proxyBasicAuthHeader(proxyUrl: URL): string | undefined {
  if (!proxyUrl.username && !proxyUrl.password) {
    return undefined
  }
  const creds = `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`
  return `Basic ${Buffer.from(creds, 'utf8').toString('base64')}`
}

export function buildWebResponseFromIncoming(
  res: IncomingMessage,
  req: { destroy: (err?: Error) => void },
  signal?: AbortSignal
): Response {
  const status = res.statusCode ?? 502
  const webHeaders = incomingHeadersToWeb(res.headers)
  if (NULL_BODY_STATUSES.has(status)) {
    res.resume()
    return new Response(null, { status, statusText: res.statusMessage ?? '', headers: webHeaders })
  }
  const bodyStream = maybeDecompressResponse(res, webHeaders)
  bodyStream.once('close', () => {
    if (!res.complete) {
      req.destroy()
    }
  })
  const onBodyAbort = () => {
    const err = abortReasonOf(signal!)
    bodyStream.destroy(err)
    res.destroy(err)
    req.destroy(err)
  }
  if (signal) {
    if (signal.aborted) {
      onBodyAbort()
    } else {
      signal.addEventListener('abort', onBodyAbort, { once: true })
      const detach = () => signal.removeEventListener('abort', onBodyAbort)
      bodyStream.once('close', detach)
      res.once('close', detach)
    }
  }
  const webBody = Readable.toWeb(bodyStream) as ReadableStream<Uint8Array>
  return new Response(webBody, {
    status,
    statusText: res.statusMessage ?? '',
    headers: webHeaders
  })
}

export async function initBodyToBytes(body: RequestInit['body']): Promise<Uint8Array | undefined> {
  if (body === undefined || body === null) {
    return undefined
  }
  if (typeof body === 'string') {
    return Buffer.from(body, 'utf8')
  }
  if (body instanceof Uint8Array) {
    return body
  }
  if (body instanceof ArrayBuffer) {
    return new Uint8Array(body)
  }
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
  }
  return new Uint8Array(await new Response(body).arrayBuffer())
}

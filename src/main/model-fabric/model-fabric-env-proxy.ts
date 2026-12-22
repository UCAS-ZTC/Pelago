// Electron-free HTTP/HTTPS env-proxy transport (`HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY` + `NO_PROXY`).
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP, type Socket } from 'node:net'
import {
  checkServerIdentity as tlsCheckServerIdentity,
  connect as tlsConnect,
  type TLSSocket
} from 'node:tls'
import { getMainHttpClient } from '../network/http-client'
import {
  abortReasonOf,
  buildWebResponseFromIncoming,
  hasHeaderCaseInsensitive,
  initBodyToBytes,
  proxyBasicAuthHeader,
  resolveEnvProxyUrl
} from './model-fabric-env-proxy-helpers'

export {
  incomingHeadersToWeb,
  maybeDecompressResponse,
  resolveEnvProxyUrl
} from './model-fabric-env-proxy-helpers'

const DEFAULT_PROXY_TIMEOUT_MS = 30_000

/** Sends one request through an HTTP/HTTPS proxy (absolute-form for HTTP, CONNECT tunnel for HTTPS). */
export async function sendEnvProxyRequest(
  targetUrl: URL,
  proxyUrl: URL,
  input: {
    method: string
    headers: Record<string, string>
    body?: Uint8Array
    signal?: AbortSignal
    connectTimeoutMs?: number
  }
): Promise<Response> {
  if (input.signal?.aborted) {
    throw abortReasonOf(input.signal)
  }
  if (proxyUrl.protocol !== 'http:' && proxyUrl.protocol !== 'https:') {
    const httpClient = getMainHttpClient()
    if (httpClient.proxySession()) {
      return httpClient.fetch(targetUrl.toString(), {
        method: input.method,
        headers: input.headers,
        body: input.body ? Buffer.from(input.body) : undefined,
        redirect: 'manual',
        credentials: 'omit',
        signal: input.signal
      })
    }
    throw new Error(
      `Unsupported proxy protocol "${proxyUrl.protocol}" in headless Node runtime; use an http:// or https:// proxy URL.`
    )
  }

  const proxyIsHttps = proxyUrl.protocol === 'https:'
  const proxyHost = proxyUrl.hostname.replace(/^\[(.*)\]$/, '$1')
  const proxyPort = proxyUrl.port ? Number.parseInt(proxyUrl.port, 10) : proxyIsHttps ? 443 : 80
  const proxyAuth = proxyBasicAuthHeader(proxyUrl)
  const timeoutMs = input.connectTimeoutMs ?? DEFAULT_PROXY_TIMEOUT_MS
  const headers: Record<string, string> = { ...input.headers }
  if (!hasHeaderCaseInsensitive(headers, 'accept-encoding')) {
    headers['accept-encoding'] = 'identity'
  }
  if (input.body && !hasHeaderCaseInsensitive(headers, 'content-length')) {
    headers['content-length'] = String(input.body.byteLength)
  }
  if (!hasHeaderCaseInsensitive(headers, 'host')) {
    headers.host = targetUrl.host
  }

  const writeBody = (req: ReturnType<typeof httpRequest>): void => {
    if (input.body && input.body.byteLength > 0) {
      req.end(Buffer.from(input.body.buffer, input.body.byteOffset, input.body.byteLength))
    } else {
      req.end()
    }
  }

  const proxyReqFn = proxyIsHttps ? httpsRequest : httpRequest
  if (targetUrl.protocol === 'http:') {
    if (proxyAuth && !hasHeaderCaseInsensitive(headers, 'proxy-authorization')) {
      headers['proxy-authorization'] = proxyAuth
    }
    return new Promise<Response>((resolve, reject) => {
      let settled = false
      const finishReject = (err: Error) => {
        if (settled) {
          return
        }
        settled = true
        clearTimeout(timer)
        input.signal?.removeEventListener('abort', onAbort)
        reject(err)
      }
      const req = proxyReqFn(
        {
          protocol: proxyUrl.protocol,
          hostname: proxyHost,
          port: proxyPort,
          path: targetUrl.toString(),
          method: input.method,
          headers,
          ...(proxyIsHttps && isIP(proxyHost) === 0 ? { servername: proxyHost } : {})
        },
        (res) => {
          if (settled) {
            res.destroy()
            return
          }
          settled = true
          clearTimeout(timer)
          input.signal?.removeEventListener('abort', onAbort)
          resolve(buildWebResponseFromIncoming(res, req, input.signal))
        }
      )
      req.on('error', (error) =>
        finishReject(error instanceof Error ? error : new Error(String(error)))
      )
      const timer = setTimeout(() => {
        req.destroy(new Error(`Proxy connection timed out after ${timeoutMs}ms.`))
      }, timeoutMs)
      timer.unref?.()
      const onAbort = () => {
        const err = abortReasonOf(input.signal!)
        req.destroy(err)
        finishReject(err)
      }
      input.signal?.addEventListener('abort', onAbort, { once: true })
      req.once('close', () => {
        clearTimeout(timer)
        input.signal?.removeEventListener('abort', onAbort)
      })
      writeBody(req)
    })
  }

  // HTTPS target over HTTP(S) proxy: establish CONNECT tunnel, then send TLS request over the tunnel socket.
  const bareTargetHost = targetUrl.hostname.replace(/^\[(.*)\]$/, '$1')
  const targetPort = targetUrl.port ? Number.parseInt(targetUrl.port, 10) : 443
  const connectAuthority = `${isIP(bareTargetHost) === 6 ? `[${bareTargetHost}]` : bareTargetHost}:${targetPort}`
  const connectHeaders: Record<string, string> = { host: connectAuthority }
  if (proxyAuth) {
    connectHeaders['proxy-authorization'] = proxyAuth
  }

  return new Promise<Response>((resolve, reject) => {
    let settled = false
    let activeInnerReq: ReturnType<typeof httpsRequest> | null = null
    let tunnelSocket: Socket | null = null
    let tlsSocket: TLSSocket | null = null
    const finishReject = (err: Error) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      input.signal?.removeEventListener('abort', onAbort)
      activeInnerReq?.destroy(err)
      tlsSocket?.destroy(err)
      tunnelSocket?.destroy(err)
      reject(err)
    }
    const connectReq = proxyReqFn({
      protocol: proxyUrl.protocol,
      hostname: proxyHost,
      port: proxyPort,
      method: 'CONNECT',
      path: connectAuthority,
      headers: connectHeaders,
      ...(proxyIsHttps && isIP(proxyHost) === 0 ? { servername: proxyHost } : {})
    })
    const timer = setTimeout(() => {
      const err = new Error(`Proxy tunnel timed out after ${timeoutMs}ms.`)
      connectReq.destroy(err)
      finishReject(err)
    }, timeoutMs)
    timer.unref?.()
    const onAbort = () => {
      const err = abortReasonOf(input.signal!)
      connectReq.destroy(err)
      finishReject(err)
    }
    input.signal?.addEventListener('abort', onAbort, { once: true })

    connectReq.on('error', (error) =>
      finishReject(error instanceof Error ? error : new Error(String(error)))
    )
    connectReq.on('response', (res) => {
      res.resume()
      finishReject(
        new Error(
          `Proxy CONNECT to ${connectAuthority} rejected with HTTP ${res.statusCode ?? 502}.`
        )
      )
    })
    connectReq.on('connect', (connectRes, socket) => {
      tunnelSocket = socket
      if (settled || input.signal?.aborted) {
        socket.destroy()
        return
      }
      if (connectRes.statusCode !== 200) {
        socket.destroy()
        finishReject(
          new Error(
            `Proxy CONNECT to ${connectAuthority} failed with HTTP ${connectRes.statusCode ?? 502}.`
          )
        )
        return
      }
      const isIpTarget = isIP(bareTargetHost) !== 0
      tlsSocket = tlsConnect({
        socket,
        ...(isIpTarget
          ? {
              checkServerIdentity: (_host, cert) => tlsCheckServerIdentity(bareTargetHost, cert)
            }
          : { servername: bareTargetHost })
      })
      tlsSocket.on('error', (error) =>
        finishReject(error instanceof Error ? error : new Error(String(error)))
      )
      const upgraded = tlsSocket
      const tlsReq = httpsRequest(
        {
          protocol: 'https:',
          hostname: bareTargetHost,
          port: targetPort,
          path: `${targetUrl.pathname}${targetUrl.search}`,
          method: input.method,
          headers,
          agent: false,
          createConnection: () => upgraded,
          ...(isIP(bareTargetHost) === 0 ? { servername: bareTargetHost } : {})
        },
        (res) => {
          if (settled) {
            res.destroy()
            return
          }
          settled = true
          clearTimeout(timer)
          input.signal?.removeEventListener('abort', onAbort)
          resolve(buildWebResponseFromIncoming(res, tlsReq, input.signal))
        }
      )
      activeInnerReq = tlsReq
      tlsReq.on('error', (error) =>
        finishReject(error instanceof Error ? error : new Error(String(error)))
      )
      tlsReq.once('close', () => {
        clearTimeout(timer)
        input.signal?.removeEventListener('abort', onAbort)
      })
      writeBody(tlsReq)
    })
    connectReq.end()
  })
}

/** Built-in default `proxyFetch` honoring `HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY` & `NO_PROXY`. */
export function createDefaultEnvProxyFetch(): (
  url: string,
  init?: RequestInit & { connectTimeoutMs?: number }
) => Promise<Response> {
  return async (rawUrl, init) => {
    const targetUrl = new URL(rawUrl)
    const proxyUrl = resolveEnvProxyUrl(targetUrl)
    if (!proxyUrl) {
      throw new Error(`No active proxy configured for ${targetUrl.origin}.`)
    }
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value
    })
    const body = await initBodyToBytes(init?.body)
    return sendEnvProxyRequest(targetUrl, proxyUrl, {
      method: (init?.method ?? 'GET').toUpperCase(),
      headers,
      body,
      signal: init?.signal ?? undefined,
      ...(init?.connectTimeoutMs !== undefined ? { connectTimeoutMs: init.connectTimeoutMs } : {})
    })
  }
}

// Feishu/Lark WebSocket endpoint bootstrap, Electron system-proxy resolution, ClientConfig parser & shared WS types.
import type { LookupFunction } from 'node:net'
import { isIP } from 'node:net'
import type WebSocket from 'ws'
import type { FeishuDomain } from '../../shared/im-bridge/im-bridge-schemas'
import {
  isExplicitLoopbackHost,
  isForbiddenHostLabel
} from '../../shared/model-fabric/model-fabric-url-normalization'
import {
  createEnvProxiedWebSocket,
  resolveEnvProxyUrlForWebSocket
} from '../../shared/network/websocket/env-proxy-websocket-agent'
import { assertUpstreamUrlAllowed } from '../model-fabric/model-fabric-address-guard'
import type { UpstreamFetchFn } from '../model-fabric/model-fabric-pinned-fetch'
import { getMainHttpClient } from '../network/http-client'
import { parseJsonRecord, toJsonRecord } from './feishu-ws-frame-reassembler'

export function wsRawDataToBytes(data: WebSocket.RawData): Uint8Array {
  if (data instanceof Uint8Array) {
    return data
  }
  return Array.isArray(data) ? Buffer.concat(data) : new Uint8Array(data)
}

function createPinnedWsLookup(pinnedAddress: string): LookupFunction {
  const family = isIP(pinnedAddress) === 6 ? 6 : 4
  return (_host, opts, callback) => {
    if (typeof opts === 'object' && opts && opts.all) {
      callback(null, [{ address: pinnedAddress, family }])
    } else {
      callback(null, pinnedAddress, family)
    }
  }
}

/** Parses Chromium PAC/system proxy result (e.g. `PROXY 127.0.0.1:7890; DIRECT`) into an HTTP(S) proxy URL. */
export function parseElectronProxyStringForWs(resolved: string): string | null {
  for (const rawEntry of resolved.split(';')) {
    const trimmed = rawEntry.trim()
    if (!trimmed || trimmed.toUpperCase() === 'DIRECT') {
      continue
    }
    const parts = trimmed.split(/\s+/)
    if (parts.length < 2) {
      continue
    }
    const scheme = parts[0]!.toUpperCase()
    const hostPort = parts[1]!
    if (scheme === 'PROXY' || scheme === 'HTTP') {
      return `http://${hostPort}`
    }
    if (scheme === 'HTTPS') {
      return `https://${hostPort}`
    }
  }
  return null
}

/** Resolves Electron desktop system proxy (when `useSystemProxy` is enabled) into an env map for `createEnvProxiedWebSocket`. */
export async function resolveFeishuWsProxyEnv(
  wsUrl: string,
  useSystemProxy: boolean
): Promise<Record<string, string | undefined>> {
  const parsed = new URL(wsUrl)
  if (isExplicitLoopbackHost(parsed.hostname)) {
    return {}
  }
  const baseEnv: Record<string, string | undefined> = { ...process.env }
  if (!useSystemProxy) {
    return baseEnv
  }
  const proxySession = getMainHttpClient().proxySession()
  if (!proxySession) {
    return baseEnv
  }
  const probeUrl = new URL(wsUrl)
  probeUrl.protocol = probeUrl.protocol === 'wss:' ? 'https:' : 'http:'
  const resolved = await proxySession.resolveProxy(probeUrl.toString()).catch(() => 'DIRECT')
  const proxyUrl = parseElectronProxyStringForWs(resolved)
  if (!proxyUrl) {
    return baseEnv
  }
  return {
    ...baseEnv,
    HTTPS_PROXY: proxyUrl,
    HTTP_PROXY: proxyUrl,
    https_proxy: proxyUrl,
    http_proxy: proxyUrl,
    NO_PROXY: '',
    no_proxy: ''
  }
}

export function openFeishuWebSocket(
  url: string,
  customFactory?: (url: string) => WebSocket,
  pinnedAddress?: string,
  proxyEnv?: Record<string, string | undefined>
): WebSocket {
  if (customFactory) {
    return customFactory(url)
  }
  const isLoopbackWs = isExplicitLoopbackHost(new URL(url).hostname)
  const effectiveEnv = isLoopbackWs ? {} : (proxyEnv ?? process.env)
  const usesProxy = !isLoopbackWs && resolveEnvProxyUrlForWebSocket(url, effectiveEnv) !== null
  return createEnvProxiedWebSocket(
    url,
    {
      handshakeTimeout: 15_000,
      maxPayload: 4 * 1024 * 1024,
      followRedirects: false,
      ...(!usesProxy && pinnedAddress && isIP(pinnedAddress) !== 0
        ? { lookup: createPinnedWsLookup(pinnedAddress) }
        : {})
    },
    effectiveEnv
  )
}

const textEncoder = new TextEncoder()

export type FeishuClientConfig = {
  reconnectCount: number
  reconnectIntervalSec: number
  reconnectNonceSec: number
  pingIntervalSec: number
}

export const DEFAULT_FEISHU_CLIENT_CONFIG: FeishuClientConfig = {
  reconnectCount: -1,
  reconnectIntervalSec: 10,
  reconnectNonceSec: 5,
  pingIntervalSec: 120
}

export type FeishuCardActionResponse = {
  toast?: { type: 'info' | 'success' | 'warning' | 'error'; content: string }
  card?: { type: 'raw'; data: Record<string, unknown> }
}

export type FeishuWsCallbacks = {
  onStatus: (state: 'connecting' | 'connected' | 'disconnected' | 'error', error?: string) => void
  onEvent: (eventType: string, payload: Record<string, unknown>) => Promise<void> | void
  onCardAction: (
    payload: Record<string, unknown>
  ) => Promise<FeishuCardActionResponse | null | undefined>
  onLateCardUpdate?: (openMessageId: string, card: Record<string, unknown>) => Promise<void> | void
}

export type FeishuWsClientOptions = {
  appId: string
  appSecret: string
  domain: FeishuDomain
  customBaseUrl?: string
  allowPrivateNetwork?: boolean
  useSystemProxy?: boolean
  fetchUpstream?: UpstreamFetchFn
  createWebSocket?: (url: string) => WebSocket
  callbacks: FeishuWsCallbacks
}

export function computeFeishuReconnectDelayMs(
  cfg: FeishuClientConfig,
  attempt: number,
  withJitter: (baseMs: number) => number
): number {
  const baseMs = Math.min(
    cfg.reconnectIntervalSec * 1000,
    Math.min(60_000, 1500 * 2 ** Math.min(attempt - 1, 5))
  )
  const nonceMs = Math.floor(Math.random() * cfg.reconnectNonceSec * 1000)
  return withJitter(baseMs) + nonceMs
}

export function normalizeWsUrlForGuard(wsUrl: string, allowPrivateNetwork: boolean): string {
  let parsed: URL
  try {
    parsed = new URL(wsUrl)
  } catch {
    throw new Error('Feishu returned a malformed WebSocket URL.')
  }
  if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') {
    throw new Error(`Unsupported Feishu WebSocket scheme: ${parsed.protocol}`)
  }
  if (
    parsed.protocol === 'ws:' &&
    !allowPrivateNetwork &&
    !isExplicitLoopbackHost(parsed.hostname)
  ) {
    throw new Error('Refusing plaintext ws:// Feishu endpoint on non-loopback host.')
  }
  parsed.protocol = parsed.protocol === 'wss:' ? 'https:' : 'http:'
  return parsed.toString()
}

export function mergeFeishuClientConfig(
  current: FeishuClientConfig,
  raw: Record<string, unknown> | null
): FeishuClientConfig {
  if (!raw) {
    return current
  }
  const num = (key: string, fallback: number, min: number) =>
    typeof raw[key] === 'number' && Number.isFinite(raw[key]) && raw[key] >= min
      ? raw[key]
      : fallback
  return {
    reconnectCount:
      typeof raw.ReconnectCount === 'number' && Number.isFinite(raw.ReconnectCount)
        ? raw.ReconnectCount
        : current.reconnectCount,
    reconnectIntervalSec: num('ReconnectInterval', current.reconnectIntervalSec, 1),
    reconnectNonceSec: num('ReconnectNonce', current.reconnectNonceSec, 0),
    pingIntervalSec: num('PingInterval', current.pingIntervalSec, 5)
  }
}

export async function fetchFeishuWsEndpoint(args: {
  baseUrl: string
  appId: string
  appSecret: string
  allowPrivateNetwork: boolean
  useSystemProxy?: boolean
  fetchUpstream: UpstreamFetchFn
  signal: AbortSignal
  redactSecret: (text: string) => string
}): Promise<{
  url: string
  serviceId: number
  clientConfig: Record<string, unknown> | null
  pinnedAddress?: string
  proxyEnv?: Record<string, string | undefined>
}> {
  const res = await args.fetchUpstream({
    url: `${args.baseUrl}/callback/ws/endpoint`,
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8', locale: 'zh' },
    body: textEncoder.encode(JSON.stringify({ AppID: args.appId, AppSecret: args.appSecret })),
    signal: args.signal,
    allowPrivateNetwork: args.allowPrivateNetwork,
    connectTimeoutMs: 15_000
  })
  const parsed = parseJsonRecord(await res.text())
  const data = toJsonRecord(parsed?.data)
  const wsUrl = typeof data?.URL === 'string' ? data.URL : ''
  if (!res.ok || parsed?.code !== 0 || !wsUrl) {
    const msg = typeof parsed?.msg === 'string' ? parsed.msg : `HTTP ${res.status}`
    throw new Error(
      args.redactSecret(`Feishu ws endpoint failed (${String(parsed?.code ?? res.status)}): ${msg}`)
    )
  }
  const guardUrl = normalizeWsUrlForGuard(wsUrl, args.allowPrivateNetwork)
  const parsedGuard = new URL(guardUrl)
  if (parsedGuard.username || parsedGuard.password || isForbiddenHostLabel(parsedGuard.hostname)) {
    throw new Error(`Blocked Feishu WebSocket hostname: ${parsedGuard.hostname}`)
  }
  const proxyEnv = await resolveFeishuWsProxyEnv(wsUrl, args.useSystemProxy !== false)
  const willUseProxy =
    !isExplicitLoopbackHost(parsedGuard.hostname) &&
    resolveEnvProxyUrlForWebSocket(wsUrl, proxyEnv) !== null
  const bareHost = parsedGuard.hostname.replace(/^\[(.*)\]$/, '$1')
  let pinnedAddress: string | undefined
  if (!willUseProxy || isIP(bareHost) !== 0) {
    const checked = await assertUpstreamUrlAllowed(guardUrl, {
      allowPrivateNetwork: args.allowPrivateNetwork
    })
    pinnedAddress = willUseProxy ? undefined : checked.dialableAddresses[0]
  }
  const sid = Number.parseInt(new URL(wsUrl).searchParams.get('service_id') ?? '0', 10)
  return {
    url: wsUrl,
    serviceId: Number.isFinite(sid) ? sid : 0,
    clientConfig: toJsonRecord(data?.ClientConfig),
    ...(pinnedAddress ? { pinnedAddress } : {}),
    proxyEnv
  }
}

export function redactFeishuText(text: string, appSecret: string): string {
  const withoutSecret = appSecret ? text.split(appSecret).join('[REDACTED]') : text
  return withoutSecret.replace(
    /\b(https?|wss?):\/\/(?:[^/\s@]+@)?([^/\s?#]+(?:\/[^\s?#]*)?)\?[^\s#]*/gi,
    '$1://$2?[REDACTED]'
  )
}

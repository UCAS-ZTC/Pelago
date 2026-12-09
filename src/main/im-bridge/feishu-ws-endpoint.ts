// Feishu/Lark WebSocket endpoint bootstrap, ClientConfig parser, and shared WS types.
import type { LookupFunction } from 'node:net'
import { isIP } from 'node:net'
import type WebSocket from 'ws'
import type { FeishuDomain } from '../../shared/im-bridge/im-bridge-schemas'
import { isExplicitLoopbackHost } from '../../shared/model-fabric/model-fabric-url-normalization'
import { createEnvProxiedWebSocket } from '../../shared/network/websocket/env-proxy-websocket-agent'
import { assertUpstreamUrlAllowed } from '../model-fabric/model-fabric-address-guard'
import type { UpstreamFetchFn } from '../model-fabric/model-fabric-pinned-fetch'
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

export function openFeishuWebSocket(
  url: string,
  customFactory?: (url: string) => WebSocket,
  pinnedAddress?: string
): WebSocket {
  if (customFactory) {
    return customFactory(url)
  }
  const isLoopbackWs = isExplicitLoopbackHost(new URL(url).hostname)
  return createEnvProxiedWebSocket(
    url,
    {
      handshakeTimeout: 15_000,
      maxPayload: 4 * 1024 * 1024,
      followRedirects: false,
      ...(pinnedAddress && isIP(pinnedAddress) !== 0
        ? { lookup: createPinnedWsLookup(pinnedAddress) }
        : {})
    },
    isLoopbackWs ? {} : process.env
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
  fetchUpstream: UpstreamFetchFn
  signal: AbortSignal
  redactSecret: (text: string) => string
}): Promise<{
  url: string
  serviceId: number
  clientConfig: Record<string, unknown> | null
  pinnedAddress?: string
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
  const checked = await assertUpstreamUrlAllowed(
    normalizeWsUrlForGuard(wsUrl, args.allowPrivateNetwork),
    { allowPrivateNetwork: args.allowPrivateNetwork }
  )
  const sid = Number.parseInt(new URL(wsUrl).searchParams.get('service_id') ?? '0', 10)
  return {
    url: wsUrl,
    serviceId: Number.isFinite(sid) ? sid : 0,
    clientConfig: toJsonRecord(data?.ClientConfig),
    ...(checked.dialableAddresses[0] ? { pinnedAddress: checked.dialableAddresses[0] } : {})
  }
}

export function redactFeishuText(text: string, appSecret: string): string {
  const withoutSecret = appSecret ? text.split(appSecret).join('[REDACTED]') : text
  return withoutSecret.replace(
    /\b(https?|wss?):\/\/(?:[^/\s@]+@)?([^/\s?#]+(?:\/[^\s?#]*)?)\?[^\s#]*/gi,
    '$1://$2?[REDACTED]'
  )
}

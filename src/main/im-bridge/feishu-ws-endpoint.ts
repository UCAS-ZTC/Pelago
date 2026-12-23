// Feishu/Lark WebSocket endpoint bootstrap, SSRF guard, ClientConfig parser & shared WS types.
import { isIP } from 'node:net'
import type WebSocket from 'ws'
import { redactSecretLike } from '../../shared/crash-reporting/crash-report-redaction'
import type { FeishuDomain } from '../../shared/im-bridge/im-bridge-schemas'
import {
  isExplicitLoopbackHost,
  isForbiddenHostLabel
} from '../../shared/model-fabric/model-fabric-url-normalization'
import { resolveEnvProxyUrlForWebSocket } from '../../shared/network/websocket/env-proxy-websocket-agent'
import { assertUpstreamUrlAllowed } from '../model-fabric/model-fabric-address-guard'
import type { UpstreamFetchFn } from '../model-fabric/model-fabric-pinned-fetch'
import { classifyFeishuApiError } from './feishu-api-diagnostics'
import { parseJsonRecord, toJsonRecord } from './feishu-ws-frame-reassembler'
import { resolveFeishuWsProxyEnv } from './feishu-ws-proxy'
import { readBoundedResponseText, withTotalTimeoutSignal } from './im-bridge-multipart'
export {
  openFeishuWebSocket,
  parseElectronProxyStringForWs,
  resolveFeishuWsProxyEnv,
  wsRawDataToBytes
} from './feishu-ws-proxy'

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
  onLateCardUpdate?: (
    openMessageId: string,
    card: Record<string, unknown>,
    ctx?: { operatorOpenId?: string; openChatId?: string }
  ) => Promise<void> | void
  onLateCardError?: (ctx: {
    operatorOpenId?: string
    openMessageId?: string
    openChatId?: string
    errorMessage: string
  }) => Promise<void> | void
}

export type FeishuWsClientOptions = {
  appId: string
  appSecret: string
  domain: FeishuDomain
  customBaseUrl?: string
  allowPrivateNetwork?: boolean
  useSystemProxy?: boolean
  locale?: 'zh' | 'en'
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

const OFFICIAL_FEISHU_WS_SUFFIXES = ['feishu.cn', 'larksuite.com', 'larkoffice.com', 'byteoversea.com']

function isOfficialFeishuHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, '')
  return OFFICIAL_FEISHU_WS_SUFFIXES.some((s) => lower === s || lower.endsWith(`.${s}`))
}

function raceSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('Request aborted.'))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason instanceof Error ? signal.reason : new Error('Request aborted.'))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (v) => { signal.removeEventListener('abort', onAbort); resolve(v) },
      (e) => { signal.removeEventListener('abort', onAbort); reject(e) }
    )
  })
}

export function normalizeWsUrlForGuard(
  wsUrl: string,
  allowPrivateNetwork: boolean,
  allowLoopback = allowPrivateNetwork
): string {
  let parsed: URL
  try {
    parsed = new URL(wsUrl)
  } catch {
    throw new Error('Feishu returned a malformed WebSocket URL.')
  }
  if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') {
    throw new Error(`Unsupported Feishu WebSocket scheme: ${parsed.protocol}`)
  }
  const loopbackWs = isExplicitLoopbackHost(parsed.hostname)
  if (loopbackWs && !allowLoopback) {
    throw new Error('Refusing loopback Feishu WebSocket endpoint when private network is disabled.')
  }
  if (parsed.protocol === 'ws:' && !allowPrivateNetwork && !(loopbackWs && allowLoopback)) {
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
  customBaseUrl?: string
  appId: string
  appSecret: string
  allowPrivateNetwork: boolean
  useSystemProxy?: boolean
  locale?: 'zh' | 'en'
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
  const bounded = withTotalTimeoutSignal(args.signal, 20_000)
  let res: Response
  let rawText: string
  try {
    res = await args.fetchUpstream({
      url: `${args.baseUrl}/callback/ws/endpoint`,
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8',
        locale: args.locale === 'en' ? 'en' : 'zh'
      },
      body: textEncoder.encode(JSON.stringify({ AppID: args.appId, AppSecret: args.appSecret })),
      signal: bounded.signal,
      allowPrivateNetwork: args.allowPrivateNetwork,
      connectTimeoutMs: 15_000
    })
    rawText = await readBoundedResponseText(res, 128 * 1024, bounded.signal)
  } finally {
    bounded.dispose()
  }
  const parsed = parseJsonRecord(rawText)
  const data = toJsonRecord(parsed?.data)
  const wsUrl = typeof data?.URL === 'string' ? data.URL : ''
  if (!res.ok || parsed?.code !== 0 || !wsUrl) {
    const code = typeof parsed?.code === 'number' ? parsed.code : undefined
    const msg = typeof parsed?.msg === 'string' ? parsed.msg : `HTTP ${res.status}`
    throw classifyFeishuApiError({
      httpStatus: res.status,
      apiCode: code,
      msg,
      rawBody: rawText,
      fallbackMessage: args.redactSecret(
        `Feishu ws endpoint failed (${String(code ?? res.status)}): ${msg}`
      )
    })
  }
  const baseHostIsLoopback = isExplicitLoopbackHost(new URL(args.baseUrl).hostname)
  const allowLoopback = args.allowPrivateNetwork || baseHostIsLoopback
  const guardUrl = normalizeWsUrlForGuard(wsUrl, args.allowPrivateNetwork, allowLoopback)
  const parsedGuard = new URL(guardUrl)
  if (parsedGuard.username || parsedGuard.password || isForbiddenHostLabel(parsedGuard.hostname)) {
    throw new Error(`Blocked Feishu WebSocket hostname: ${parsedGuard.hostname}`)
  }
  if (!args.customBaseUrl && !baseHostIsLoopback && !isOfficialFeishuHost(parsedGuard.hostname)) {
    throw new Error(`Blocked non-official Feishu WebSocket hostname: ${parsedGuard.hostname}`)
  }
  const proxyEnv = await raceSignal(
    resolveFeishuWsProxyEnv(wsUrl, args.useSystemProxy !== false),
    args.signal
  )
  const willUseProxy =
    !isExplicitLoopbackHost(parsedGuard.hostname) &&
    resolveEnvProxyUrlForWebSocket(wsUrl, proxyEnv) !== null
  const bareHost = parsedGuard.hostname.replace(/^\[(.*)\]$/, '$1')
  let pinnedAddress: string | undefined
  if (!willUseProxy || isIP(bareHost) !== 0) {
    const checked = await raceSignal(
      assertUpstreamUrlAllowed(guardUrl, { allowPrivateNetwork: args.allowPrivateNetwork }),
      args.signal
    )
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
  const withoutUrls = withoutSecret.replace(
    /\b(https?|wss?):\/\/(?:[^/\s@]+@)?([^/\s?#]+(?:\/[^\s?#]*)?)(\?[^\s#]*)?/gi,
    (_m, scheme: string, hostPath: string, query?: string) =>
      `${scheme}://${hostPath}${query ? '?[REDACTED]' : ''}`
  )
  return redactSecretLike(withoutUrls)
}

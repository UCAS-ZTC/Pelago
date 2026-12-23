// Electron system-proxy resolution & SSRF-pinned WebSocket opener for Feishu/Lark Long Connection.
import type { LookupFunction } from 'node:net'
import { isIP } from 'node:net'
import type WebSocket from 'ws'
import { isExplicitLoopbackHost } from '../../shared/model-fabric/model-fabric-url-normalization'
import {
  createEnvProxiedWebSocket,
  resolveEnvProxyUrlForWebSocket
} from '../../shared/network/websocket/env-proxy-websocket-agent'
import { getMainHttpClient } from '../network/http-client'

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

/** Parses Chromium PAC/system proxy result; returns null immediately when `DIRECT` is primary. */
export function parseElectronProxyStringForWs(resolved: string): string | null {
  for (const rawEntry of resolved.split(';')) {
    const trimmed = rawEntry.trim()
    if (!trimmed) {
      continue
    }
    if (trimmed.toUpperCase() === 'DIRECT') {
      return null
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

/** Resolves Electron desktop system proxy (when `useSystemProxy` is enabled) into an env map for WS. */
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

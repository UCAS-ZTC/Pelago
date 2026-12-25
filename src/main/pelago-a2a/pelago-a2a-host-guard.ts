// Strict HTTP Host allowlist & cross-site Agent Card request guards for Pelago A2A Server (R2-24).
import type { IncomingMessage } from 'node:http'
import { hostname as osHostname } from 'node:os'
import type { PelagoA2aServerConfig } from '../../shared/pelago-a2a/pelago-a2a-contract'
import { detectActiveLanAddresses, parseSafeHttpHostHeader } from './pelago-a2a-network'
import { PelagoA2aHttpError } from './pelago-a2a-server-auth'

export type ExtendedA2aServerConfig = PelagoA2aServerConfig & {
  allowedHosts?: readonly string[]
  publicOrigin?: string | null
}

function isAllowedPublicBaseHost(
  safeHost: string,
  publicBaseUrl: string | null | undefined
): boolean {
  const trimmed = publicBaseUrl?.trim()
  if (!trimmed) {
    return false
  }
  try {
    const pub = new URL(trimmed)
    if (pub.protocol !== 'http:' && pub.protocol !== 'https:') {
      return false
    }
    if (safeHost.toLowerCase() === pub.host.toLowerCase()) {
      return true
    }
    const parsed = new URL(`http://${safeHost}`)
    const pubDefaultPort = pub.protocol === 'https:' ? '443' : '80'
    return (
      !pub.port &&
      parsed.hostname.toLowerCase() === pub.hostname.toLowerCase() &&
      (parsed.port === '' || parsed.port === pubDefaultPort)
    )
  } catch {
    return false
  }
}

function isAllowedConfiguredHost(
  safeHost: string,
  bare: string,
  reqPort: number,
  listeningPort: number | null,
  allowedHosts: readonly string[] | undefined
): boolean {
  if (!allowedHosts || allowedHosts.length === 0) {
    return false
  }
  const lowerSafe = safeHost.toLowerCase()
  for (const raw of allowedHosts) {
    const normalized = parseSafeHttpHostHeader(raw)
    if (!normalized) {
      continue
    }
    if (normalized.toLowerCase() === lowerSafe) {
      return true
    }
    const parsed = new URL(`http://${normalized}`)
    const allowedBare = parsed.hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase()
    if (!parsed.port && allowedBare === bare && (listeningPort === null || reqPort === listeningPort)) {
      return true
    }
  }
  return false
}

/** Validates HTTP `Host` header against strict allowlist in BOTH `127.0.0.1` and `0.0.0.0` LAN modes (throws 421). */
export function assertValidA2aHostHeader(
  req: IncomingMessage,
  config: ExtendedA2aServerConfig,
  listeningHost: '127.0.0.1' | '0.0.0.0' | null,
  listeningPort: number | null
): string {
  const safeHost = parseSafeHttpHostHeader(req.headers.host)
  if (!safeHost) {
    throw new PelagoA2aHttpError(421, -32003, 'Misdirected Request: invalid Host header.')
  }
  const parsed = new URL(`http://${safeHost}`)
  const bare = parsed.hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase()
  const reqPort = parsed.port ? Number.parseInt(parsed.port, 10) : 80
  const portMatches = listeningPort === null || reqPort === listeningPort

  if ((bare === '127.0.0.1' || bare === 'localhost' || bare === '::1') && portMatches) {
    return safeHost
  }
  if (
    isAllowedPublicBaseHost(safeHost, config.publicBaseUrl) ||
    isAllowedPublicBaseHost(safeHost, config.publicOrigin)
  ) {
    return safeHost
  }
  if (isAllowedConfiguredHost(safeHost, bare, reqPort, listeningPort, config.allowedHosts)) {
    return safeHost
  }
  if (listeningHost === '0.0.0.0' && portMatches) {
    const lanAddrs = detectActiveLanAddresses()
    if (lanAddrs.has(bare)) {
      return safeHost
    }
    const localHostname = osHostname().trim().toLowerCase()
    if (localHostname && (bare === localHostname || bare === `${localHostname}.local`)) {
      return safeHost
    }
  }
  throw new PelagoA2aHttpError(
    421,
    -32003,
    'Misdirected Request: Host header not allowed for A2A server.'
  )
}

export function isCrossSiteAgentCardRequest(
  req: IncomingMessage,
  config: ExtendedA2aServerConfig,
  listeningPort: number | null,
  advertisedHost: string,
  validatedHost: string
): boolean {
  const secFetchSite =
    typeof req.headers['sec-fetch-site'] === 'string'
      ? req.headers['sec-fetch-site'].trim().toLowerCase()
      : ''
  if (secFetchSite === 'cross-site') {
    return true
  }
  const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : ''
  if (!rawOrigin) {
    return false
  }
  const allowed = new Set<string>()
  if (listeningPort !== null) {
    allowed.add(`http://127.0.0.1:${listeningPort}`)
    allowed.add(`http://localhost:${listeningPort}`)
    allowed.add(`http://[::1]:${listeningPort}`)
    allowed.add(`http://${advertisedHost}:${listeningPort}`.toLowerCase())
  }
  allowed.add(`http://${validatedHost}`.toLowerCase())
  for (const originUrl of [config.publicBaseUrl, config.publicOrigin]) {
    if (originUrl?.trim()) {
      try {
        allowed.add(new URL(originUrl.trim()).origin.toLowerCase())
      } catch {
        // Ignore malformed optional origin URL.
      }
    }
  }
  return !allowed.has(rawOrigin.toLowerCase())
}

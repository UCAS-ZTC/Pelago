import type { IncomingHttpHeaders, IncomingMessage, RequestListener, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import {
  ALLOWED_ORIGINS_ENV_VARS,
  expectedPortMatches,
  isLocalNonRebindableHost,
  isStrictLoopbackHost,
  isValidChromeExtensionId,
  isValidWorktreeLabelHost,
  matchesAllowlist,
  parseAllowedOriginEntries,
  parseChromeExtensionOrigin,
  parseHostAuthority,
  parseOriginAuthority,
  portsEquivalent,
  readEnvAllowedOrigins,
  type AllowedOriginEntry,
  type ParsedAuthority
} from './local-http-authority-parser'

export {
  ALLOWED_ORIGINS_ENV_VARS,
  isStrictLoopbackHost,
  isValidChromeExtensionId,
  parseAllowedOriginEntries,
  parseChromeExtensionOrigin,
  parseHostAuthority,
  parseOriginAuthority,
  type AllowedOriginEntry
}

const DEFAULT_WORKTREE_LABEL_SUFFIX = '.orca.localhost'

export type LocalHttpOriginGuardMode =
  | 'strict-worktree-label-proxy'
  | 'paired-browser'
  | 'strict-loopback'
  | 'chrome-extension'

export type LocalHttpOriginGuardOptions = {
  mode: LocalHttpOriginGuardMode
  /** Expected bound port; enforced when positive in strict modes. */
  expectedPort?: number | null
  /** Explicit allowlist entries (origins or host[:port]), e.g. from --pairing-address or env. */
  allowedOrigins?: readonly (string | AllowedOriginEntry)[]
  /** Strict allowlist of 32-char Chromium/Edge extension IDs for `mode: 'chrome-extension'`. */
  allowedExtensionIds?: readonly string[]
  /** Set true for HTTP Upgrade / WebSocket handshake validation. */
  isUpgrade?: boolean
  /** Hostname suffix for strict-worktree-label-proxy mode (defaults to '.orca.localhost'). */
  labelHostSuffix?: string
  /** Include PELAGO_ALLOWED_ORIGINS / ORCA_ALLOWED_ORIGINS env allowlist (default true in paired-browser). */
  includeEnvAllowedOrigins?: boolean
}

export type LocalHttpOriginGuardRejectionReason =
  | 'missing-host'
  | 'duplicate-host'
  | 'invalid-host'
  | 'disallowed-host'
  | 'port-mismatch'
  | 'invalid-origin'
  | 'disallowed-origin'
  | 'cross-site-fetch-metadata'
  | 'same-site-fetch-metadata'

export type LocalHttpOriginGuardResult =
  | { ok: true; host: string; port: string }
  | {
      ok: false
      statusCode: 403
      reason: LocalHttpOriginGuardRejectionReason
      message: string
    }

export type GuardableRequest = {
  method?: string
  headers: IncomingHttpHeaders
  rawHeaders?: readonly string[]
}

function reject(
  reason: LocalHttpOriginGuardRejectionReason,
  message: string
): LocalHttpOriginGuardResult {
  return { ok: false, statusCode: 403, reason, message }
}

function collectHeaderValues(req: GuardableRequest, headerName: string): string[] {
  const lowerName = headerName.toLowerCase()
  if (Array.isArray(req.rawHeaders) && req.rawHeaders.length > 0) {
    const values: string[] = []
    for (let index = 0; index + 1 < req.rawHeaders.length; index += 2) {
      if (req.rawHeaders[index]!.toLowerCase() === lowerName) {
        values.push(req.rawHeaders[index + 1]!)
      }
    }
    return values
  }
  const value = req.headers[lowerName]
  if (value === undefined) {
    return []
  }
  return Array.isArray(value) ? value : [value]
}

function firstLowerHeader(headers: IncomingHttpHeaders, name: string): string {
  const raw = headers[name]
  return (Array.isArray(raw) ? raw[0] : (raw ?? '')).trim().toLowerCase()
}

function isPassiveTopLevelDocumentNavigation(req: GuardableRequest): boolean {
  const method = (req.method ?? 'GET').toUpperCase()
  return (
    (method === 'GET' || method === 'HEAD') &&
    firstLowerHeader(req.headers, 'sec-fetch-mode') === 'navigate' &&
    firstLowerHeader(req.headers, 'sec-fetch-dest') === 'document'
  )
}

function validateHostForMode(
  parsedHost: { host: string; port: string },
  allowlist: readonly AllowedOriginEntry[],
  options: LocalHttpOriginGuardOptions
): LocalHttpOriginGuardResult | null {
  if (options.mode === 'strict-loopback' || options.mode === 'chrome-extension') {
    if (!isStrictLoopbackHost(parsedHost.host)) {
      return reject('disallowed-host', 'Host header must be a loopback address.')
    }
    if (options.expectedPort && options.expectedPort > 0 && !expectedPortMatches(parsedHost.port, options.expectedPort)) {
      return reject('port-mismatch', 'Host header port does not match listener port.')
    }
    return null
  }
  if (options.mode === 'strict-worktree-label-proxy') {
    const suffix = (options.labelHostSuffix ?? DEFAULT_WORKTREE_LABEL_SUFFIX).toLowerCase()
    if (!isValidWorktreeLabelHost(parsedHost.host, suffix)) {
      return reject('disallowed-host', 'Host header is not a valid worktree label host.')
    }
    if (options.expectedPort && options.expectedPort > 0 && !expectedPortMatches(parsedHost.port, options.expectedPort)) {
      return reject('port-mismatch', 'Host header port does not match proxy port.')
    }
    return null
  }
  const hostAuthority: ParsedAuthority = { scheme: '', host: parsedHost.host, port: parsedHost.port }
  if (!isLocalNonRebindableHost(parsedHost.host) && !matchesAllowlist(allowlist, hostAuthority)) {
    return reject('disallowed-host', 'Host header is not permitted for this local server.')
  }
  return null
}

function validateOriginsForMode(
  originValues: readonly string[],
  parsedHost: { host: string; port: string },
  allowlist: readonly AllowedOriginEntry[],
  options: LocalHttpOriginGuardOptions
): { error: LocalHttpOriginGuardResult } | { allExplicitlyAllowlisted: boolean } {
  const { mode } = options
  if (mode === 'chrome-extension') {
    const allowedIds = new Set(
      (options.allowedExtensionIds ?? [])
        .map((id) => id.trim().toLowerCase())
        .filter((id) => isValidChromeExtensionId(id))
    )
    if (originValues.length === 0) {
      if (options.isUpgrade) {
        return { error: reject('disallowed-origin', 'chrome-extension Origin header is required.') }
      }
      return { allExplicitlyAllowlisted: false }
    }
    for (const rawOrigin of originValues) {
      const extId = parseChromeExtensionOrigin(rawOrigin)
      if (!extId || !allowedIds.has(extId)) {
        return { error: reject('disallowed-origin', 'Extension Origin is not in the Pelago allowlist.') }
      }
    }
    return { allExplicitlyAllowlisted: true }
  }
  let allExplicitlyAllowlisted = originValues.length > 0
  for (const rawOrigin of originValues) {
    if (mode === 'strict-loopback') {
      return { error: reject('disallowed-origin', 'Browser Origin header is not permitted.') }
    }
    const parsedOrigin = parseOriginAuthority(rawOrigin)
    if (!parsedOrigin) {
      return { error: reject('invalid-origin', 'Malformed or unsupported Origin header.') }
    }
    if (mode === 'strict-worktree-label-proxy') {
      const sameOrigin =
        parsedOrigin.host === parsedHost.host &&
        portsEquivalent(parsedOrigin.port, parsedOrigin.scheme, parsedHost.port, '')
      if (!sameOrigin) {
        return { error: reject('disallowed-origin', 'Cross-origin request to worktree label proxy refused.') }
      }
      allExplicitlyAllowlisted = false
      continue
    }
    const sameHostOrLoopback =
      parsedOrigin.host === parsedHost.host ||
      (isStrictLoopbackHost(parsedOrigin.host) && isStrictLoopbackHost(parsedHost.host))
    const explicitlyAllowed = matchesAllowlist(allowlist, parsedOrigin)
    if (sameHostOrLoopback && portsEquivalent(parsedOrigin.port, parsedOrigin.scheme, parsedHost.port, '')) {
      if (!explicitlyAllowed) {
        allExplicitlyAllowlisted = false
      }
      continue
    }
    if (!explicitlyAllowed) {
      return { error: reject('disallowed-origin', 'Origin is not allowed to connect to this server.') }
    }
  }
  return { allExplicitlyAllowlisted }
}

/** Validates Host (anti-DNS-rebinding), Origin, and Sec-Fetch-Site headers for local HTTP/WS listeners. */
export function checkLocalHttpOriginAndHost(
  req: GuardableRequest,
  options: LocalHttpOriginGuardOptions
): LocalHttpOriginGuardResult {
  const hostValues = collectHeaderValues(req, 'host')
  if (hostValues.length === 0) {
    return reject('missing-host', 'Missing Host header.')
  }
  if (hostValues.length > 1) {
    return reject('duplicate-host', 'Duplicate Host header.')
  }
  const parsedHost = parseHostAuthority(hostValues[0]!)
  if (!parsedHost) {
    return reject('invalid-host', 'Invalid Host header.')
  }

  const allowlist = [
    ...parseAllowedOriginEntries(options.allowedOrigins),
    ...(options.mode === 'paired-browser' && options.includeEnvAllowedOrigins !== false
      ? readEnvAllowedOrigins()
      : [])
  ]
  const hostError = validateHostForMode(parsedHost, allowlist, options)
  if (hostError) {
    return hostError
  }

  const originCheck = validateOriginsForMode(
    collectHeaderValues(req, 'origin'),
    parsedHost,
    allowlist,
    options
  )
  if ('error' in originCheck) {
    return originCheck.error
  }

  if (!originCheck.allExplicitlyAllowlisted) {
    const fetchSites = collectHeaderValues(req, 'sec-fetch-site').map((v) => v.trim().toLowerCase())
    const allowPassive =
      (options.mode === 'paired-browser' || options.mode === 'strict-worktree-label-proxy') &&
      !options.isUpgrade &&
      isPassiveTopLevelDocumentNavigation(req)
    for (const site of fetchSites) {
      if (site === 'cross-site' && !allowPassive) {
        return reject('cross-site-fetch-metadata', 'Cross-site request refused.')
      }
      if (site === 'same-site' && !allowPassive) {
        return reject('same-site-fetch-metadata', 'Cross-port or cross-subdomain request refused.')
      }
    }
  }

  return { ok: true, host: parsedHost.host, port: parsedHost.port }
}

/** Rejects a raw HTTP Upgrade socket with a well-formed 403 response and destroys it cleanly. */
export function rejectLocalUpgradeWithHttpStatus(socket: Duplex, statusCode = 403): void {
  if (socket.destroyed) {
    return
  }
  const destroySafely = (): void => {
    if (!socket.destroyed) {
      socket.destroy()
    }
  }
  socket.on('error', destroySafely)
  const closeTimer = setTimeout(destroySafely, 1_000)
  closeTimer.unref?.()
  socket.once('close', () => clearTimeout(closeTimer))
  socket.once('end', () => {
    clearTimeout(closeTimer)
    destroySafely()
  })
  socket.end(
    `HTTP/1.1 ${statusCode} Forbidden\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: 9\r\nConnection: close\r\n\r\nForbidden`
  )
}

/** Wraps an HTTP RequestListener with Host + Origin + Sec-Fetch-Site validation. */
export function createLocalHttpOriginGuardListener(
  options: LocalHttpOriginGuardOptions | (() => LocalHttpOriginGuardOptions),
  next: RequestListener
): RequestListener {
  return (request: IncomingMessage, response: ServerResponse) => {
    const verdict = checkLocalHttpOriginAndHost(
      request,
      typeof options === 'function' ? options() : options
    )
    if (!verdict.ok) {
      if (!response.destroyed && !response.headersSent) {
        response.writeHead(verdict.statusCode, { 'content-type': 'text/plain; charset=utf-8' })
        response.end('Forbidden')
      }
      return
    }
    next(request, response)
  }
}

/** Builds a `ws` WebSocketServer `verifyClient` callback enforcing Host + Origin + Sec-Fetch-Site checks. */
export function createLocalWsVerifyClient(
  options: LocalHttpOriginGuardOptions | (() => LocalHttpOriginGuardOptions)
): (
  info: { origin?: string; req: IncomingMessage; secure: boolean },
  done: (res: boolean, code?: number, message?: string) => void
) => void {
  return ({ req }, done) => {
    const resolved = typeof options === 'function' ? options() : options
    const verdict = checkLocalHttpOriginAndHost(req, { ...resolved, isUpgrade: true })
    done(verdict.ok, verdict.ok ? undefined : verdict.statusCode, verdict.ok ? undefined : 'Forbidden')
  }
}

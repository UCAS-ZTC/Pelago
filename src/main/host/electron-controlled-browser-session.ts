// Centralized Electron session security guard, dial-time pinned proxy wiring, domain inspector & durable wipe (R2-2).
import { session, type Session } from 'electron'
import { PELAGO_BOT_BROWSER_PARTITION } from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import { assertControlledBrowserUrlSyntactic } from '../pelago-direct/pelago-direct-browser-guard'
import type { ControlledBrowserDomainPolicy } from '../pelago-direct/pelago-direct-browser-port'
import {
  closeControlledBrowserProxy,
  ensureControlledBrowserProxyPort
} from './electron-controlled-browser-proxy'

export type ControlledBrowserWebContentsGuard = {
  mode: 'bot' | 'owner-login'
  domainPolicy?: ControlledBrowserDomainPolicy
  vaultSecrets?: readonly string[]
  allowBlankWelcomeUrl?: string
  onMainFrameBlocked?: (reason: string) => void
  onDownloadBlocked?: (reason: string) => void
  onSubresourceBlocked?: (host: string, resourceType: string) => void
}

const MAX_REPORTED_DOMAINS = 50
const guardsByWebContentsId = new Map<number, ControlledBrowserWebContentsGuard>()
let installedSession: Session | null = null
let proxyAppliedPort: number | null = null
let proxyApplyPromise: Promise<void> | null = null

function normalizeUrlForGuard(rawUrl: string): string {
  // Validate ws:// and wss:// endpoints against the exact same http/https SSRF & domain policy guard.
  if (/^wss:\/\//i.test(rawUrl)) {
    return `https://${rawUrl.slice(6)}`
  }
  if (/^ws:\/\//i.test(rawUrl)) {
    return `http://${rawUrl.slice(5)}`
  }
  return rawUrl
}

function installPartitionGuards(ses: Session): void {
  if (installedSession === ses) {
    return
  }
  installedSession = ses

  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
  ses.setPermissionCheckHandler(() => false)
  ses.setDevicePermissionHandler(() => false)
  ses.setDisplayMediaRequestHandler((_req, cb) => cb({}))
  ses.setBluetoothPairingHandler?.((_details, cb) => cb({ confirmed: false }))
  ses.on('will-download', (_event, item, webContents) => {
    item.cancel()
    const wcId = webContents && !webContents.isDestroyed() ? webContents.id : null
    const guard = wcId !== null ? guardsByWebContentsId.get(wcId) : undefined
    if (guard?.mode === 'bot') {
      const reason = 'Blocked file download in controlled browser.'
      guard.onMainFrameBlocked?.(reason)
      guard.onDownloadBlocked?.(reason)
    }
  })

  ses.webRequest.onBeforeRequest((details, callback) => {
    const wcId = details.webContentsId
    const guard = typeof wcId === 'number' ? guardsByWebContentsId.get(wcId) : undefined
    if (!guard) {
      callback({ cancel: true })
      return
    }
    if (details.url === 'about:blank') {
      callback({ cancel: false })
      return
    }
    if (
      guard.mode === 'owner-login' &&
      guard.allowBlankWelcomeUrl &&
      details.resourceType === 'mainFrame' &&
      details.url === guard.allowBlankWelcomeUrl
    ) {
      callback({ cancel: false })
      return
    }
    if (guard.mode === 'bot' && (details.resourceType === 'ping' || details.resourceType === 'cspReport')) {
      callback({ cancel: true })
      return
    }

    const candidateUrl = normalizeUrlForGuard(details.url)
    try {
      // Syntactic + domain policy + exact vault/control secret check here; dial-time IP pinning happens in the local proxy.
      assertControlledBrowserUrlSyntactic(candidateUrl, {
        domainPolicy: guard.domainPolicy,
        enforceDomainPolicy: true,
        enforceAllowlist: guard.mode === 'bot',
        strictSecretPatterns: false,
        vaultSecrets: guard.vaultSecrets
      })
      callback({ cancel: false })
    } catch (err) {
      if (details.resourceType === 'mainFrame') {
        guard.onMainFrameBlocked?.(err instanceof Error ? err.message : 'Blocked browser request.')
      } else if (
        guard.mode === 'bot' &&
        (details.resourceType === 'script' ||
          details.resourceType === 'stylesheet' ||
          details.resourceType === 'xhr' ||
          details.resourceType === 'subFrame')
      ) {
        try {
          const h = new URL(candidateUrl).hostname.toLowerCase()
          if (h) {
            guard.onSubresourceBlocked?.(h, details.resourceType)
          }
        } catch {
          // Ignore malformed subresource URLs.
        }
      }
      callback({ cancel: true })
    }
  })
}

/** Returns the dedicated `persist:pelago-bot-browser` session with centralized security guards installed. */
export function getControlledBrowserSession(): Session {
  const ses = session.fromPartition(PELAGO_BOT_BROWSER_PARTITION)
  installPartitionGuards(ses)
  return ses
}

/** Ensures the session's dial-time IP-pinning local validating proxy is active before any navigation. */
export async function ensureControlledBrowserSessionReady(): Promise<Session> {
  const ses = getControlledBrowserSession()
  if (proxyAppliedPort !== null) {
    return ses
  }
  if (!proxyApplyPromise) {
    proxyApplyPromise = (async () => {
      const port = await ensureControlledBrowserProxyPort()
      // Route all HTTP/HTTPS/WS/WSS including loopback (`<-loopback>`) through the dial-time IP-pinning proxy.
      await ses.setProxy({
        proxyRules: `http=127.0.0.1:${port};https=127.0.0.1:${port}`,
        proxyBypassRules: '<-loopback>'
      })
      await ses.clearHostResolverCache().catch(() => undefined)
      proxyAppliedPort = port
    })().catch((err) => {
      proxyApplyPromise = null
      throw err
    })
  }
  await proxyApplyPromise
  return ses
}

export function registerControlledBrowserWebContentsGuard(
  webContentsId: number,
  guard: ControlledBrowserWebContentsGuard
): void {
  getControlledBrowserSession()
  guardsByWebContentsId.set(webContentsId, guard)
}

export function unregisterControlledBrowserWebContentsGuard(webContentsId: number): void {
  guardsByWebContentsId.delete(webContentsId)
}

/** Lists deduplicated hostnames holding cookies in the isolated bot partition (NEVER returns cookie names/values). */
export async function listControlledBrowserSignedInDomains(): Promise<string[]> {
  const ses = getControlledBrowserSession()
  const cookies = await ses.cookies.get({}).catch(() => [])
  const domains = new Set<string>()
  for (const cookie of cookies) {
    const raw = (cookie.domain ?? '').trim().replace(/^\.+/, '').toLowerCase()
    if (!raw || raw.includes(' ')) {
      continue
    }
    domains.add(raw)
  }
  return Array.from(domains).sort().slice(0, MAX_REPORTED_DOMAINS)
}

/** Flushes buffered SQLite cookies to disk without discarding session data. */
export async function flushControlledBrowserCookies(): Promise<void> {
  if (!installedSession) {
    return
  }
  await installedSession.cookies.flushStore().catch(() => undefined)
}

/** Durably clears ALL cookies, storage, cache, auth cache & connections in `persist:pelago-bot-browser` ONLY. */
export async function wipeControlledBrowserPartition(): Promise<void> {
  const ses = getControlledBrowserSession()
  await Promise.allSettled([
    ses.clearStorageData(),
    ses.clearCache(),
    ses.clearAuthCache(),
    ses.clearHostResolverCache(),
    ses.closeAllConnections()
  ])
  await ses.cookies.flushStore().catch(() => undefined)
}

/** Shuts down the dial-time validating forward proxy on app quit. */
export async function shutdownControlledBrowserSessionProxy(): Promise<void> {
  proxyAppliedPort = null
  proxyApplyPromise = null
  await closeControlledBrowserProxy()
}

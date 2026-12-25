// Centralized Electron per-profile session isolation, authenticated pinned proxy wiring & durable wipe (R2-2 / R1-10 / R1-11 / R2-05).
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { app, session, type Session, type WebContents } from 'electron'
import {
  normalizeControlledBrowserProfileId,
  PELAGO_BOT_BROWSER_PARTITION,
  resolveControlledBrowserPartition
} from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import { assertControlledBrowserUrlSyntactic } from '../pelago-direct/pelago-direct-browser-guard'
import type { ControlledBrowserDomainPolicy } from '../pelago-direct/pelago-direct-browser-port'
import {
  closeControlledBrowserProxy,
  ensureControlledBrowserProxyPort,
  getControlledBrowserProxyAuth
} from './electron-controlled-browser-proxy'

export type ControlledBrowserWebContentsGuard = {
  mode: 'bot' | 'owner-login'
  profileId?: string
  domainPolicy?: ControlledBrowserDomainPolicy
  vaultSecrets?: readonly string[]
  allowBlankWelcomeUrl?: string
  onMainFrameBlocked?: (reason: string) => void
  onDownloadBlocked?: (reason: string) => void
  onSubresourceBlocked?: (host: string, resourceType: string) => void
}

const MAX_REPORTED_DOMAINS = 50
const guardsByWebContentsId = new Map<number, ControlledBrowserWebContentsGuard>()
const installedPartitions = new WeakSet<Session>()
const sessionsByPartition = new Map<string, Session>()
const proxyAppliedPartitions = new Set<string>()
const proxyApplyPromises = new Map<string, Promise<void>>()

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
  if (installedPartitions.has(ses)) {
    return
  }
  installedPartitions.add(ses)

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

/** Supplies the per-process random proxy token ONLY to our own local validating proxy on `127.0.0.1`. */
export function installControlledBrowserProxyLoginHandler(wc: WebContents): void {
  wc.on('login', (event, _request, authInfo, callback) => {
    event.preventDefault()
    const proxyAuth = getControlledBrowserProxyAuth()
    if (
      proxyAuth &&
      authInfo.isProxy &&
      authInfo.host === '127.0.0.1' &&
      authInfo.port === proxyAuth.port
    ) {
      callback(proxyAuth.username, proxyAuth.token)
      return
    }
    callback()
  })
}

/** Returns the profile-isolated Electron session (`persist:pelago-bot-browser[:<profileId>]`) with centralized guards. */
export function getControlledBrowserSession(profileId?: string | null): Session {
  const partition = resolveControlledBrowserPartition(profileId)
  const ses = session.fromPartition(partition)
  sessionsByPartition.set(partition, ses)
  installPartitionGuards(ses)
  return ses
}

/** Ensures the profile partition's authenticated dial-time IP-pinning proxy is active before any navigation. */
export async function ensureControlledBrowserSessionReady(profileId?: string | null): Promise<Session> {
  const partition = resolveControlledBrowserPartition(profileId)
  const ses = getControlledBrowserSession(profileId)
  if (proxyAppliedPartitions.has(partition)) {
    return ses
  }
  let pending = proxyApplyPromises.get(partition)
  if (!pending) {
    pending = (async () => {
      const port = await ensureControlledBrowserProxyPort()
      // Route all HTTP/HTTPS/WS/WSS including loopback (`<-loopback>`) through the authenticated IP-pinning proxy.
      await ses.setProxy({
        proxyRules: `http=127.0.0.1:${port};https=127.0.0.1:${port}`,
        proxyBypassRules: '<-loopback>'
      })
      await ses.clearHostResolverCache().catch(() => undefined)
      proxyAppliedPartitions.add(partition)
    })().catch((err) => {
      proxyApplyPromises.delete(partition)
      throw err
    })
    proxyApplyPromises.set(partition, pending)
  }
  await pending
  return ses
}

export function registerControlledBrowserWebContentsGuard(
  webContentsId: number,
  guard: ControlledBrowserWebContentsGuard
): void {
  getControlledBrowserSession(guard.profileId)
  guardsByWebContentsId.set(webContentsId, guard)
}

export function unregisterControlledBrowserWebContentsGuard(webContentsId: number): void {
  guardsByWebContentsId.delete(webContentsId)
}

const BASE_PARTITION_DIR_NAME = PELAGO_BOT_BROWSER_PARTITION.replace(/^persist:/, '')
const BASE_PARTITION_PREFIX = `${BASE_PARTITION_DIR_NAME}:`

function safeDecodePartitionDirName(name: string): string {
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

function resolvePartitionsRootDir(overrideUserDataPath?: string): string | null {
  if (overrideUserDataPath && overrideUserDataPath.trim().length > 0) {
    return join(overrideUserDataPath, 'Partitions')
  }
  try {
    const userData = typeof app?.getPath === 'function' ? app.getPath('userData') : ''
    return userData ? join(userData, 'Partitions') : null
  } catch {
    return null
  }
}

/** Discovers non-default `pelago-bot-browser:*` profile IDs persisted on disk under `<userData>/Partitions` or active in memory. */
export async function discoverPersistedControlledBrowserProfileIds(options?: {
  userDataPath?: string
}): Promise<string[]> {
  const discovered = new Set<string>()
  for (const partition of sessionsByPartition.keys()) {
    if (partition.startsWith(`${PELAGO_BOT_BROWSER_PARTITION}:`)) {
      const id = normalizeControlledBrowserProfileId(
        partition.slice(`${PELAGO_BOT_BROWSER_PARTITION}:`.length)
      )
      if (id) {
        discovered.add(id)
      }
    }
  }
  const partitionsDir = resolvePartitionsRootDir(options?.userDataPath)
  if (partitionsDir) {
    const entries = await readdir(partitionsDir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue
      }
      const decoded = safeDecodePartitionDirName(entry.name)
      if (decoded.startsWith(BASE_PARTITION_PREFIX)) {
        const id = normalizeControlledBrowserProfileId(decoded.slice(BASE_PARTITION_PREFIX.length))
        if (id) {
          discovered.add(id)
        }
      }
    }
  }
  return Array.from(discovered).sort()
}

/** Resolves all known controlled browser partitions (default + active in-memory + disk-persisted + known org/bot profiles). */
export async function listAllControlledBrowserPartitions(options?: {
  extraProfileIds?: readonly string[]
  userDataPath?: string
}): Promise<string[]> {
  const partitions = new Set<string>([PELAGO_BOT_BROWSER_PARTITION])
  for (const partition of sessionsByPartition.keys()) {
    partitions.add(partition)
  }
  const diskProfiles = await discoverPersistedControlledBrowserProfileIds({
    userDataPath: options?.userDataPath
  })
  for (const profileId of diskProfiles) {
    partitions.add(resolveControlledBrowserPartition(profileId))
  }
  for (const rawProfileId of options?.extraProfileIds ?? []) {
    const normalized = normalizeControlledBrowserProfileId(rawProfileId)
    if (normalized) {
      partitions.add(resolveControlledBrowserPartition(normalized))
    }
  }
  const rest = Array.from(partitions)
    .filter((p) => p !== PELAGO_BOT_BROWSER_PARTITION)
    .sort()
  return [PELAGO_BOT_BROWSER_PARTITION, ...rest]
}

async function readDomainsForSession(ses: Session): Promise<string[]> {
  const domains = new Set<string>()
  const cookies = await ses.cookies.get({}).catch(() => [])
  for (const cookie of cookies) {
    const raw = (cookie.domain ?? '').trim().replace(/^\.+/, '').toLowerCase()
    if (!raw || raw.includes(' ')) {
      continue
    }
    domains.add(raw)
  }
  return Array.from(domains).sort()
}

/** Lists deduplicated hostnames holding cookies in the exact target profile partition (default when omitted). */
export async function listControlledBrowserSignedInDomains(
  profileId?: string | null,
  options?: { scope?: 'single' | 'all'; extraProfileIds?: readonly string[]; userDataPath?: string }
): Promise<string[]> {
  const domains = new Set<string>()
  if (options?.scope === 'all' && !profileId) {
    const partitions = await listAllControlledBrowserPartitions({
      extraProfileIds: options.extraProfileIds,
      userDataPath: options.userDataPath
    })
    for (const partition of partitions) {
      const ses = session.fromPartition(partition)
      for (const d of await readDomainsForSession(ses)) {
        domains.add(d)
      }
    }
  } else {
    const ses = getControlledBrowserSession(profileId)
    for (const d of await readDomainsForSession(ses)) {
      domains.add(d)
    }
  }
  return Array.from(domains).sort().slice(0, MAX_REPORTED_DOMAINS)
}

/** Flushes buffered SQLite cookies to disk for all active controlled browser profile partitions. */
export async function flushControlledBrowserCookies(profileId?: string | null): Promise<void> {
  const targets = profileId
    ? [getControlledBrowserSession(profileId)]
    : Array.from(sessionsByPartition.values())
  await Promise.allSettled(targets.map((ses) => ses.cookies.flushStore()))
}

/** Durably clears cookies, storage, cache, auth cache & connections for a target profile OR all persisted partitions on disk. */
export async function wipeControlledBrowserPartition(
  profileId?: string | null,
  options?: { extraProfileIds?: readonly string[]; userDataPath?: string }
): Promise<{ clearedPartitions: number; clearedDomains: number }> {
  const normalized = normalizeControlledBrowserProfileId(profileId)
  const partitions = normalized
    ? [resolveControlledBrowserPartition(normalized)]
    : await listAllControlledBrowserPartitions({
        extraProfileIds: options?.extraProfileIds,
        userDataPath: options?.userDataPath
      })

  const clearedDomains = new Set<string>()
  for (const partition of partitions) {
    const ses = session.fromPartition(partition)
    installPartitionGuards(ses)
    for (const d of await readDomainsForSession(ses)) {
      clearedDomains.add(d)
    }
    await Promise.allSettled([
      ses.clearStorageData(),
      ses.clearCache(),
      ses.clearAuthCache(),
      ses.clearHostResolverCache(),
      ses.closeAllConnections()
    ])
    await ses.cookies.flushStore().catch(() => undefined)
  }

  // Best-effort cleanup of empty stale partition dirs on full wipe (ignore active file locks on Windows).
  if (!normalized) {
    const partitionsDir = resolvePartitionsRootDir(options?.userDataPath)
    if (partitionsDir) {
      const entries = await readdir(partitionsDir, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (!entry.isDirectory()) {
          continue
        }
        const decoded = safeDecodePartitionDirName(entry.name)
        if (!decoded.startsWith(BASE_PARTITION_PREFIX)) {
          continue
        }
        const partitionKey = `persist:${decoded}`
        if (!sessionsByPartition.has(partitionKey)) {
          await rm(join(partitionsDir, entry.name), { recursive: true, force: true }).catch(
            () => undefined
          )
        }
      }
    }
  }

  return {
    clearedPartitions: partitions.length,
    clearedDomains: clearedDomains.size
  }
}

/** Test-only helper to simulate an app restart by clearing in-memory partition caches. */
export function resetControlledBrowserSessionCachesForTest(): void {
  sessionsByPartition.clear()
  proxyAppliedPartitions.clear()
  proxyApplyPromises.clear()
  guardsByWebContentsId.clear()
}

/** Shuts down the dial-time validating forward proxy on app quit. */
export async function shutdownControlledBrowserSessionProxy(): Promise<void> {
  proxyAppliedPartitions.clear()
  proxyApplyPromises.clear()
  await closeControlledBrowserProxy()
}

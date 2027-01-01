// Per-session offscreen Controlled Built-in Browser manager & Electron host bridge (R2-2).
import { app } from 'electron'
import { resolveControlledBrowserPartition } from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import { normalizeBrowserElementRef } from '../pelago-direct/pelago-direct-browser-guard'
import type {
  ControlledBrowserActionRequest,
  ControlledBrowserActionResponse,
  ControlledBrowserHostBridge,
  ControlledBrowserTargetPeek
} from '../pelago-direct/pelago-direct-browser-port'
import { executeControlledBrowserActionOnPage } from './electron-controlled-browser-actions'
import {
  clearAllControlledBrowserPipMonitors,
  clearControlledBrowserPipMonitor,
  publishControlledBrowserPipUpdate
} from './electron-controlled-browser-pip'
import {
  closeOwnerControlledBrowserWindow,
  isOwnerControlledBrowserLoginWindowOpen,
  openOwnerControlledBrowserWindow
} from './electron-controlled-browser-login'
import {
  createOffscreenBotBrowserPage,
  destroyBotBrowserWindow,
  type BotBrowserPageState
} from './electron-controlled-browser-page'
import {
  discoverPersistedControlledBrowserProfileIds,
  ensureControlledBrowserSessionReady,
  flushControlledBrowserCookies,
  listControlledBrowserSignedInDomains,
  shutdownControlledBrowserSessionProxy,
  wipeControlledBrowserPartition
} from './electron-controlled-browser-session'

const MAX_CONCURRENT_BOT_PAGES = 6
const IDLE_PAGE_TTL_MS = 15 * 60_000
const IDLE_REAP_INTERVAL_MS = 60_000

const pagesBySession = new Map<string, BotBrowserPageState>()
let idleReapTimer: ReturnType<typeof setInterval> | null = null
let sessionBarrier: Promise<void> = Promise.resolve()
let shuttingDown = false

function ensureIdleReaper(): void {
  if (idleReapTimer) {
    return
  }
  idleReapTimer = setInterval(() => {
    const cutoff = Date.now() - IDLE_PAGE_TTL_MS
    for (const [sessionId, page] of pagesBySession) {
      if (page.inFlight === 0 && page.lastUsedAt < cutoff) {
        disposePageState(sessionId)
      }
    }
    if (pagesBySession.size === 0 && idleReapTimer) {
      clearInterval(idleReapTimer)
      idleReapTimer = null
    }
  }, IDLE_REAP_INTERVAL_MS)
  idleReapTimer.unref?.()
}

function disposePageState(sessionId: string): boolean {
  clearControlledBrowserPipMonitor(sessionId)
  const page = pagesBySession.get(sessionId)
  if (!page) {
    return false
  }
  pagesBySession.delete(sessionId)
  destroyBotBrowserWindow(page)
  return true
}

function evictOldestIdlePageIfFull(): boolean {
  if (pagesBySession.size < MAX_CONCURRENT_BOT_PAGES) {
    return true
  }
  let oldestId: string | null = null
  let oldestAt = Number.POSITIVE_INFINITY
  for (const [sessionId, page] of pagesBySession) {
    if (page.inFlight === 0 && page.lastUsedAt < oldestAt) {
      oldestAt = page.lastUsedAt
      oldestId = sessionId
    }
  }
  if (!oldestId) {
    return false
  }
  disposePageState(oldestId)
  return true
}

function getOrCreatePageState(request: ControlledBrowserActionRequest): BotBrowserPageState {
  const targetPartition = resolveControlledBrowserPartition(request.profileId)
  const existing = pagesBySession.get(request.sessionId)
  if (
    existing &&
    existing.partition === targetPartition &&
    !existing.disposed &&
    !existing.win.isDestroyed() &&
    !existing.win.webContents.isDestroyed()
  ) {
    return existing
  }
  if (existing) {
    disposePageState(request.sessionId)
  }
  if (!evictOldestIdlePageIfFull()) {
    throw new Error('All controlled browser slots are currently busy; please retry in a moment.')
  }
  const state = createOffscreenBotBrowserPage(request, (sid, disposed) => {
    if (pagesBySession.get(sid) === disposed) {
      pagesBySession.delete(sid)
    }
  })
  pagesBySession.set(request.sessionId, state)
  ensureIdleReaper()
  return state
}

export const electronControlledBrowserBridge: ControlledBrowserHostBridge = {
  executeAction: async (request): Promise<ControlledBrowserActionResponse> => {
    if (!app.isReady() || shuttingDown) {
      return { ok: false, unavailable: true, error: 'Controlled built-in browser is not ready or shutting down.' }
    }
    await sessionBarrier
    if (shuttingDown || request.signal?.aborted) {
      return { ok: false, error: 'Controlled browser action aborted.' }
    }
    try {
      await ensureControlledBrowserSessionReady(request.profileId)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to initialize controlled browser proxy.' }
    }
    let page: BotBrowserPageState
    try {
      page = getOrCreatePageState(request)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
    page.inFlight += 1
    let result!: ControlledBrowserActionResponse
    const run = page.opChain.then(async () => {
      try {
        result = await executeControlledBrowserActionOnPage(page, request)
        void publishControlledBrowserPipUpdate(page, request, result, () => {
          disposePageState(request.sessionId)
        }).catch(() => undefined)
      } catch (err) {
        result = {
          ok: false,
          error: page.blockedMainError ?? (err instanceof Error ? err.message : String(err)),
          currentUrl: page.currentUrl || undefined
        }
      } finally {
        page.inFlight = Math.max(0, page.inFlight - 1)
      }
    })
    page.opChain = run.catch(() => undefined)
    await run
    return result
  },

  peekTarget: (sessionId: string, rawRef?: string): ControlledBrowserTargetPeek => {
    const page = pagesBySession.get(sessionId)
    if (!page || page.disposed || page.win.isDestroyed()) {
      return { hasOpenPage: false, currentUrl: '', pageTitle: '', challengeDetected: false, element: null }
    }
    const ref = rawRef ? normalizeBrowserElementRef(rawRef) : null
    return {
      hasOpenPage: Boolean(page.currentUrl),
      currentUrl: page.win.webContents.getURL() || page.currentUrl,
      pageTitle: page.pageTitle,
      challengeDetected: page.challengeDetected,
      element: ref ? (page.elementsByRef.get(ref) ?? null) : null,
      filledIn: page.filledIn,
      hasMoneyWords: page.hasMoneyWords
    }
  },

  closeSession: async (sessionId: string): Promise<void> => {
    disposePageState(sessionId)
    await flushControlledBrowserCookies()
  },

  destroyAll: async (): Promise<void> => {
    shuttingDown = true
    if (idleReapTimer) {
      clearInterval(idleReapTimer)
      idleReapTimer = null
    }
    for (const sessionId of Array.from(pagesBySession.keys())) {
      disposePageState(sessionId)
    }
    clearAllControlledBrowserPipMonitors()
    await closeOwnerControlledBrowserWindow()
    await flushControlledBrowserCookies()
    await shutdownControlledBrowserSessionProxy()
  },

  getStatus: async (profileId?: string) => {
    const targetPartition = resolveControlledBrowserPartition(profileId)
    const partitionName = targetPartition.replace(/^persist:/, '')
    if (!app.isReady() || shuttingDown) {
      return {
        available: false,
        partitionName,
        ...(profileId ? { profileId } : {}),
        signedInDomainCount: 0,
        signedInDomains: [],
        activeBotPages: 0,
        loginWindowOpen: false
      }
    }
    await sessionBarrier
    const domains = await listControlledBrowserSignedInDomains(profileId, { scope: 'single' })
    const activeCount = Array.from(pagesBySession.values()).filter(
      (p) => p.partition === targetPartition
    ).length
    return {
      available: true,
      partitionName,
      ...(profileId ? { profileId } : {}),
      signedInDomainCount: domains.length,
      signedInDomains: domains,
      activeBotPages: activeCount,
      loginWindowOpen: isOwnerControlledBrowserLoginWindowOpen()
    }
  },

  listDiscoveredProfileIds: async () => {
    if (!app.isReady() || shuttingDown) {
      return []
    }
    await sessionBarrier
    return discoverPersistedControlledBrowserProfileIds()
  },

  openOwnerLoginWindow: async (options) => {
    await sessionBarrier
    if (shuttingDown) {
      return { ok: false, openedUrl: '', alreadyOpen: false, error: 'Pelago is shutting down.' }
    }
    return openOwnerControlledBrowserWindow(options)
  },

  clearSession: async (profileId?: string, knownProfileIds?: readonly string[]) => {
    let result = { ok: true, clearedDomains: 0, closedBotPages: 0, clearedPartitions: 0 }
    const task = sessionBarrier.then(async () => {
      const targetPartition = profileId ? resolveControlledBrowserPartition(profileId) : null
      let closedBotPages = 0
      for (const [sessionId, page] of Array.from(pagesBySession.entries())) {
        if (!targetPartition || page.partition === targetPartition) {
          disposePageState(sessionId)
          closedBotPages += 1
        }
      }
      await closeOwnerControlledBrowserWindow(profileId)
      if (app.isReady()) {
        const wiped = await wipeControlledBrowserPartition(profileId, {
          extraProfileIds: knownProfileIds
        })
        result = {
          ok: true,
          clearedDomains: wiped.clearedDomains,
          closedBotPages,
          clearedPartitions: wiped.clearedPartitions
        }
      } else {
        result = { ok: true, clearedDomains: 0, closedBotPages, clearedPartitions: 0 }
      }
    })
    sessionBarrier = task.catch(() => undefined)
    await task
    return result
  }
}

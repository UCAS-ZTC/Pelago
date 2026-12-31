// Offscreen BrowserWindow lifecycle, isolated-script runner & page-load waiter for Controlled Browser (R2-2).
import { BrowserWindow } from 'electron'
import { resolveControlledBrowserPartition } from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import { assertControlledBrowserUrlSyntactic } from '../pelago-direct/pelago-direct-browser-guard'
import type {
  ControlledBrowserActionRequest,
  ControlledBrowserDomainPolicy,
  ControlledBrowserElementPreview,
  ControlledBrowserFilledField
} from '../pelago-direct/pelago-direct-browser-port'
import { CONTROLLED_BROWSER_ISOLATED_WORLD_ID } from './electron-controlled-browser-scripts'
import {
  getControlledBrowserSession,
  installControlledBrowserProxyLoginHandler,
  registerControlledBrowserWebContentsGuard,
  unregisterControlledBrowserWebContentsGuard
} from './electron-controlled-browser-session'

export type BotBrowserPageState = {
  sessionId: string
  profileId?: string
  partition: string
  win: BrowserWindow
  wcId: number
  lastUsedAt: number
  inFlight: number
  disposed: boolean
  currentUrl: string
  pageTitle: string
  challengeDetected: boolean
  elementsByRef: Map<string, ControlledBrowserElementPreview>
  filledIn: readonly ControlledBrowserFilledField[]
  hasMoneyWords: boolean
  blockedMainError: string | null
  acceptingPopup: boolean
  pendingPopupUrl: string | null
  blockedPopupNotice: string | null
  blockedAssetHosts: Set<string>
  abortActiveLoad: ((reason: string) => void) | null
  opChain: Promise<void>
  disposeController: AbortController
  updateNavPolicy: (domainPolicy?: ControlledBrowserDomainPolicy, vaultSecrets?: readonly string[]) => void
}

export function racePageOperationWithSignals<T>(
  factory: () => Promise<T>,
  deadline: number,
  page: BotBrowserPageState,
  signal: AbortSignal | undefined,
  timeoutMsg: string
): Promise<T> {
  if (signal?.aborted) { return Promise.reject(new Error('Controlled browser action aborted.')) }
  if (page.disposed || page.disposeController.signal.aborted || page.win.isDestroyed()) {
    return Promise.reject(new Error('Controlled browser page was closed or crashed.'))
  }
  const remaining = deadline - Date.now()
  if (remaining <= 0) { return Promise.reject(new Error(timeoutMsg)) }
  const opPromise = factory()
  opPromise.catch(() => undefined)
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const done = (fn: () => void) => {
      if (settled) { return }
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      page.disposeController.signal.removeEventListener('abort', onDispose)
      fn()
    }
    const timer = setTimeout(() => done(() => reject(new Error(timeoutMsg))), remaining)
    timer.unref?.()
    const onAbort = () => done(() => reject(new Error('Controlled browser action aborted.')))
    const onDispose = () =>
      done(() => reject(new Error(typeof page.disposeController.signal.reason === 'string' ? page.disposeController.signal.reason : 'Controlled browser page was closed or crashed.')))
    signal?.addEventListener('abort', onAbort, { once: true })
    page.disposeController.signal.addEventListener('abort', onDispose, { once: true })
    opPromise.then(
      (v) => done(() => resolve(v)),
      (err: unknown) => done(() => reject(err instanceof Error ? err : new Error(String(err))))
    )
  })
}

export function createOffscreenBotBrowserPage(
  request: ControlledBrowserActionRequest,
  onDisposed: (sessionId: string, state: BotBrowserPageState) => void
): BotBrowserPageState {
  const partition = resolveControlledBrowserPartition(request.profileId)
  getControlledBrowserSession(request.profileId)
  const win = new BrowserWindow({
    show: false, width: 1280, height: 800, paintWhenInitiallyHidden: false,
    webPreferences: {
      offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false,
      nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, webviewTag: false,
      navigateOnDragDrop: false, disableDialogs: true, enableBlinkFeatures: '',
      webSecurity: true, allowRunningInsecureContent: false, plugins: false, webgl: false,
      partition
    }
  })
  const wc = win.webContents
  const wcId = wc.id
  wc.stopPainting()
  wc.setAudioMuted(true)
  wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  wc.on('will-prevent-unload', (e) => e.preventDefault())
  installControlledBrowserProxyLoginHandler(wc)
  wc.on('select-client-certificate', (e, _url, _list, cb) => { e.preventDefault(); (cb as () => void)() })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Electron WebContents internal dialog event matches browser-javascript-dialogs.ts.
  const wcEvents = wc as unknown as NodeJS.EventEmitter
  wcEvents.removeAllListeners('-run-dialog')
  wcEvents.on('-run-dialog', (_info: unknown, cb: (ok: boolean, text: string) => void) => cb(false, ''))

  let activePolicy = request.domainPolicy
  let activeSecrets = request.vaultSecrets
  const state: BotBrowserPageState = {
    sessionId: request.sessionId, ...(request.profileId ? { profileId: request.profileId } : {}), partition,
    win, wcId, lastUsedAt: Date.now(), inFlight: 0, disposed: false,
    currentUrl: '', pageTitle: '', challengeDetected: false, elementsByRef: new Map(), filledIn: [], hasMoneyWords: false,
    blockedMainError: null, acceptingPopup: false, pendingPopupUrl: null, blockedPopupNotice: null, blockedAssetHosts: new Set(),
    abortActiveLoad: null, opChain: Promise.resolve(),
    disposeController: new AbortController(),
    updateNavPolicy: (domainPolicy, vaultSecrets) => { activePolicy = domainPolicy; activeSecrets = vaultSecrets }
  }

  const checkNavUrl = (url: string): string | null => {
    if (url === 'about:blank') { return null }
    try {
      assertControlledBrowserUrlSyntactic(url, { domainPolicy: activePolicy, enforceDomainPolicy: true, strictSecretPatterns: false, vaultSecrets: activeSecrets })
      return null
    } catch (err) {
      return err instanceof Error ? err.message : 'Blocked navigation.'
    }
  }
  wc.setWindowOpenHandler(({ url, disposition }) => {
    const trimmed = typeof url === 'string' ? url.trim() : ''
    const followable = disposition === 'foreground-tab' || disposition === 'new-window' || disposition === 'default'
    if (state.acceptingPopup && followable && trimmed && trimmed !== 'about:blank') {
      const err = checkNavUrl(trimmed)
      if (!err) { state.pendingPopupUrl = trimmed } else {
        let safeTarget = trimmed.split(/[?#]/, 1)[0]!.slice(0, 80)
        try { const p = new URL(trimmed); safeTarget = `${p.origin}${p.pathname}`.slice(0, 120) } catch { /* fallback */ }
        state.blockedPopupNotice = `Blocked target=_blank / popup URL (${safeTarget}): ${err}`
      }
    }
    return { action: 'deny' }
  })
  wc.on('will-navigate', (e, url) => {
    const err = checkNavUrl(url)
    if (err) { e.preventDefault(); state.blockedMainError ??= err }
  })
  wc.on('will-redirect', (details) => {
    const err = checkNavUrl(details.url)
    if (err) { details.preventDefault(); if (details.isMainFrame) { state.blockedMainError ??= err } }
  })
  wc.on('will-frame-navigate', (details) => {
    const err = checkNavUrl(details.url)
    if (err) { details.preventDefault(); if (details.isMainFrame) { state.blockedMainError ??= err } }
  })
  wc.once('render-process-gone', (_e, details) => {
    destroyBotBrowserWindow(state, `Controlled browser renderer crashed (${details.reason}).`)
    onDisposed(request.sessionId, state)
  })
  win.once('closed', () => {
    state.disposed = true
    unregisterControlledBrowserWebContentsGuard(state.wcId)
    if (!state.disposeController.signal.aborted) {
      state.disposeController.abort('Controlled browser page was closed.')
    }
    onDisposed(request.sessionId, state)
  })
  return state
}

export function applyPageRequestGuard(
  page: BotBrowserPageState,
  request: ControlledBrowserActionRequest
): void {
  page.updateNavPolicy(request.domainPolicy, request.vaultSecrets)
  registerControlledBrowserWebContentsGuard(page.wcId, {
    mode: 'bot',
    profileId: page.profileId,
    domainPolicy: request.domainPolicy,
    vaultSecrets: request.vaultSecrets,
    onMainFrameBlocked: (reason) => { page.blockedMainError ??= reason },
    onDownloadBlocked: (reason) => {
      page.blockedMainError ??= reason
      page.abortActiveLoad?.(reason)
    },
    onSubresourceBlocked: (host) => {
      if (page.blockedAssetHosts.size < 16) {
        page.blockedAssetHosts.add(host)
      }
    }
  })
}

export function destroyBotBrowserWindow(
  page: BotBrowserPageState,
  reason = 'Controlled browser page disposed.'
): void {
  page.disposed = true
  unregisterControlledBrowserWebContentsGuard(page.wcId)
  if (!page.disposeController.signal.aborted) {
    page.disposeController.abort(reason)
  }
  if (!page.win.isDestroyed()) {
    try {
      if (page.win.webContents.debugger.isAttached()) {
        page.win.webContents.debugger.detach()
      }
    } catch {
      // Ignore debugger detach errors during teardown.
    }
    page.win.destroy()
  }
}

export async function runControlledBrowserIsolatedScript<T>(
  page: BotBrowserPageState,
  code: string,
  deadline: number,
  signal?: AbortSignal
): Promise<T> {
  return racePageOperationWithSignals(
    () =>
      page.win.webContents.executeJavaScriptInIsolatedWorld(
        CONTROLLED_BROWSER_ISOLATED_WORLD_ID,
        [{ code }],
        false
      ) as Promise<T>,
    deadline,
    page,
    signal,
    'Controlled browser operation timed out.'
  )
}

export async function waitForControlledBrowserLoad(
  page: BotBrowserPageState,
  targetUrl: string | null,
  deadline: number,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) { throw new Error('Controlled browser navigation aborted.') }
  if (page.disposed || page.win.isDestroyed()) { throw new Error('Controlled browser page was closed.') }
  const wc = page.win.webContents
  await new Promise<void>((resolve, reject) => {
    let settled = false
    let domReadyTimer: ReturnType<typeof setTimeout> | null = null
    const finish = (err?: Error) => {
      if (settled) { return }
      settled = true
      clearTimeout(timer)
      if (domReadyTimer) { clearTimeout(domReadyTimer) }
      page.abortActiveLoad = null
      signal?.removeEventListener('abort', onAbort)
      page.disposeController.signal.removeEventListener('abort', onDispose)
      if (!wc.isDestroyed()) {
        wc.removeListener('did-finish-load', onFinish)
        wc.removeListener('dom-ready', onDomReady)
        wc.removeListener('did-fail-load', onFail)
        if (err) {
          try { wc.stop() } catch { /* ignore closing race */ }
        }
      }
      if (err) { reject(err) } else { resolve() }
    }
    page.abortActiveLoad = (reason) => finish(new Error(reason))
    const timer = setTimeout(
      () => finish(new Error('Controlled browser navigation timed out.')),
      Math.max(500, deadline - Date.now())
    )
    timer.unref?.()
    const onAbort = () => finish(new Error('Controlled browser navigation aborted.'))
    const onDispose = () => finish(new Error('Controlled browser page was closed or crashed.'))
    const onFinish = () => finish()
    const onDomReady = () => {
      if (!domReadyTimer) {
        domReadyTimer = setTimeout(() => finish(), 2_500)
        domReadyTimer.unref?.()
      }
    }
    const onFail = (_e: Electron.Event, code: number, desc: string, _u: string, isMainFrame: boolean) => {
      if (isMainFrame && (page.blockedMainError || code !== -3)) {
        finish(new Error(page.blockedMainError ?? `Failed to load page (${desc || code}).`))
      }
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    page.disposeController.signal.addEventListener('abort', onDispose, { once: true })
    wc.on('did-finish-load', onFinish)
    wc.on('dom-ready', onDomReady)
    wc.on('did-fail-load', onFail)
    if (targetUrl !== null) {
      void page.win.loadURL(targetUrl).catch((err: unknown) => {
        if (page.blockedMainError) { finish(new Error(page.blockedMainError)) }
        else if (err instanceof Error && !/ERR_ABORTED/i.test(err.message)) { finish(err) }
        else if (!wc.isDestroyed() && !wc.isLoadingMainFrame()) { finish() }
      })
    } else if (!wc.isLoadingMainFrame()) {
      finish()
    }
  })
}

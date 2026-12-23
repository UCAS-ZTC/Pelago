// Desktop Electron fixed-slot, protocol-pinned, zero-cookie offscreen Chromium renderer for `web_fetch` Channel 3.
import { app, BrowserWindow, session } from 'electron'
import {
  acquireWebRenderSlot,
  assertRenderUrlAllowed,
  createPinnedRenderProtocolHandler,
  type AcquiredRenderSlot
} from '../pelago-direct/pelago-direct-web-render-guard'
import type {
  DynamicWebRenderInput,
  DynamicWebRenderResult
} from '../pelago-direct/pelago-direct-web-render'
import {
  raceRenderWithDeadline,
  sleepRenderAbortable,
  wipeRenderSessionState
} from './electron-offscreen-web-render-helpers'

const DEFAULT_RENDER_TIMEOUT_MS = 15_000
const DEFAULT_HYDRATE_WAIT_MS = 2_400
const DOM_READY_FALLBACK_MS = 3_000
const MAX_EXTRACTED_HTML_CHARS = 2 * 1024 * 1024
const ISOLATED_WORLD_ID = 999
const MODE_C_PASSIVE_ASSET_TYPES = new Set(['script', 'stylesheet', 'font', 'image'])
const BLOCKED_RESOURCE_TYPES = new Set([
  'image',
  'media',
  'font',
  'object',
  'ping',
  'cspReport',
  'webSocket'
])

const EXTRACT_DOM_SCRIPT = `(() => {
  const html = document.documentElement ? document.documentElement.outerHTML : '';
  const body = document.body;
  const textLen = (body ? body.innerText || body.textContent || '' : '').trim().length;
  return {
    title: typeof document.title === 'string' ? document.title : '',
    textLen,
    html: html.length > ${MAX_EXTRACTED_HTML_CHARS} ? html.slice(0, ${MAX_EXTRACTED_HTML_CHARS}) : html
  };
})()`

type DomSnapshot = { title: string; textLen: number; html: string }

/**
 * Renders a JS/SPA public webpage inside a fixed-pool, zero-cookie, protocol-pinned, sandboxed
 * offscreen Electron BrowserWindow with WebRTC disabled, modal dialogs suppressed, and hard deadlines.
 */
export async function renderDynamicWebPageWithElectron(
  input: DynamicWebRenderInput
): Promise<DynamicWebRenderResult> {
  if (!app.isReady()) {
    return { ok: false, unavailable: true, error: 'Offscreen Chromium renderer is not ready yet.' }
  }
  let initialUrl: URL
  try {
    initialUrl = assertRenderUrlAllowed(input.url, input)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Blocked dynamic render URL.' }
  }

  let slot: AcquiredRenderSlot
  try {
    slot = await acquireWebRenderSlot(input.signal)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Dynamic web render aborted.' }
  }

  let ses: Electron.Session | null = null
  let win: BrowserWindow | null = null
  let blockedMainError: string | null = null
  const onWillDownload = (_event: Electron.Event, item: Electron.DownloadItem) => {
    item.cancel()
    if (!blockedMainError) {
      blockedMainError = 'Blocked file download during dynamic webpage render.'
    }
    abortDownloadLoad?.(new Error(blockedMainError))
  }
  let abortDownloadLoad: ((err: Error) => void) | null = null

  try {
    ses = session.fromPartition(slot.partition, { cache: false })
    await wipeRenderSessionState(ses)
    const timeoutMs = Math.max(3_000, Math.min(30_000, input.timeoutMs ?? DEFAULT_RENDER_TIMEOUT_MS))
    const hydrateWaitMs = Math.max(300, Math.min(5_000, input.hydrateWaitMs ?? DEFAULT_HYDRATE_WAIT_MS))
    const deadline = Date.now() + timeoutMs

    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
    ses.setPermissionCheckHandler(() => false)
    ses.setDevicePermissionHandler(() => false)
    ses.on('will-download', onWillDownload)

    const protocolHandler = createPinnedRenderProtocolHandler({
      domainPolicy: input.domainPolicy,
      allowedRedirectHost: input.allowedRedirectHost,
      vaultSecrets: input.vaultSecrets,
      resolveDns: input.resolveDns,
      deadline,
      signal: input.signal,
      onBlockedMainFrame: (reason) => {
        blockedMainError ??= reason
      }
    })
    ses.protocol.handle('http', protocolHandler)
    ses.protocol.handle('https', protocolHandler)

    ses.webRequest.onBeforeRequest((details, callback) => {
      if (BLOCKED_RESOURCE_TYPES.has(details.resourceType)) {
        callback({ cancel: true })
        return
      }
      if (details.url === 'about:blank') {
        callback({ cancel: false })
        return
      }
      try {
        // Under Mode C (`allowedRedirectHost`), relax host pinning ONLY for passive static assets
        // (scripts/stylesheets/fonts/images); keep strict pinning on frames, XHR/fetch, and active requests.
        const isPassiveAsset = MODE_C_PASSIVE_ASSET_TYPES.has(details.resourceType)
        assertRenderUrlAllowed(details.url, { ...input, enforceRedirectHost: !isPassiveAsset })
        callback({ cancel: false })
      } catch (err) {
        if (details.resourceType === 'mainFrame' && !blockedMainError) {
          blockedMainError = err instanceof Error ? err.message : 'Blocked navigation.'
        }
        callback({ cancel: true })
      }
    })

    win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 800,
      paintWhenInitiallyHidden: false,
      webPreferences: {
        offscreen: true,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        plugins: false,
        webgl: false,
        partition: slot.partition
      }
    })
    const wc = win.webContents
    wc.stopPainting()
    wc.setAudioMuted(true)
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-prevent-unload', (e) => e.preventDefault())
    wc.on('login', (e) => e.preventDefault())
    wc.on('select-client-certificate', (e) => e.preventDefault())
    const guardNav = (e: Electron.Event, url: string) => {
      try {
        assertRenderUrlAllowed(url, input)
      } catch (err) {
        e.preventDefault()
        blockedMainError ??= err instanceof Error ? err.message : 'Blocked navigation.'
      }
    }
    wc.on('will-navigate', guardNav)
    wc.on('will-redirect', guardNav)
    wc.on('will-frame-navigate', (details) => {
      if (details.url !== 'about:blank') {
        try {
          assertRenderUrlAllowed(details.url, input)
        } catch (err) {
          details.preventDefault()
          if (details.isMainFrame) {
            blockedMainError ??= err instanceof Error ? err.message : 'Blocked frame navigation.'
          }
        }
      }
    })
    // Suppress native OS modal JS alert/confirm/prompt dialogs so an untrusted page can never pop UI or stall.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Electron WebContents internal dialog event matches browser-javascript-dialogs.ts.
    const wcEvents = wc as unknown as NodeJS.EventEmitter
    wcEvents.removeAllListeners('-run-dialog')
    wcEvents.on('-run-dialog', (_info: unknown, cb: (ok: boolean, text: string) => void) => cb(false, ''))

    const crashedPromise = new Promise<never>((_resolve, reject) => {
      wc.once('render-process-gone', (_e, details) => {
        reject(new Error(`Dynamic webpage renderer crashed (${details.reason}).`))
      })
    })
    crashedPromise.catch(() => undefined)

    await new Promise<void>((resolve, reject) => {
      let done = false
      let domReadyTimer: ReturnType<typeof setTimeout> | null = null
      const finish = (err?: Error) => {
        if (done) {
          return
        }
        done = true
        clearTimeout(timer)
        if (domReadyTimer) {
          clearTimeout(domReadyTimer)
        }
        abortDownloadLoad = null
        input.signal?.removeEventListener('abort', onAbort)
        wc.removeListener('did-finish-load', onFinishLoad)
        wc.removeListener('dom-ready', onDomReady)
        wc.removeListener('did-fail-load', onFailLoad)
        if (err) {
          reject(err)
        } else {
          resolve()
        }
      }
      abortDownloadLoad = (err) => finish(err)
      const timer = setTimeout(
        () => finish(new Error(`Dynamic webpage render timed out after ${timeoutMs}ms.`)),
        timeoutMs
      )
      timer.unref?.()
      const onAbort = () => finish(new Error('Dynamic webpage render aborted.'))
      const onFinishLoad = () => finish()
      const onDomReady = () => {
        if (!domReadyTimer) {
          domReadyTimer = setTimeout(() => finish(), DOM_READY_FALLBACK_MS)
          domReadyTimer.unref?.()
        }
      }
      const onFailLoad = (
        _e: Electron.Event,
        code: number,
        desc: string,
        _url: string,
        isMainFrame: boolean
      ) => {
        if (isMainFrame && (blockedMainError || code !== -3)) {
          finish(new Error(blockedMainError ?? `Failed to load dynamic webpage (${desc || code}).`))
        }
      }
      input.signal?.addEventListener('abort', onAbort, { once: true })
      wc.on('did-finish-load', onFinishLoad)
      wc.on('dom-ready', onDomReady)
      wc.on('did-fail-load', onFailLoad)
      crashedPromise.catch((err: unknown) =>
        finish(err instanceof Error ? err : new Error(String(err)))
      )
      void win!.loadURL(initialUrl.toString()).catch((err: unknown) => {
        if (blockedMainError) {
          finish(new Error(blockedMainError))
        } else if (err instanceof Error && !/ERR_ABORTED/i.test(err.message)) {
          finish(err)
        }
      })
    })
    if (blockedMainError) {
      return { ok: false, error: blockedMainError }
    }

    const captureSnapshot = (): Promise<DomSnapshot> =>
      raceRenderWithDeadline(
        wc.executeJavaScriptInIsolatedWorld(
          ISOLATED_WORLD_ID,
          [{ code: EXTRACT_DOM_SCRIPT }],
          false
        ) as Promise<DomSnapshot>,
        deadline,
        input.signal,
        crashedPromise,
        `Dynamic webpage render timed out after ${timeoutMs}ms.`
      )

    let lastLen = -1
    let stablePolls = 0
    let snapshot: DomSnapshot | null = null
    const hydrateEnd = Math.min(deadline, Date.now() + hydrateWaitMs)
    while (Date.now() <= hydrateEnd) {
      if (input.signal?.aborted) {
        return { ok: false, error: 'Dynamic webpage render aborted.' }
      }
      snapshot = await captureSnapshot()
      if (snapshot.textLen >= 200 && snapshot.textLen === lastLen) {
        stablePolls += 1
        if (stablePolls >= 2) {
          break
        }
      } else {
        stablePolls = 0
      }
      lastLen = snapshot.textLen
      await sleepRenderAbortable(250, hydrateEnd, input.signal)
    }
    if (!snapshot) {
      snapshot = await captureSnapshot()
    }
    if (blockedMainError) {
      return { ok: false, error: blockedMainError }
    }
    // Always trust Electron main-process URL & fallback title (never main-world JS window.location).
    const finalUrl = wc.getURL() || initialUrl.toString()
    assertRenderUrlAllowed(finalUrl, input)
    return { ok: true, finalUrl, title: snapshot.title || wc.getTitle(), html: snapshot.html }
  } catch (err) {
    return {
      ok: false,
      error: blockedMainError ?? (err instanceof Error ? err.message : String(err))
    }
  } finally {
    if (win && !win.isDestroyed()) {
      win.destroy()
    }
    if (ses) {
      try {
        ses.webRequest.onBeforeRequest(null)
        ses.removeListener('will-download', onWillDownload)
        ses.protocol.unhandle('http')
        ses.protocol.unhandle('https')
      } catch {
        // Ignore teardown races.
      }
      await wipeRenderSessionState(ses)
    }
    slot.release()
  }
}

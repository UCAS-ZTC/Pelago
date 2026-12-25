// Per-action execution handler (`open`, `snapshot`, `click`, `type`, `scroll`, `screenshot`) for Controlled Browser (R2-2).
import {
  assertControlledBrowserUrlSyntactic,
  isCaptchaLikeElementDescriptor,
  normalizeBrowserElementRef,
  OWNER_LOGIN_ADVISORY,
  sanitizeControlledBrowserSingleLine
} from '../pelago-direct/pelago-direct-browser-guard'
import type {
  ControlledBrowserActionRequest,
  ControlledBrowserActionResponse
} from '../pelago-direct/pelago-direct-browser-port'
import {
  buildControlledBrowserClickScript,
  buildControlledBrowserScrollScript,
  buildControlledBrowserTypeScript,
  type RawActionResult
} from './electron-controlled-browser-action-scripts'
import {
  captureControlledBrowserScreenshot,
  captureControlledBrowserSnapshot
} from './electron-controlled-browser-capture'
import {
  applyPageRequestGuard,
  runControlledBrowserIsolatedScript,
  waitForControlledBrowserLoad,
  type BotBrowserPageState
} from './electron-controlled-browser-page'
import { sleepRenderAbortable } from './electron-offscreen-web-render-helpers'

const NAV_TIMEOUT_MS = 18_000
const ACTION_TIMEOUT_MS = 12_000

export async function executeControlledBrowserActionOnPage(
  page: BotBrowserPageState,
  request: ControlledBrowserActionRequest
): Promise<ControlledBrowserActionResponse> {
  if (request.signal?.aborted) {
    return { ok: false, error: 'Controlled browser action aborted.' }
  }
  if (page.disposed || page.win.isDestroyed() || page.win.webContents.isDestroyed()) {
    return { ok: false, error: 'Controlled browser page was closed; call browser_open(url) to reopen.' }
  }
  page.blockedMainError = null
  page.acceptingPopup = false
  page.pendingPopupUrl = null
  page.blockedPopupNotice = null
  page.lastUsedAt = Date.now()
  applyPageRequestGuard(page, request)
  const deadline = Date.now() + (request.kind === 'open' ? NAV_TIMEOUT_MS : ACTION_TIMEOUT_MS)

  if (request.kind === 'open') {
    page.blockedAssetHosts.clear()
    const parsed = assertControlledBrowserUrlSyntactic(request.url, {
      domainPolicy: request.domainPolicy,
      enforceDomainPolicy: true,
      strictSecretPatterns: true,
      vaultSecrets: request.vaultSecrets
    })
    await waitForControlledBrowserLoad(page, parsed.toString(), deadline, request.signal)
    const waitMs = Math.max(150, Math.min(4_000, request.waitMs ?? 600))
    await sleepRenderAbortable(waitMs, deadline, request.signal)
    return captureControlledBrowserSnapshot(page, request, deadline, {
      actionNote: `Opened ${parsed.toString()}`
    })
  }

  if (!page.currentUrl) {
    return { ok: false, error: 'No webpage is open in this session yet. Call browser_open(url) first.' }
  }
  const liveUrl = page.win.webContents.getURL() || page.currentUrl
  assertControlledBrowserUrlSyntactic(liveUrl, {
    domainPolicy: request.domainPolicy,
    enforceDomainPolicy: true,
    strictSecretPatterns: false,
    vaultSecrets: request.vaultSecrets
  })

  if (request.kind === 'snapshot') {
    return captureControlledBrowserSnapshot(page, request, deadline, { maxChars: request.maxChars })
  }

  if (request.kind === 'screenshot') {
    if (page.challengeDetected) {
      return {
        ok: false,
        error: `Refusing browser_screenshot while a CAPTCHA or human-verification challenge is active. ${OWNER_LOGIN_ADVISORY}`,
        currentUrl: liveUrl
      }
    }
    const image = await captureControlledBrowserScreenshot(page, deadline, request.signal)
    const url = page.win.webContents.isDestroyed() ? page.currentUrl : page.win.webContents.getURL() || page.currentUrl
    const title = sanitizeControlledBrowserSingleLine(
      page.win.webContents.isDestroyed() ? page.pageTitle : page.win.webContents.getTitle() || page.pageTitle,
      200
    )
    const safeLabel = request.label ? sanitizeControlledBrowserSingleLine(request.label, 80) : ''
    return {
      ok: true,
      currentUrl: url,
      pageTitle: title,
      image,
      text: `Captured controlled browser viewport screenshot${safeLabel ? ` (${safeLabel})` : ''}: ${image.width}x${image.height} ${image.mediaType}\nURL: ${url}\nTitle: ${title}`
    }
  }

  if (request.kind === 'scroll') {
    const ref = request.ref ? (normalizeBrowserElementRef(request.ref) ?? undefined) : undefined
    if (request.ref && !ref) {
      return { ok: false, error: `Invalid element ref "${request.ref}". Use a ref like e1 from browser_snapshot.` }
    }
    const res = await runControlledBrowserIsolatedScript<RawActionResult>(
      page,
      buildControlledBrowserScrollScript({ direction: request.direction ?? 'down', pixels: request.pixels, ref }),
      deadline,
      request.signal
    )
    if (!res.ok) {
      return { ok: false, error: res.error ?? 'Scroll failed.', currentUrl: liveUrl }
    }
    const waitMs = Math.max(0, Math.min(5_000, request.waitMs ?? 300))
    if (waitMs > 0) {
      await sleepRenderAbortable(waitMs, deadline, request.signal)
    }
    return captureControlledBrowserSnapshot(page, request, deadline, {
      actionNote: ref ? `Scrolled element [${ref}] into view` : `Scrolled ${request.direction ?? 'down'}`
    })
  }

  if (page.challengeDetected) {
    return {
      ok: false,
      error: `Refusing interactive browser action while a CAPTCHA or human-verification challenge is active. ${OWNER_LOGIN_ADVISORY}`,
      currentUrl: liveUrl
    }
  }
  if (request.pinnedTarget?.expectedUrl && request.pinnedTarget.expectedUrl !== liveUrl) {
    return {
      ok: false,
      error: 'Controlled browser navigated to a different URL before executing approved action; call browser_snapshot and retry.',
      currentUrl: liveUrl
    }
  }
  const ref = normalizeBrowserElementRef(request.ref)
  if (!ref) {
    return { ok: false, error: `Invalid element ref "${request.ref}". Call browser_snapshot and pass a valid ref like "e3".` }
  }
  const preview = page.elementsByRef.get(ref)
  if (preview && (preview.isCaptchaLike || isCaptchaLikeElementDescriptor(`${preview.label} ${preview.role}`))) {
    return {
      ok: false,
      error: `Refusing to interact with CAPTCHA/verification element [${ref}]. ${OWNER_LOGIN_ADVISORY}`,
      currentUrl: liveUrl
    }
  }
  if (request.kind === 'type' && preview?.isPassword) {
    return {
      ok: false,
      error: `Refusing browser_type on password field [${ref}]. ${OWNER_LOGIN_ADVISORY}`,
      currentUrl: liveUrl
    }
  }
  if (request.kind === 'type' && preview?.isPaymentField) {
    return {
      ok: false,
      error: `Refusing browser_type on payment/card field [${ref}]. ${OWNER_LOGIN_ADVISORY}`,
      currentUrl: liveUrl
    }
  }
  if (request.kind === 'type' && preview?.isOtpField) {
    return {
      ok: false,
      error: `Refusing browser_type on OTP/2FA verification code field [${ref}]. ${OWNER_LOGIN_ADVISORY}`,
      currentUrl: liveUrl
    }
  }

  const script =
    request.kind === 'click'
      ? buildControlledBrowserClickScript(ref, request.pinnedTarget)
      : buildControlledBrowserTypeScript({
          ref,
          value: request.value,
          submit: request.submit === true,
          clearFirst: request.clearFirst !== false,
          pinned: request.pinnedTarget
        })
  const followPendingPopup = async (): Promise<string> => {
    if (page.blockedMainError) {
      page.pendingPopupUrl = null
      return ''
    }
    if (page.pendingPopupUrl) {
      const popupTarget = page.pendingPopupUrl
      page.pendingPopupUrl = null
      page.blockedAssetHosts.clear()
      await waitForControlledBrowserLoad(page, popupTarget, deadline, request.signal)
      let safeLabel = popupTarget.split(/[?#]/, 1)[0] ?? popupTarget
      try {
        const u = new URL(popupTarget)
        safeLabel = `${u.origin}${u.pathname}`
      } catch {
        // Keep query-stripped fallback.
      }
      return ` (followed new-tab/popup link to ${safeLabel})`
    }
    if (page.blockedPopupNotice) {
      const notice = ` (${page.blockedPopupNotice})`
      page.blockedPopupNotice = null
      return notice
    }
    return ''
  }

  let actionRes: RawActionResult
  let popupNote = ''
  page.acceptingPopup = true
  try {
    actionRes = await runControlledBrowserIsolatedScript<RawActionResult>(page, script, deadline, request.signal)
    if (!actionRes.ok) {
      const suffix = actionRes.captchaBlocked ? ` ${OWNER_LOGIN_ADVISORY}` : ''
      return { ok: false, error: `${actionRes.error ?? 'Browser action failed.'}${suffix}`, currentUrl: liveUrl }
    }
    popupNote = await followPendingPopup()
    if (!popupNote && !page.win.isDestroyed() && page.win.webContents.isLoadingMainFrame()) {
      await waitForControlledBrowserLoad(page, null, deadline, request.signal).catch(() => undefined)
    }
    const waitMs = Math.max(
      150,
      Math.min(4_000, request.waitMs ?? (request.kind === 'click' || request.submit ? 700 : 250))
    )
    await sleepRenderAbortable(waitMs, deadline, request.signal)
    if (!popupNote && (page.pendingPopupUrl || page.blockedPopupNotice)) {
      popupNote = await followPendingPopup()
      if (popupNote.includes('followed new-tab/popup')) {
        await sleepRenderAbortable(250, deadline, request.signal)
      }
    }
  } finally {
    page.acceptingPopup = false
  }
  const label = sanitizeControlledBrowserSingleLine(actionRes.elementLabel ?? preview?.label ?? ref, 120)
  const note =
    request.kind === 'click'
      ? `Clicked [${ref}] "${label}"${popupNote}`
      : `Updated [${ref}] "${label}"${request.submit ? ' and submitted' : ''}${popupNote}`
  const snap = await captureControlledBrowserSnapshot(page, request, deadline, { actionNote: note })
  return snap.ok ? { ...snap, elementLabel: label } : snap
}

// Snapshot extraction & viewport PNG/JPEG screenshot capture helpers for Controlled Browser (R2-2).
import {
  assertControlledBrowserUrlSyntactic,
  sanitizeControlledBrowserSingleLine
} from '../pelago-direct/pelago-direct-browser-guard'
import { pageSpeaksOfMoney } from '../pelago-direct/pelago-direct-browser-money'
import type {
  ControlledBrowserActionRequest,
  ControlledBrowserActionResponse
} from '../pelago-direct/pelago-direct-browser-port'
import {
  buildControlledBrowserSnapshotScript,
  formatControlledBrowserSnapshot,
  type RawDomSnapshotResult
} from './electron-controlled-browser-scripts'
import {
  racePageOperationWithSignals,
  runControlledBrowserIsolatedScript,
  type BotBrowserPageState
} from './electron-controlled-browser-page'
import { sleepRenderAbortable } from './electron-offscreen-web-render-helpers'

const MAX_SCREENSHOT_PNG_BYTES = 1_200_000
const MAX_SCREENSHOT_WIDTH = 1280

export async function captureControlledBrowserSnapshot(
  page: BotBrowserPageState,
  request: ControlledBrowserActionRequest,
  deadline: number,
  options: { maxChars?: number; actionNote?: string } = {}
): Promise<ControlledBrowserActionResponse> {
  if (request.signal?.aborted) {
    return { ok: false, error: 'Controlled browser action aborted.', currentUrl: page.currentUrl }
  }
  if (page.blockedMainError) {
    return { ok: false, error: page.blockedMainError, currentUrl: page.currentUrl }
  }
  if (page.disposed || page.win.isDestroyed()) {
    return { ok: false, error: 'Controlled browser page was closed.' }
  }
  const wc = page.win.webContents
  const finalUrl = wc.getURL() || page.currentUrl
  if (!finalUrl || finalUrl === 'about:blank') {
    return { ok: false, error: 'No webpage is open yet. Call browser_open(url) first.' }
  }
  assertControlledBrowserUrlSyntactic(finalUrl, {
    domainPolicy: request.domainPolicy,
    enforceDomainPolicy: true,
    strictSecretPatterns: false,
    vaultSecrets: request.vaultSecrets
  })
  const raw = await runControlledBrowserIsolatedScript<RawDomSnapshotResult>(
    page,
    buildControlledBrowserSnapshotScript(options.maxChars),
    deadline,
    request.signal
  )
  if (page.blockedMainError) {
    return { ok: false, error: page.blockedMainError, currentUrl: finalUrl }
  }
  const subtreeFrameUrls = !wc.isDestroyed()
    ? (wc.mainFrame?.framesInSubtree ?? []).map((f) => f.url).filter(Boolean)
    : []
  const formatted = formatControlledBrowserSnapshot({
    url: finalUrl,
    fallbackTitle: wc.isDestroyed() ? '' : wc.getTitle(),
    raw,
    subtreeFrameUrls,
    blockedAssetHosts: [...page.blockedAssetHosts],
    actionNote: options.actionNote
  })
  page.currentUrl = finalUrl
  page.pageTitle = sanitizeControlledBrowserSingleLine(
    raw.title || (wc.isDestroyed() ? '' : wc.getTitle()),
    200
  )
  page.challengeDetected = formatted.challengeDetected
  page.elementsByRef = new Map(
    raw.elements.map((el) => [
      el.ref,
      {
        ref: el.ref,
        tag: el.tag,
        role: el.role,
        label: sanitizeControlledBrowserSingleLine(el.label, 120),
        ...(el.inputType ? { inputType: el.inputType } : {}),
        ...(el.href ? { href: el.href } : {}),
        ...(el.isInForm ? { isInForm: true } : {}),
        ...(el.isCaptchaLike ? { isCaptchaLike: true } : {}),
        ...(el.isPassword ? { isPassword: true } : {}),
        ...(el.isPaymentField ? { isPaymentField: true } : {}),
        ...(el.isOtpField ? { isOtpField: true } : {})
      }
    ])
  )
  page.filledIn = raw.elements.flatMap((el) =>
    el.fieldValue
      ? [{ label: sanitizeControlledBrowserSingleLine(el.label, 60), value: el.fieldValue }]
      : []
  )
  page.hasMoneyWords =
    raw.hasMoneyWords === true ||
    pageSpeaksOfMoney(
      [raw.contentText, ...raw.elements.flatMap(({ label, options: choices }) => [label, ...(choices ?? [])])],
      [...raw.iframeSrcs, ...subtreeFrameUrls]
    )
  return {
    ok: true,
    currentUrl: finalUrl,
    pageTitle: page.pageTitle,
    text: formatted.text,
    challengeDetected: formatted.challengeDetected,
    loginWallDetected: formatted.loginWallDetected
  }
}

export async function captureControlledBrowserScreenshot(
  page: BotBrowserPageState,
  deadline: number,
  signal?: AbortSignal
): Promise<{ mediaType: 'image/png' | 'image/jpeg'; data: string; width: number; height: number }> {
  if (signal?.aborted) { throw new Error('Controlled browser screenshot aborted.') }
  if (page.disposed || page.win.isDestroyed()) { throw new Error('Controlled browser page was closed.') }
  const wc = page.win.webContents
  wc.startPainting()
  try {
    await new Promise<void>((resolve, reject) => {
      let done = false
      const finish = (err?: Error) => {
        if (done) { return }
        done = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        page.disposeController.signal.removeEventListener('abort', onDispose)
        if (!wc.isDestroyed()) { wc.removeListener('paint', onPaint) }
        if (err) { reject(err) } else { resolve() }
      }
      const onPaint = () => finish()
      const onAbort = () => finish(new Error('Controlled browser screenshot aborted.'))
      const onDispose = () => finish(new Error('Controlled browser page was closed.'))
      const timer = setTimeout(() => finish(), 350)
      timer.unref?.()
      signal?.addEventListener('abort', onAbort, { once: true })
      page.disposeController.signal.addEventListener('abort', onDispose, { once: true })
      wc.once('paint', onPaint)
      wc.invalidate()
    })
    await sleepRenderAbortable(60, deadline, signal)
    const captured = await racePageOperationWithSignals(
      () => wc.capturePage(),
      deadline,
      page,
      signal,
      'Controlled browser screenshot timed out.'
    )
    const size = captured.getSize()
    const finalImg =
      size.width > MAX_SCREENSHOT_WIDTH
        ? captured.resize({ width: MAX_SCREENSHOT_WIDTH, quality: 'good' })
        : captured
    const finalSize = finalImg.getSize()
    const pngBuf = finalImg.toPNG()
    if (pngBuf.byteLength <= MAX_SCREENSHOT_PNG_BYTES) {
      return {
        mediaType: 'image/png',
        data: pngBuf.toString('base64'),
        width: finalSize.width,
        height: finalSize.height
      }
    }
    const jpgBuf = finalImg.toJPEG(82)
    return {
      mediaType: 'image/jpeg',
      data: jpgBuf.toString('base64'),
      width: finalSize.width,
      height: finalSize.height
    }
  } finally {
    if (!page.win.isDestroyed() && !wc.isDestroyed()) {
      wc.stopPainting()
    }
  }
}

// Owner-only visible Electron login window bound to profile-isolated controlled browser partition (R2-2 / R1-10).
import { app, BrowserWindow } from 'electron'
import {
  normalizeControlledBrowserProfileId,
  resolveControlledBrowserPartition,
  type PelagoControlledBrowserOpenLoginResult
} from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import { normalizeHostDigestLocale } from '../bots/pelago-org/pelago-operating-digest-labels'
import { getMainSystemLocale, mainI18n } from '../i18n/main-i18n'
import {
  assertControlledBrowserUrlSyntactic,
  sanitizeControlledBrowserSingleLine
} from '../pelago-direct/pelago-direct-browser-guard'
import {
  isBackgroundLaunch,
  isWindowlessLaunch,
  showWindowWithoutStealingFocus
} from '../window/activation/foreground-activation-policy'
import {
  ensureControlledBrowserSessionReady,
  flushControlledBrowserCookies,
  installControlledBrowserProxyLoginHandler,
  registerControlledBrowserWebContentsGuard,
  unregisterControlledBrowserWebContentsGuard
} from './electron-controlled-browser-session'

function escapeHtmlAttr(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function buildOwnerLoginWelcomeUrl(profileScopeLabel?: string): string {
  const rawLocale =
    mainI18n.language || getMainSystemLocale() || (typeof app.getLocale === 'function' ? app.getLocale() : 'en')
  const locale = normalizeHostDigestLocale(rawLocale)
  const scopeBadge = profileScopeLabel ? ` [${escapeHtmlAttr(sanitizeControlledBrowserSingleLine(profileScopeLabel, 60))}]` : ''
  const title =
    (locale === 'zh'
      ? 'Pelago 受控浏览器 · 独立隔离登录'
      : locale === 'zh-Hant'
        ? 'Pelago 受控瀏覽器 · 獨立隔離登入'
        : 'Pelago Controlled Browser · Isolated Session') + scopeBadge
  const desc =
    locale === 'zh'
      ? '请在此登录你的办公后台、ERP、OA 或内容平台。登录会话仅保存在当前部门/员工的独立隔离档案中，不会跨部门共享，也绝不读取个人浏览器 Cookie。登录完成后关闭此窗口即可。'
      : locale === 'zh-Hant'
        ? '請在此登入你的辦公後台、ERP、OA 或內容平台。登入工作階段僅儲存在目前部門/員工的獨立隔離設定檔中，不會跨部門共享。登入完成後關閉此視窗即可。'
        : 'Sign in to your SaaS, ERP, OA, or content dashboard here. Cookies stay strictly inside this isolated department/employee profile, never shared across departments or with your personal browser.'
  const btnLabel = locale === 'zh' ? '前往登录' : locale === 'zh-Hant' ? '前往登入' : 'Open'
  const hint =
    locale === 'zh'
      ? '内网/本机 IP、本地文件协议与公司域名黑名单始终强制拦截。'
      : locale === 'zh-Hant'
        ? '內網/本機 IP、本地檔案協定與公司網域黑名單始終強制攔截。'
        : 'Private/intranet IPs, file:// URLs, and company blocked domains remain strictly restricted.'
  const htmlLang = locale === 'zh' ? 'zh-CN' : locale === 'zh-Hant' ? 'zh-Hant' : 'en'
  const html = `<!doctype html><html lang="${htmlLang}"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>${title}</title><style>body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#0f111a;color:#f1f5f9;display:flex;align-items:center;justify-content:center;min-height:100vh}.card{width:min(560px,90vw);background:#181c2a;border:1px solid #2b3248;border-radius:14px;padding:28px;box-shadow:0 18px 40px rgba(0,0,0,.35)}h1{margin:0 0 8px;font-size:18px}p{margin:0 0 18px;font-size:13px;line-height:1.6;color:#94a3b8}form{display:flex;gap:8px}input{flex:1;padding:10px 12px;border-radius:8px;border:1px solid #334155;background:#0b0e17;color:#f8fafc;font-size:13px}button{padding:10px 16px;border-radius:8px;border:none;background:#6366f1;color:#fff;font-weight:600;font-size:13px;cursor:pointer}button:hover{background:#4f46e5}.hint{margin-top:14px;font-size:12px;color:#64748b}</style></head><body><div class="card"><h1>${title}</h1><p>${desc}</p><form id="navForm"><input id="urlInput" type="url" required placeholder="https://oa.example.com/login" autofocus /><button type="submit">${btnLabel}</button></form><div class="hint">${hint}</div></div><script>document.getElementById('navForm').addEventListener('submit',function(e){e.preventDefault();var r=(document.getElementById('urlInput').value||'').trim();if(!r)return;if(!/^https?:\\/\\//i.test(r))r='https://'+r;window.location.href=r;});</script></body></html>`
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

let ownerLoginWindow: BrowserWindow | null = null
let ownerLoginWcId: number | null = null
let ownerLoginProfileId: string | null = null
let ownerLoginProfileLabel: string | null = null
let activeBlockedDomains: string[] = []
let activeVaultSecrets: readonly string[] = []
let activeWelcomeUrl = ''
let openWindowMutex: Promise<void> = Promise.resolve()

export function isOwnerControlledBrowserLoginWindowOpen(): boolean {
  return Boolean(ownerLoginWindow && !ownerLoginWindow.isDestroyed())
}

function formatOwnerWindowTitle(url: string): string {
  const scope = ownerLoginProfileLabel || ownerLoginProfileId
  const base = scope
    ? `Pelago Controlled Browser (Isolated Login · ${sanitizeControlledBrowserSingleLine(scope, 48)})`
    : 'Pelago Controlled Browser (Isolated Login)'
  if (!url || url === activeWelcomeUrl || url === 'about:blank') {
    return base
  }
  try {
    return `${base} — ${sanitizeControlledBrowserSingleLine(new URL(url).origin, 120)}`
  } catch {
    return base
  }
}

function revealOwnerLoginWindow(win: BrowserWindow): void {
  if (win.isDestroyed() || isWindowlessLaunch()) { return }
  if (win.isMinimized()) { win.restore() }
  if (isBackgroundLaunch()) {
    showWindowWithoutStealingFocus(win)
    return
  }
  win.show()
  win.focus()
}

function isSafeOwnerUrl(candidate: string, allowWelcome: boolean): boolean {
  if (candidate === 'about:blank') { return true }
  if (allowWelcome && activeWelcomeUrl && candidate === activeWelcomeUrl) { return true }
  try {
    assertControlledBrowserUrlSyntactic(candidate, {
      domainPolicy: { allowedDomains: [], blockedDomains: activeBlockedDomains },
      enforceDomainPolicy: true,
      enforceAllowlist: false,
      strictSecretPatterns: false,
      vaultSecrets: activeVaultSecrets
    })
    return true
  } catch {
    return false
  }
}

async function openOwnerWindowLocked(options: {
  url?: string
  profileId?: string
  profileLabel?: string
  blockedDomains?: readonly string[]
  vaultSecrets?: readonly string[]
}): Promise<PelagoControlledBrowserOpenLoginResult> {
  if (!app.isReady()) {
    return { ok: false, openedUrl: '', alreadyOpen: false, error: 'Electron app is not ready yet.' }
  }
  const normalizedProfileId = normalizeControlledBrowserProfileId(options.profileId)
  const partition = resolveControlledBrowserPartition(normalizedProfileId)
  const profileLabel = options.profileLabel?.trim() || normalizedProfileId || undefined
  activeBlockedDomains = [...(options.blockedDomains ?? [])]
  activeVaultSecrets = options.vaultSecrets ?? []
  activeWelcomeUrl = buildOwnerLoginWelcomeUrl(profileLabel)

  const rawUrl = options.url?.trim() ?? ''
  let targetUrl = activeWelcomeUrl
  if (rawUrl) {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`
    try {
      const checked = assertControlledBrowserUrlSyntactic(withScheme, {
        domainPolicy: { allowedDomains: [], blockedDomains: activeBlockedDomains },
        enforceDomainPolicy: true,
        enforceAllowlist: false,
        strictSecretPatterns: false,
        vaultSecrets: activeVaultSecrets
      })
      targetUrl = checked.toString()
    } catch (err) {
      return {
        ok: false,
        openedUrl: '',
        alreadyOpen: isOwnerControlledBrowserLoginWindowOpen(),
        error: err instanceof Error ? err.message : 'Blocked owner login URL.'
      }
    }
  }

  // Switching to a different department/employee profile requires reopening on that profile's isolated partition.
  if (ownerLoginWindow && !ownerLoginWindow.isDestroyed() && ownerLoginProfileId !== normalizedProfileId) {
    await closeOwnerControlledBrowserWindow()
  }

  await ensureControlledBrowserSessionReady(normalizedProfileId)
  const guardConfig = {
    mode: 'owner-login' as const,
    ...(normalizedProfileId ? { profileId: normalizedProfileId } : {}),
    domainPolicy: { allowedDomains: [], blockedDomains: activeBlockedDomains },
    vaultSecrets: activeVaultSecrets,
    allowBlankWelcomeUrl: activeWelcomeUrl
  }

  if (ownerLoginWindow && !ownerLoginWindow.isDestroyed()) {
    ownerLoginProfileLabel = profileLabel ?? null
    if (ownerLoginWcId !== null) {
      registerControlledBrowserWebContentsGuard(ownerLoginWcId, guardConfig)
    }
    revealOwnerLoginWindow(ownerLoginWindow)
    if (rawUrl) {
      try {
        await ownerLoginWindow.loadURL(targetUrl)
      } catch (err) {
        if (!(err instanceof Error && /ERR_ABORTED/i.test(err.message))) {
          return {
            ok: false,
            openedUrl: '',
            alreadyOpen: true,
            ...(normalizedProfileId ? { profileId: normalizedProfileId } : {}),
            error: err instanceof Error ? err.message : 'Failed to load login URL.'
          }
        }
      }
      if (!ownerLoginWindow.isDestroyed()) {
        ownerLoginWindow.setTitle(formatOwnerWindowTitle(ownerLoginWindow.webContents.getURL()))
      }
    }
    const current = !ownerLoginWindow.isDestroyed() ? ownerLoginWindow.webContents.getURL() || '' : ''
    return { ok: true, openedUrl: rawUrl ? targetUrl : current === activeWelcomeUrl ? '' : current, alreadyOpen: true, ...(normalizedProfileId ? { profileId: normalizedProfileId } : {}) }
  }

  ownerLoginProfileId = normalizedProfileId
  ownerLoginProfileLabel = profileLabel ?? null
  const win = new BrowserWindow({
    show: false, width: 1120, height: 780, minWidth: 720, minHeight: 520,
    autoHideMenuBar: true, title: formatOwnerWindowTitle(targetUrl),
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false,
      webviewTag: false, navigateOnDragDrop: false, devTools: false,
      enableBlinkFeatures: '', webSecurity: true, allowRunningInsecureContent: false,
      plugins: false, partition
    }
  })

  const wc = win.webContents
  const myWcId = wc.id
  ownerLoginWindow = win
  ownerLoginWcId = myWcId
  registerControlledBrowserWebContentsGuard(myWcId, guardConfig)
  wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  installControlledBrowserProxyLoginHandler(wc)
  wc.on('will-prevent-unload', (e) => e.preventDefault())
  wc.on('select-client-certificate', (e, _url, _list, cb) => {
    e.preventDefault()
    ;(cb as () => void)()
  })
  wc.setWindowOpenHandler(({ url, disposition }) => {
    if (
      (disposition === 'foreground-tab' || disposition === 'new-window' || disposition === 'default') &&
      url !== 'about:blank' &&
      url !== activeWelcomeUrl &&
      isSafeOwnerUrl(url, false) &&
      !win.isDestroyed()
    ) {
      void win.loadURL(url).catch(() => undefined)
    }
    return { action: 'deny' }
  })
  wc.on('will-navigate', (event, url) => { if (!isSafeOwnerUrl(url, true)) { event.preventDefault() } })
  wc.on('will-redirect', (details) => { if (!isSafeOwnerUrl(details.url, false)) { details.preventDefault() } })
  wc.on('will-frame-navigate', (details) => { if (!isSafeOwnerUrl(details.url, details.isMainFrame)) { details.preventDefault() } })
  const updateTitle = (): void => { if (!win.isDestroyed()) { win.setTitle(formatOwnerWindowTitle(wc.getURL())) } }
  wc.on('did-navigate', updateTitle)
  wc.on('did-navigate-in-page', updateTitle)
  win.once('ready-to-show', () => revealOwnerLoginWindow(win))
  win.on('closed', () => {
    unregisterControlledBrowserWebContentsGuard(myWcId)
    const closedProfile = ownerLoginProfileId
    if (ownerLoginWindow === win) {
      ownerLoginWindow = null
      ownerLoginWcId = null
      ownerLoginProfileId = null
      ownerLoginProfileLabel = null
    }
    void flushControlledBrowserCookies(closedProfile)
  })

  revealOwnerLoginWindow(win)
  try {
    await win.loadURL(targetUrl)
  } catch (err) {
    if (!(err instanceof Error && /ERR_ABORTED/i.test(err.message))) {
      return {
        ok: false,
        openedUrl: '',
        alreadyOpen: false,
        ...(normalizedProfileId ? { profileId: normalizedProfileId } : {}),
        error: err instanceof Error ? err.message : 'Failed to load login URL.'
      }
    }
  }
  return { ok: true, openedUrl: rawUrl ? targetUrl : '', alreadyOpen: false, ...(normalizedProfileId ? { profileId: normalizedProfileId } : {}) }
}

/** Opens or focuses the Owner Login window bound strictly to the requested profile partition. */
export async function openOwnerControlledBrowserWindow(options: {
  url?: string
  profileId?: string
  profileLabel?: string
  blockedDomains?: readonly string[]
  vaultSecrets?: readonly string[]
}): Promise<PelagoControlledBrowserOpenLoginResult> {
  let result!: PelagoControlledBrowserOpenLoginResult
  const next = openWindowMutex.then(async () => { result = await openOwnerWindowLocked(options) })
  openWindowMutex = next.catch(() => undefined)
  await next
  return result
}

/** Closes the Owner Login window (if matching `profileId`, or unconditionally when omitted) and flushes cookies. */
export async function closeOwnerControlledBrowserWindow(profileId?: string): Promise<void> {
  const normalizedTarget = normalizeControlledBrowserProfileId(profileId)
  if (normalizedTarget && ownerLoginProfileId !== normalizedTarget) {
    return
  }
  const win = ownerLoginWindow
  const wcId = ownerLoginWcId
  const closedProfile = ownerLoginProfileId
  ownerLoginWindow = null
  ownerLoginWcId = null
  ownerLoginProfileId = null
  ownerLoginProfileLabel = null
  if (wcId !== null) { unregisterControlledBrowserWebContentsGuard(wcId) }
  if (win && !win.isDestroyed()) { win.destroy() }
  await flushControlledBrowserCookies(closedProfile)
}

// Install the import-free hook before react-dom reads it during evaluation; the observer below wraps a per-commit property and can load later.
import './diagnostics/react-commits/react-devtools-commit-hook-shim'
import './diagnostics/react-commits/react-commit-cascade-observer'
import './assets/main.css'
import './assets/pelago-theme.css'
import './pelago-shell/pelago-atelier-preferences'

import { StrictMode } from 'react'
import { useTranslation } from 'react-i18next'
import App from './App'
import { RecoverableRenderErrorBoundary } from './components/error-boundaries/RecoverableRenderErrorBoundary'
import { installRendererCrashDiagnostics } from './diagnostics/crash-reporting/crash-diagnostics'
import { recordRendererCrashBreadcrumb } from './diagnostics/crash-reporting/crash-breadcrumb-recorder'
import { installAutomationHostDiagnostic } from './components/automations/hosts/automation-host-diagnostics'
import {
  applyCachedPluginAppTheme,
  applyDocumentTheme,
  readCachedPluginAppTheme
} from './app-shell/appearance/document-theme'
import { installTypingLatencyDiagnostic } from './diagnostics/typing-latency/diagnostic'
import { installFocusedHostGestureWake } from './runtime/rpc/calls/focused-host-gesture-wake'
import { installAppKeyboardRouter } from './lib/keyboard/app-keyboard-router'
import { installOwnerNoticeSound } from './attention/owner-notice-sound'
import { shouldEnableReactGrab } from './diagnostics/react-commits/react-grab-dev-gate'
import { I18nProvider } from './i18n/I18nProvider'
import { useTranslate } from './i18n/use-translate'
import { getOrCreateRendererRoot } from './app-shell/startup/react-renderer-root'
import { SkillWarningPreviewLauncher } from './components/skills/installation/preview/SkillWarningPreviewLauncher'
import { installBrowserClientPageRenderer } from './components/browser-pane/host-guest/client-pages/browser-client-page-renderer-installation'
import { registerBrowserClientPageGuestMessageHandler } from './components/browser-pane/host-guest/client-pages/browser-client-page-retained-elements'
import { handleGuestWindowCloseMessage } from './components/browser-pane/host-guest/lifecycle/browser-page-window-close'
import { installOsFileDropCancellationGuard } from './lib/files/drop/os-file-drop-cancellation-guard'
import { installBodyOverlayAttributes } from './lib/overlay-interaction/body-overlay-attributes'
import { applyWindowMaterialToDocument } from './app-shell/appearance/window-material-runtime'
import {
  trackPageFocusLossForTerminalIme,
  trackWindowActivationForTerminalDragRegions
} from './components/terminal-pane/input/focus/regular-terminal-focus-ownership'

const disposeOsFileDropGuard = installOsFileDropCancellationGuard()
import.meta.hot?.dispose(disposeOsFileDropGuard)
const disposeBodyOverlayAttributes = installBodyOverlayAttributes()
import.meta.hot?.dispose(disposeBodyOverlayAttributes)
recordRendererCrashBreadcrumb('renderer_bootstrap_started', { dev: import.meta.env.DEV })
installRendererCrashDiagnostics()
installTypingLatencyDiagnostic()
installFocusedHostGestureWake()
installAppKeyboardRouter()
installOwnerNoticeSound()
installAutomationHostDiagnostic()
// Track from startup: a browser page can take focus before the lazy terminal chunk mounts.
trackPageFocusLossForTerminalIme()
trackWindowActivationForTerminalDragRegions()

if (
  import.meta.env.DEV &&
  shouldEnableReactGrab({
    dev: import.meta.env.DEV,
    enableFlag: import.meta.env.VITE_ENABLE_REACT_GRAB
  })
) {
  void import('react-grab').then(({ init }) => init())
  void import('react-grab/styles.css')
}

const PELAGO_LAST_RESOLVED_THEME_KEY = 'pelago.theme.lastResolved'

function readLastResolvedTheme(): 'light' | 'dark' | null {
  try {
    const value = window.localStorage.getItem(PELAGO_LAST_RESOLVED_THEME_KEY)
    return value === 'dark' || value === 'light' ? value : null
  } catch {
    return null
  }
}

function syncDocumentPelagoThemeState(): void {
  const root = document.documentElement
  const isDark = root.classList.contains('dark')
  if (isDark && root.classList.contains('light')) {
    root.classList.remove('light')
  } else if (!isDark && !root.classList.contains('light')) {
    root.classList.add('light')
  }
  try {
    window.localStorage.setItem(PELAGO_LAST_RESOLVED_THEME_KEY, isDark ? 'dark' : 'light')
  } catch {
    // Ignore storage quota or sandbox denials.
  }
  if (root.dataset.pelagoTheme !== 'classic') {
    const expected = isDark ? 'nebula-aura-violet' : 'nebula-aura-light'
    if (root.dataset.pelagoTheme !== expected) {
      root.dataset.pelagoTheme = expected
    }
  }
}

applyWindowMaterialToDocument()
const cachedPluginTheme = readCachedPluginAppTheme()
const initialThemePreference = cachedPluginTheme?.base ?? readLastResolvedTheme() ?? 'system'
applyDocumentTheme(initialThemePreference, { disableTransitions: false })
syncDocumentPelagoThemeState()
if (cachedPluginTheme) {
  applyCachedPluginAppTheme(cachedPluginTheme)
}
const pelagoThemeAttrObserver = new MutationObserver(() => {
  syncDocumentPelagoThemeState()
})
pelagoThemeAttrObserver.observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['class', 'data-pelago-theme']
})
import.meta.hot?.dispose(() => pelagoThemeAttrObserver.disconnect())
registerBrowserClientPageGuestMessageHandler(handleGuestWindowCloseMessage)
const browserClientPageRenderer = installBrowserClientPageRenderer()
import.meta.hot?.dispose(() => browserClientPageRenderer?.dispose())

const rootElement = document.getElementById('root')
if (!rootElement) {
  recordRendererCrashBreadcrumb('renderer_root_missing')
  throw new Error('Renderer root element not found.')
}

function RendererRoot(): React.JSX.Element {
  const t = useTranslate()
  useTranslation()
  return (
    <RecoverableRenderErrorBoundary
      boundaryId="app.root"
      surface="app-root"
      title={t('app.recoverableError.rootTitle', 'Pelago hit a renderer error.')}
      description={t(
        'app.recoverableError.rootDescription',
        'The app shell could not finish rendering. Retry to remount it, or relaunch Pelago if the error persists.'
      )}
    >
      <App />
      <SkillWarningPreviewLauncher />
    </RecoverableRenderErrorBoundary>
  )
}

getOrCreateRendererRoot(rootElement, import.meta.hot?.data).render(
  <StrictMode>
    <I18nProvider>
      <RendererRoot />
    </I18nProvider>
  </StrictMode>
)
recordRendererCrashBreadcrumb('renderer_bootstrap_rendered')

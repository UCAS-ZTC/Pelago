// Install the import-free hook before react-dom reads it during evaluation; the observer below wraps a per-commit property and can load later.
import './diagnostics/react-commits/react-devtools-commit-hook-shim'
import './diagnostics/react-commits/react-commit-cascade-observer'
import './assets/main.css'
import './assets/pelago-theme.css'

import { lazy, StrictMode, Suspense, useEffect } from 'react'
import { DashboardPopoutRoot } from './components/dashboard-popout/DashboardPopoutRoot'
import { RecoverableRenderErrorBoundary } from './components/error-boundaries/RecoverableRenderErrorBoundary'
import { installRendererCrashDiagnostics } from './diagnostics/crash-reporting/crash-diagnostics'
import { recordRendererCrashBreadcrumb } from './diagnostics/crash-reporting/crash-breadcrumb-recorder'
import { applyStartupAppTheme } from './app-shell/appearance/use-app-theme-paint'
import { useWindowAppearance } from './app-shell/appearance/use-window-appearance'
import { buildAppFontFamily } from './app-shell/appearance/app-font-family'
import { applyCodeFontSmoothing } from './lib/editor/appearance/code-font-smoothing'
import { I18nProvider } from './i18n/I18nProvider'
import { useTranslate } from './i18n/use-translate'
import { useAppStore } from './store/index'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { getOrCreateRendererRoot } from './app-shell/startup/react-renderer-root'
import { setReactCommitCascadeRendererSurface } from './diagnostics/react-commits/react-commit-cascade-telemetry'
import { installOsFileDropCancellationGuard } from './lib/files/drop/os-file-drop-cancellation-guard'
import { installBodyOverlayAttributes } from './lib/overlay-interaction/body-overlay-attributes'
import { useReduceVisualEffects } from './hooks/theme/use-reduce-visual-effects'

const disposeOsFileDropGuard = installOsFileDropCancellationGuard()
import.meta.hot?.dispose(disposeOsFileDropGuard)
const disposeBodyOverlayAttributes = installBodyOverlayAttributes()
import.meta.hot?.dispose(disposeBodyOverlayAttributes)
// Each popout has a separate React root/DOM/JS context; run full renderer bootstrap despite sharing preload/window.api.
recordRendererCrashBreadcrumb('popout_bootstrap_started', { dev: import.meta.env.DEV })
installRendererCrashDiagnostics('dashboard-popout')
setReactCommitCascadeRendererSurface('dashboard-popout')

function applyPopoutFonts(settings: GlobalSettings | null): void {
  document.documentElement.style.setProperty(
    '--app-font-family',
    buildAppFontFamily(settings?.appFontFamily)
  )
  applyCodeFontSmoothing(settings?.codeFontSmoothing)
}

const QuickChatWindowRoot = lazy(() =>
  import('./components/quick-chat/QuickChatWindowRoot').then((module) => ({
    default: module.QuickChatWindowRoot
  }))
)
const PipMonitorWindowRoot = lazy(() =>
  import('./components/pip/PipMonitorWindowRoot').then((module) => ({
    default: module.PipMonitorWindowRoot
  }))
)

const popoutSearchParams = new URLSearchParams(window.location.search)
const popoutSurface = popoutSearchParams.get('surface')
const pipMonitorId = popoutSearchParams.get('monitorId') ?? ''
const isMinimalFloatingSurface = popoutSurface === 'quick-chat' || popoutSurface === 'pip'

// Seed this separate store synchronously to prevent OS-theme flash before async appearance hydration.
// Minimal floating surfaces (Quick Chat, PiP) stay strictly least-privilege and hydrate via their own IPC.
let startupSettings: GlobalSettings | null = null
if (!isMinimalFloatingSurface) {
  try {
    startupSettings = window.api.settings.getSync()
  } catch {
    // Async hydration below remains available if the startup read fails.
  }
}
if (startupSettings) {
  useAppStore.setState({ settings: startupSettings })
}
applyStartupAppTheme(startupSettings)
applyPopoutFonts(startupSettings)

const rootElement = document.getElementById('root')
if (!rootElement) {
  recordRendererCrashBreadcrumb('popout_root_missing')
  throw new Error('Pop-out root element not found.')
}

function PopoutSettingsSync(): null {
  const settings = useAppStore((state) => state.settings)
  useReduceVisualEffects(settings?.reduceVisualEffects)
  useWindowAppearance()

  useEffect(() => {
    let disposed = false
    // Shortcut overrides live in a separate keybinding file; main broadcasts edits to every window.
    const offKeybindingsChanged = window.api.keybindings?.onChanged((snapshot) =>
      useAppStore.getState().setKeybindingSnapshot(snapshot)
    )
    void useAppStore.getState().fetchKeybindings()
    const setSettings = (next: GlobalSettings): void => {
      if (!disposed) {
        useAppStore.setState({ settings: next })
      }
    }
    const offChanged = window.api.settings.onChanged((updates) => {
      const current = useAppStore.getState().settings
      if (current) {
        setSettings({ ...current, ...updates })
      }
    })
    void window.api.settings
      .get()
      .then(setSettings)
      .catch(() => undefined)
    return () => {
      disposed = true
      offChanged()
      offKeybindingsChanged?.()
    }
  }, [])

  useEffect(() => {
    applyPopoutFonts(settings)
  }, [settings])

  return null
}

function PopoutRoot(): React.JSX.Element {
  const t = useTranslate()
  useEffect(() => {
    document.title = t('auto.main.window.dashboard.popout.window.title', 'Orca Agent Dashboard')
  }, [t])
  return (
    <RecoverableRenderErrorBoundary
      boundaryId="dashboard-popout.root"
      surface="dashboard-popout"
      title={t('dashboardPopout.recoverableError.title', 'Orca dashboard hit an error.')}
      description={t(
        'dashboardPopout.recoverableError.description',
        'The dashboard could not finish rendering. Retry to remount it, or reopen it.'
      )}
    >
      <DashboardPopoutRoot />
    </RecoverableRenderErrorBoundary>
  )
}

getOrCreateRendererRoot(rootElement, import.meta.hot?.data).render(
  <StrictMode>
    <I18nProvider>
      {popoutSurface === 'quick-chat' ? (
        <Suspense fallback={null}>
          <QuickChatWindowRoot />
        </Suspense>
      ) : popoutSurface === 'pip' ? (
        <Suspense fallback={null}>
          <PipMonitorWindowRoot monitorId={pipMonitorId} />
        </Suspense>
      ) : (
        <>
          <PopoutSettingsSync />
          <PopoutRoot />
        </>
      )}
    </I18nProvider>
  </StrictMode>
)
recordRendererCrashBreadcrumb('popout_bootstrap_rendered')

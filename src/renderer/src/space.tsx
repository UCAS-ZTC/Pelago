import './assets/main.css'
import './assets/pelago-theme.css'
import './pelago-shell/pelago-atelier-preferences'
import { StrictMode, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmationDialogProvider } from './components/dismiss/confirmation/confirmation-dialog'
import DeleteWorktreeDialog from './components/sidebar/workspace-actions/deletion/DeleteWorktreeDialog'
import PreservedBranchBatchReviewModal from './components/sidebar/workspace-actions/deletion/PreservedBranchBatchReviewModal'
import WorkspaceSpacePage from './components/workspace-space/WorkspaceSpacePage'
import {
  fromSpaceWindowMessage,
  isSpaceWindowMessage,
  selectSpaceWindowAnalysis
} from './components/workspace-space/space-window-state'
import { RecoverableRenderErrorBoundary } from './components/error-boundaries/RecoverableRenderErrorBoundary'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import {
  applyCachedPluginAppTheme,
  applyDocumentTheme,
  readCachedPluginAppTheme
} from './app-shell/appearance/document-theme'
import { applyStartupAppTheme } from './app-shell/appearance/use-app-theme-paint'
import { useWindowAppearance } from './app-shell/appearance/use-window-appearance'
import { applyWindowMaterialToDocument } from './app-shell/appearance/window-material-runtime'
import { buildAppFontFamily } from './app-shell/appearance/app-font-family'
import { getOrCreateRendererRoot } from './app-shell/startup/react-renderer-root'
import { I18nProvider } from './i18n/I18nProvider'
import { useAppStore } from './store/index'
import { installBodyOverlayAttributes } from './lib/overlay-interaction/body-overlay-attributes'
import { useReduceVisualEffects } from './hooks/theme/use-reduce-visual-effects'
import { registerBackgroundWorkerPausedIpcBridge } from './hooks/ipc-events/native-app/background-worker-paused-ipc-bridge'

const disposeBodyOverlayAttributes = installBodyOverlayAttributes()
import.meta.hot?.dispose(disposeBodyOverlayAttributes)
// Why before settings arrive: apply window material, saved theme mode, and cached plugin palette synchronously to avoid a light flash.
applyWindowMaterialToDocument()
let startupSettings: GlobalSettings | null = null
try {
  startupSettings = window.api?.settings?.getSync?.() ?? null
} catch {
  // Async hydration below remains available if the startup read fails.
}
if (startupSettings) {
  useAppStore.setState({ settings: startupSettings })
  applyStartupAppTheme(startupSettings)
} else {
  const cachedPluginTheme = readCachedPluginAppTheme()
  applyDocumentTheme(cachedPluginTheme?.base ?? 'system', { disableTransitions: false })
  if (cachedPluginTheme) {
    applyCachedPluginAppTheme(cachedPluginTheme)
  }
}

function SpaceWindowRoot(): React.JSX.Element {
  const { t } = useTranslation()
  const settings = useAppStore((state) => state.settings)
  const activeModal = useAppStore((state) => state.activeModal)
  useReduceVisualEffects(settings?.reduceVisualEffects)
  useWindowAppearance()

  useEffect(() => {
    let disposed = false
    const offChanged = window.api.settings?.onChanged?.((updates) => {
      if (disposed) {
        return
      }
      const current = useAppStore.getState().settings
      if (current) {
        useAppStore.setState({ settings: { ...current, ...updates } })
      }
    })
    void window.api.settings
      ?.get?.()
      .then((next) => {
        if (!disposed) {
          useAppStore.setState({ settings: next })
        }
      })
      .catch(() => undefined)
    return () => {
      disposed = true
      offChanged?.()
    }
  }, [])

  useEffect(() => {
    const api = window.api.workspaceSpace
    const offState = api.onWindowState?.((message) => {
      if (!isSpaceWindowMessage(message)) {
        return
      }
      const value = fromSpaceWindowMessage(message)
      const currentAnalysis = useAppStore.getState().workspaceSpaceAnalysis
      const currentScanning = useAppStore.getState().workspaceSpaceScanning
      const incomingAnalysis = value.workspaceSpaceAnalysis
      useAppStore.setState({
        ...value,
        workspaceSpaceAnalysis: selectSpaceWindowAnalysis(currentAnalysis, incomingAnalysis),
        workspaceSpaceScanning: currentScanning || value.workspaceSpaceScanning,
        workspaceSpaceScanProgress: currentScanning
          ? useAppStore.getState().workspaceSpaceScanProgress
          : value.workspaceSpaceScanProgress
      })
    })
    const offProgress = api.onProgress((progress) => {
      useAppStore.getState().applyWorkspaceSpaceProgress(progress)
    })
    void api.requestWindowState?.()
    void useAppStore.getState().hydrateWorkspaceSpaceFromCache()
    return () => {
      offState?.()
      offProgress()
    }
  }, [])

  // A scan run from this window can pause background work; the notice belongs here too.
  useEffect(() => {
    const unsubs: (() => void)[] = []
    registerBackgroundWorkerPausedIpcBridge(unsubs)
    return () => unsubs.forEach((unsub) => unsub())
  }, [])

  useEffect(() => {
    document.documentElement.style.setProperty(
      '--app-font-family',
      buildAppFontFamily(settings?.appFontFamily)
    )
  }, [settings?.appFontFamily])

  return (
    <RecoverableRenderErrorBoundary
      boundaryId="space-window.root"
      surface="app-root"
      title={t('workspaceSpace.window.errorTitle', 'Space hit an error.')}
      description={t(
        'workspaceSpace.window.errorDescription',
        'Close and reopen Space to try again.'
      )}
    >
      <TooltipProvider>
        <ConfirmationDialogProvider>
          <div className="app-layout">
            <WorkspaceSpacePage />
          </div>
          {activeModal === 'delete-worktree' ? <DeleteWorktreeDialog /> : null}
          {activeModal === 'preserved-branch-review' ? <PreservedBranchBatchReviewModal /> : null}
        </ConfirmationDialogProvider>
        <Toaster closeButton toastOptions={{ className: 'font-sans text-sm' }} />
      </TooltipProvider>
    </RecoverableRenderErrorBoundary>
  )
}

const root = document.getElementById('root')
if (!root) {
  throw new Error('Space window root not found.')
}
getOrCreateRendererRoot(root, import.meta.hot?.data).render(
  <StrictMode>
    <I18nProvider>
      <SpaceWindowRoot />
    </I18nProvider>
  </StrictMode>
)

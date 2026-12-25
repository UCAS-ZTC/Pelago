// Lazy-loaded Engineering IDE & Context Drawer slots plus compact shell error fallbacks for PelagoWorkspaceShell.
import { Suspense } from 'react'
import { AlertTriangle, RotateCw, X } from 'lucide-react'
import { lazyWithPreload, lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoContextDrawerSlotProps } from './PelagoContextDrawerSlot'
import type { PelagoIdeLayoutState, PelagoIdeLeftTab } from './pelago-ide-layout-store'

export const LazyPelagoContextDrawerSlot = lazyWithRetry(
  () =>
    import('./PelagoContextDrawerSlot').then((module) => ({
      default: module.PelagoContextDrawerSlot
    })),
  { reloadKey: 'pelago-context-drawer-slot' }
)

export const LazyPelagoIdeAgentPanel = lazyWithRetry(
  () =>
    import('./PelagoIdeAgentPanel').then((module) => ({
      default: module.PelagoIdeAgentPanel
    })),
  { reloadKey: 'pelago-ide-agent-panel' }
)

export const LazyPelagoIdeExplorerSidebar = lazyWithRetry(
  () =>
    import('./PelagoIdeExplorerSidebar').then((module) => ({
      default: module.PelagoIdeExplorerSidebar
    })),
  { reloadKey: 'pelago-ide-explorer-sidebar' }
)

export const LazyPelagoIdeWorkbenchColumn = lazyWithPreload(
  () =>
    import('./PelagoIdeWorkbenchColumn').then((module) => ({
      default: module.PelagoIdeWorkbenchColumn
    })),
  { reloadKey: 'pelago-ide-workbench-column' }
)

export function PelagoCompanyStageColumn({
  pageColumnRef,
  terminalWorkbench,
  activePage
}: {
  pageColumnRef: React.RefObject<HTMLDivElement | null>
  terminalWorkbench: React.ReactNode
  activePage: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      ref={pageColumnRef}
      data-app-page-column=""
      data-workspace-shell-content=""
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-clip"
    >
      <div data-pelago-workbench-slot="" className="contents">
        <div className="contents">{terminalWorkbench}</div>
      </div>
      {activePage}
    </div>
  )
}

export function PelagoStageWorkbenchSlot({
  mountIdeWorkbenchColumn,
  pageColumnRef,
  showCursorIdeLayout,
  showDedicatedIdeEditor,
  showWelcomeHub,
  isCompanyCodeProjectView,
  activeWorktreeId,
  ideLayout,
  terminalWorkbench,
  activePage
}: {
  mountIdeWorkbenchColumn: boolean
  pageColumnRef: React.RefObject<HTMLDivElement | null>
  showCursorIdeLayout: boolean
  showDedicatedIdeEditor: boolean
  showWelcomeHub: boolean
  isCompanyCodeProjectView: boolean
  activeWorktreeId: string | null
  ideLayout: PelagoIdeLayoutState
  terminalWorkbench: React.ReactNode
  activePage: React.ReactNode
}): React.JSX.Element {
  if (!mountIdeWorkbenchColumn) {
    return (
      <PelagoCompanyStageColumn
        pageColumnRef={pageColumnRef}
        terminalWorkbench={terminalWorkbench}
        activePage={activePage}
      />
    )
  }
  return (
    <Suspense
      fallback={
        <PelagoCompanyStageColumn
          pageColumnRef={pageColumnRef}
          terminalWorkbench={terminalWorkbench}
          activePage={activePage}
        />
      }
    >
      <LazyPelagoIdeWorkbenchColumn
        pageColumnRef={pageColumnRef}
        showCursorIdeLayout={showCursorIdeLayout}
        showDedicatedIdeEditor={showDedicatedIdeEditor}
        showWelcomeHub={showWelcomeHub}
        isCompanyCodeProjectView={isCompanyCodeProjectView}
        activeWorktreeId={activeWorktreeId}
        ideLayout={ideLayout}
        terminalWorkbench={terminalWorkbench}
        activePage={activePage}
      />
    </Suspense>
  )
}

export function PelagoIdeExplorerSlot({
  hostId,
  activeTab,
  width,
  maxWidth,
  activeWorktreeId,
  isWebClient
}: {
  hostId: string
  activeTab: PelagoIdeLeftTab
  width: number
  maxWidth: number
  activeWorktreeId: string | null
  isWebClient: boolean
}): React.JSX.Element {
  return (
    <RecoverableRenderErrorBoundary
      boundaryId="pelago.ide.explorer"
      surface="sidebar"
      compact
      resetKey={`${hostId}:${activeWorktreeId ?? 'none'}:${activeTab}`}
    >
      <Suspense fallback={null}>
        <LazyPelagoIdeExplorerSidebar
          activeTab={activeTab}
          width={width}
          maxWidth={maxWidth}
          activeWorktreeId={activeWorktreeId}
          isWebClient={isWebClient}
        />
      </Suspense>
    </RecoverableRenderErrorBoundary>
  )
}

export function PelagoIdeAgentPanelSlot({
  mountKey,
  worktreeId,
  width,
  maxWidth,
  hidden
}: {
  mountKey: string
  worktreeId: string
  width: number
  maxWidth: number
  hidden: boolean
}): React.JSX.Element {
  return (
    <RecoverableRenderErrorBoundary
      boundaryId="pelago.ide.agent-panel"
      surface="sidebar"
      compact
      resetKey={mountKey}
    >
      <Suspense fallback={null}>
        <LazyPelagoIdeAgentPanel
          key={mountKey}
          worktreeId={worktreeId}
          width={width}
          maxWidth={maxWidth}
          hidden={hidden}
        />
      </Suspense>
    </RecoverableRenderErrorBoundary>
  )
}

export function PelagoTopBarErrorFallback({
  isEngineeringMode,
  onRetry
}: {
  isEngineeringMode: boolean
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <header
      data-pelago-topbar-fallback=""
      role="alert"
      className={
        isEngineeringMode
          ? 'flex h-9.5 min-h-9.5 shrink-0 items-center justify-between gap-2 border-b border-border bg-sidebar px-3 text-xs text-muted-foreground'
          : 'flex h-11 min-h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-sidebar px-3 text-xs text-muted-foreground'
      }
    >
      <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
        <AlertTriangle className="size-3.5 shrink-0 text-destructive" aria-hidden />
        <span className="truncate">
          {t('pelago.shell.topbarFallback', 'Top bar hit a display error.')}
        </span>
      </span>
      <Button type="button" size="xs" variant="outline" onClick={onRetry}>
        <RotateCw className="size-3" aria-hidden />
        <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
      </Button>
    </header>
  )
}

export function PelagoContextDrawerErrorFallback({
  narrow = false,
  onRetry,
  onClose
}: {
  narrow?: boolean
  onRetry: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const card = (
    <aside
      data-pelago-context-drawer-fallback=""
      role="alert"
      className="flex h-full w-72 shrink-0 flex-col items-center justify-center gap-3 border-l border-border bg-sidebar px-4 py-6 text-center text-xs text-muted-foreground"
    >
      <div className="flex size-8 items-center justify-center rounded-full border border-destructive/25 bg-destructive/10 text-destructive">
        <AlertTriangle className="size-4" aria-hidden />
      </div>
      <div className="space-y-1">
        <div className="font-medium text-foreground">
          {t('pelago.shell.contextDrawerFallbackTitle', 'Context drawer hit an error.')}
        </div>
        <p className="text-3xs text-muted-foreground">
          {t(
            'pelago.shell.contextDrawerFallbackDesc',
            'Your active workspace and terminal remain running. Retry or close this drawer.'
          )}
        </p>
      </div>
      <div className="flex items-center gap-1.5">
        <Button type="button" size="xs" variant="outline" onClick={onRetry}>
          <RotateCw className="size-3" aria-hidden />
          <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
        </Button>
        <Button type="button" size="xs" variant="ghost" onClick={onClose}>
          <X className="size-3" aria-hidden />
          <span>{t('auto.components.ui.sheet.1189e9fe0a', 'Close')}</span>
        </Button>
      </div>
    </aside>
  )
  if (!narrow) {
    return card
  }
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/55">
      <div className="relative z-10 flex h-full max-w-[85vw] shadow-lg">{card}</div>
    </div>
  )
}

export function PelagoContextDrawerBoundarySlot({
  resetKey,
  narrow = false,
  onClose,
  ...drawerProps
}: PelagoContextDrawerSlotProps & { resetKey: string }): React.JSX.Element {
  return (
    <RecoverableRenderErrorBoundary
      boundaryId={narrow ? 'pelago.context-drawer.narrow' : 'pelago.context-drawer'}
      surface="sidebar"
      compact
      resetKey={resetKey}
      fallback={({ reset }) => (
        <PelagoContextDrawerErrorFallback narrow={narrow} onRetry={reset} onClose={onClose} />
      )}
    >
      <Suspense fallback={null}>
        <LazyPelagoContextDrawerSlot {...drawerProps} narrow={narrow} onClose={onClose} />
      </Suspense>
    </RecoverableRenderErrorBoundary>
  )
}

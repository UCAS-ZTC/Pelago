import { memo, Suspense, useCallback, useRef } from 'react'
import { toast } from 'sonner'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { usePelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { usePluginViewCaptureStore } from '@/store/plugins/capture/plugin-view-capture'
import {
  closeBotShareLink,
  useBotShareReceiveRequest
} from '@/components/bots/sharing/bot-share-receive-open'
import { closeHandToBot, useHandToBotRequest } from '@/components/bots/hand-to-bot/hand-to-bot-open'
import { canShowRightSidebarForState } from '@/components/right-sidebar/visibility/right-sidebar-visibility'
import { useSelectedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { pendingCreationOpensNativeChat } from '@/lib/workspace/creation/pending-worktree-creation'
import Sidebar from '../components/sidebar/index'
import { RecoverableRenderErrorBoundary } from '../components/error-boundaries/RecoverableRenderErrorBoundary'
import { FloatingTerminalToggleButton } from '../components/floating-terminal/trigger/FloatingTerminalToggleButton'
import { TerminalWorkbenchContainer } from '../components/terminal/workbench/TerminalWorkbenchContainer'
import type { VirtualizedScrollAnchor } from '../lib/list-interaction/virtualized-scrolling/useVirtualizedScrollAnchor'
import { useRailPageFocusRecovery } from './chrome/use-rail-page-focus-recovery'
import type { AppChromeLayout } from './chrome/use-app-chrome-layout'
import type { FloatingWorkspacePanelState } from '../components/floating-terminal/workspace/use-floating-workspace-panel'
import { PelagoWorkspaceShell } from '../pelago-shell/PelagoWorkspaceShell'

// Skips the shell render each workspace switch causes; its props only change on toggle.
const MemoFloatingTerminalToggleButton = memo(FloatingTerminalToggleButton)

const Landing = lazy(() => import('../components/onboarding/landing/Landing'))
const WorktreeCreationPanel = lazy(
  () => import('../components/worktree-creation/WorktreeCreationPanel')
)
const PendingNativeChatCreation = lazy(
  () => import('../components/worktree-creation/PendingNativeChatCreation')
)
const TaskPage = lazy(() => import('../components/task-page/TaskPage'))
const AutomationsPage = lazy(() => import('../components/automations/AutomationsPage'))
const Settings = lazy(() => import('../components/settings/Settings'))
const SkillsPage = lazy(() => import('../components/skills/SkillsPage'))
const ArtifactsPage = lazy(() => import('../components/artifacts/ArtifactsPage'))
const WorkspaceSpacePage = lazy(() => import('../components/workspace-space/WorkspaceSpacePage'))
const MobilePage = lazy(() => import('../components/mobile/MobilePage'))
const PluginsPage = lazy(() => import('../components/plugins/PluginsPage'))
const ZtcDashboardPage = lazy(() => import('../components/ztc-dashboard/ZtcDashboardPage'))
const PelagoAutoWelcomeMount = lazy(() =>
  import('../components/ztc-dashboard/PelagoWelcomeDialog').then((module) => ({
    default: module.PelagoAutoWelcomeMount
  }))
)
const PelagoModelConnectMount = lazy(() =>
  import('../components/ztc-dashboard/PelagoModelConnectMount').then((module) => ({
    default: module.PelagoModelConnectMount
  }))
)
const HandToBotFlow = lazy(() =>
  import('../components/bots/hand-to-bot/HandToBotFlow').then((module) => ({
    default: module.HandToBotFlow
  }))
)
const BotTemplatesDialog = lazy(() => import('../components/bots/templates/BotTemplatesDialog'))
const BotShareReceiveFlow = lazy(() =>
  import('../components/bots/sharing/BotShareReceiveFlow').then((module) => ({
    default: module.BotShareReceiveFlow
  }))
)
const GitHubInstallMount = lazy(() =>
  import('../components/bots/github/GitHubInstallMount').then((module) => ({
    default: module.GitHubInstallMount
  }))
)
const Terminal = lazy(() => import('../components/terminal/workbench/Terminal'))
const RightSidebar = lazy(() => import('../components/right-sidebar/RightSidebar'))

type WorktreeSidebarScrollRefs = {
  scrollOffsetRef: React.MutableRefObject<number>
  scrollAnchorRef: React.MutableRefObject<VirtualizedScrollAnchor>
}

function WorktreeSidebar({
  layout,
  scrollRefs
}: {
  layout: AppChromeLayout
  scrollRefs: WorktreeSidebarScrollRefs
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <RecoverableRenderErrorBoundary
      boundaryId="sidebar.worktrees"
      surface="sidebar"
      resetKey={layout.activeView}
      title={t('auto.App.1468601e7b', 'The workspace list hit an error.')}
      description={
        layout.leftTitlebarChromeLayout.shouldMount
          ? t(
              'auto.App.bdc71dddc9',
              'The active workspace remains open. Retry the list or switch views.'
            )
          : t(
              'auto.App.cba0fafda5',
              'The active page remains open. Retry the list or switch views.'
            )
      }
    >
      <Sidebar
        worktreeScrollOffsetRef={scrollRefs.scrollOffsetRef}
        worktreeScrollAnchorRef={scrollRefs.scrollAnchorRef}
      />
    </RecoverableRenderErrorBoundary>
  )
}

// A chat-bound creation shows the chat itself, usable before its worktree exists.
function PendingCreationSurface(props: {
  creationId: string
  reserveCollapsedSidebarHeaderSpace: boolean
}): React.JSX.Element {
  const opensChat = useAppStore((s) => {
    const entry = s.pendingWorktreeCreations[props.creationId]
    return entry ? pendingCreationOpensNativeChat(entry) : false
  })
  return opensChat ? <PendingNativeChatCreation {...props} /> : <WorktreeCreationPanel {...props} />
}

function BotShareReceiveMount(): React.JSX.Element | null {
  const request = useBotShareReceiveRequest()
  const handleCrash = useCallback(() => {
    window.setTimeout(() => closeBotShareLink(), 0)
  }, [])
  return request ? (
    <RecoverableRenderErrorBoundary
      boundaryId="modal.bot-share-receive"
      surface="modal"
      resetKey={request.key}
      onError={handleCrash}
      fallback={() => null}
    >
      <Suspense fallback={null}>
        <BotShareReceiveFlow key={request.key} request={request} />
      </Suspense>
    </RecoverableRenderErrorBoundary>
  ) : null
}

function BotTemplatesMount(): React.JSX.Element | null {
  const t = useTranslate()
  const open = useAppStore((s) => s.activeModal === 'bot-templates')
  const closeModal = useAppStore((s) => s.closeModal)
  const handleModalCrash = useCallback(() => {
    toast.error(
      t(
        'pelago.modal.botTemplatesCrash',
        'Could not open employee creation dialog. Please try again.'
      )
    )
    // Defer store mutation past React's commit pass so #185 nestedUpdateCount unwinds and crash reporting snapshots activeModal.
    window.setTimeout(() => {
      if (useAppStore.getState().activeModal === 'bot-templates') {
        closeModal()
      }
    }, 0)
  }, [closeModal, t])
  return open ? (
    <RecoverableRenderErrorBoundary
      boundaryId="modal.bot-templates"
      surface="modal"
      onError={handleModalCrash}
      fallback={() => null}
    >
      <Suspense fallback={null}>
        <BotTemplatesDialog />
      </Suspense>
    </RecoverableRenderErrorBoundary>
  ) : null
}

function HandToBotMount(): React.JSX.Element | null {
  const request = useHandToBotRequest()
  const handleCrash = useCallback(() => {
    window.setTimeout(() => closeHandToBot(), 0)
  }, [])
  return request ? (
    <RecoverableRenderErrorBoundary
      boundaryId="modal.hand-to-bot"
      surface="modal"
      resetKey={request.key}
      onError={handleCrash}
      fallback={() => null}
    >
      <Suspense fallback={null}>
        <HandToBotFlow key={request.key} request={request} />
      </Suspense>
    </RecoverableRenderErrorBoundary>
  ) : null
}

function ActivePage({ layout }: { layout: AppChromeLayout }): React.JSX.Element {
  const { activeView, hasActiveWorktree, activePendingCreationId, creationLayoutActive } = layout
  const workspaceTier = usePelagoWorkspaceTier()
  const suppressLandingForEngineeringShell = workspaceTier === 'pro' && !layout.zenMode
  return (
    <>
      {activeView === 'settings' ? <Settings /> : null}
      {activeView === 'skills' ? <SkillsPage /> : null}
      {activeView === 'artifacts' ? <ArtifactsPage /> : null}
      {activeView === 'tasks' ? <TaskPage /> : null}
      {activeView === 'automations' ? <AutomationsPage /> : null}
      {activeView === 'space' ? <WorkspaceSpacePage /> : null}
      {activeView === 'mobile' ? <MobilePage /> : null}
      {activeView === 'plugins' ? <PluginsPage /> : null}
      {activeView === 'ztc-dashboard' || activeView === 'activity' ? <ZtcDashboardPage /> : null}
      {activeView === 'terminal' && creationLayoutActive && activePendingCreationId ? (
        <PendingCreationSurface
          creationId={activePendingCreationId}
          reserveCollapsedSidebarHeaderSpace={layout.leftTitlebarChromeLayout.isFloating}
        />
      ) : null}
      {activeView === 'terminal' &&
      !hasActiveWorktree &&
      !creationLayoutActive &&
      !suppressLandingForEngineeringShell ? (
        <Landing />
      ) : null}
    </>
  )
}

export function AppWorkspaceShell(props: {
  layout: AppChromeLayout
  floatingWorkspace: FloatingWorkspacePanelState
}): React.JSX.Element {
  const t = useTranslate()
  const { layout, floatingWorkspace } = props
  const pageColumnRef = useRef<HTMLDivElement | null>(null)
  useRailPageFocusRecovery(pageColumnRef)
  // Keep scroll memory above sidebar view remounts to preserve list position.
  const scrollOffsetRef = useRef(0)
  const scrollAnchorRef = useRef<VirtualizedScrollAnchor>(null)
  const sidebarScrollRefs = { scrollOffsetRef, scrollAnchorRef }
  const { setOpenWithFocus } = floatingWorkspace
  // `orca plugin shot` captures the right sidebar, which the parked launcher floats over.
  const capturingPluginShot = usePluginViewCaptureStore((s) => s.capturing)
  const toggleFloatingWorkspace = useCallback(
    () => setOpenWithFocus((open) => !open),
    [setOpenWithFocus]
  )

  const terminalWorkbenchNode = layout.shouldMountTerminalWorkbench ? (
    <TerminalWorkbenchContainer isVisible={layout.terminalWorkbenchVisible}>
      <Suspense fallback={null}>
        <RecoverableRenderErrorBoundary
          boundaryId="terminal.workbench"
          surface="terminal-workbench"
          resetKey="terminal"
          title={t('auto.App.5a9519aef0', 'The workspace workbench hit an error.')}
          description={t(
            'auto.App.98d4ea2823',
            'Terminal, browser, or editor rendering failed in this workspace. Retry to remount it.'
          )}
        >
          <Terminal />
        </RecoverableRenderErrorBoundary>
      </Suspense>
    </TerminalWorkbenchContainer>
  ) : null

  const floatingToggleNode =
    floatingWorkspace.showToggleButton && !capturingPluginShot ? (
      <MemoFloatingTerminalToggleButton
        open={floatingWorkspace.open}
        onToggle={toggleFloatingWorkspace}
      />
    ) : null

  const rightSidebarWidth = useAppStore((s) => s.rightSidebarWidth)
  const ztcDashboardSection = useAppStore((s) => s.ztcDashboardSection)
  const ztcSharedHubTab = useAppStore((s) => s.ztcSharedHubTab)
  const ztcIntegrationsSubTab = useAppStore((s) => s.ztcIntegrationsSubTab)
  const selectedPelagoHostId = useSelectedPelagoHostId()
  const pageResetKey =
    layout.activeView === 'ztc-dashboard'
      ? `${layout.activeView}:${ztcDashboardSection}:${ztcSharedHubTab}:${ztcIntegrationsSubTab}:${selectedPelagoHostId}`
      : layout.activeView === 'terminal'
        ? `${layout.activeView}:${layout.creationLayoutActive}:${layout.activePendingCreationId ?? ''}`
        : layout.activeView
  const rightSidebarFallback = layout.rightSidebarOpen ? (
    <div
      aria-hidden="true"
      className="shrink-0 border-l border-border bg-sidebar"
      style={{ width: rightSidebarWidth }}
    />
  ) : null

  const showRightSidebar =
    layout.showRightSidebarControls ||
    canShowRightSidebarForState({
      activeView: layout.activeView,
      hasActiveWorktree: layout.hasActiveWorktree,
      creationLayoutActive: layout.creationLayoutActive,
      rightSidebarOpen: layout.rightSidebarOpen,
      rightSidebarTab: layout.rightSidebarTab
    })

  const rightSidebarNode = showRightSidebar ? (
    <RecoverableRenderErrorBoundary
      boundaryId="right-sidebar"
      surface="right-sidebar"
      resetKey={
        layout.rightSidebarTab === 'explorer'
          ? `${layout.rightSidebarTab}:${layout.rightSidebarExplorerView}`
          : layout.rightSidebarTab
      }
      title={t('auto.App.ed6b168d00', 'The right sidebar hit an error.')}
      description={t(
        'auto.App.8d1e160ed1',
        'Retry the sidebar or switch tabs to reload this surface.'
      )}
    >
      <Suspense fallback={rightSidebarFallback}>
        <RightSidebar />
      </Suspense>
    </RecoverableRenderErrorBoundary>
  ) : null

  const activePageNode = (
    <>
      <Suspense fallback={null}>
        <RecoverableRenderErrorBoundary
          boundaryId={`page.${layout.activeView}`}
          surface="page"
          resetKey={pageResetKey}
          title={t('auto.App.b7a714db1e', 'This page hit an error.')}
          description={t(
            'auto.App.03a14f6b5b',
            'Retry the page or navigate to another Pelago surface.'
          )}
        >
          {layout.activeView !== 'terminal' ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <ActivePage layout={layout} />
            </div>
          ) : (
            <ActivePage layout={layout} />
          )}
        </RecoverableRenderErrorBoundary>
      </Suspense>
      <BotShareReceiveMount />
      <BotTemplatesMount />
      <HandToBotMount />
      <RecoverableRenderErrorBoundary
        boundaryId="modal.github-install"
        surface="modal"
        fallback={() => null}
      >
        <Suspense fallback={null}>
          <GitHubInstallMount />
        </Suspense>
      </RecoverableRenderErrorBoundary>
      <RecoverableRenderErrorBoundary
        boundaryId="modal.pelago-welcome"
        surface="modal"
        fallback={() => null}
      >
        <Suspense fallback={null}>
          <PelagoAutoWelcomeMount />
        </Suspense>
      </RecoverableRenderErrorBoundary>
      <RecoverableRenderErrorBoundary
        boundaryId="modal.pelago-model-connect"
        surface="modal"
        fallback={() => null}
      >
        <Suspense fallback={null}>
          <PelagoModelConnectMount />
        </Suspense>
      </RecoverableRenderErrorBoundary>
    </>
  )

  return (
    // Avoid active-worktree reset keys that remount whole surfaces during wake.
    <RecoverableRenderErrorBoundary
      boundaryId="app.workspace-shell"
      surface="workspace-shell"
      resetKey={pageResetKey}
      title={t('auto.App.df1d56bf87', 'The workspace shell hit an error.')}
      description={t(
        'auto.App.8504ddf267',
        'The app is still running. Retry the shell or use the menu to report the crash details.'
      )}
    >
      <PelagoWorkspaceShell
        layout={layout}
        pageColumnRef={pageColumnRef}
        worktreeSidebar={<WorktreeSidebar layout={layout} scrollRefs={sidebarScrollRefs} />}
        terminalWorkbench={terminalWorkbenchNode}
        activePage={activePageNode}
        floatingToggle={floatingToggleNode}
        rightSidebar={rightSidebarNode}
      />
    </RecoverableRenderErrorBoundary>
  )
}

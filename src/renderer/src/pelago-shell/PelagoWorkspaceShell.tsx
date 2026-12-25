// Pelago v0.0.7 native Executive Atelier shell framing always-mounted TerminalWorkbenchContainer & active pages in an inset floating stage.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { usePelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import type { AppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { PelagoRailAttentionPublisher } from '@/components/app-rail/use-pelago-rail-attention'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { PelagoNarrowIdeSheets, PelagoNarrowSidebarDrawer, PelagoShellDialogs } from './PelagoNarrowOverlays'
import { PelagoPrimarySidebarSlot } from './PelagoPrimarySidebarSlot'
import {
  PelagoContextDrawerBoundarySlot,
  PelagoIdeAgentPanelSlot,
  PelagoIdeExplorerSlot,
  PelagoStageWorkbenchSlot,
  PelagoTopBarErrorFallback
} from './PelagoShellLazySlots'
import { PelagoDesktopRightSidebarSlot, PelagoProjectsTreeSlots } from './PelagoShellSideSlots'
import { setPelagoIdeDedicatedEditorWorktree, usePelagoIdeKeepAliveTarget, usePelagoIdeLayout } from './pelago-ide-layout-store'
import { resolvePelagoIdeAgentPanelMount } from './pelago-ide-editor-continuity'
import { usePelagoIdeWidthBudget, usePelagoShellChromeActions } from './pelago-ide-pane-budget'
import { computePelagoBaseVisibility, computePelagoStageMetrics } from './pelago-ide-shell-visibility'
import { recordActiveRecentWorkspaceFromStore } from './pelago-recent-workspaces'
import { usePelagoStatusBarRendered } from './PelagoStatusBarHost'
import { usePelagoShellStatusBarLayout } from './pelago-sidebar-dock-slot'
import {
  useActiveWorktreeHasVisibleBrowserPane, useCompanySidebarTreeAutoCollapse, useNarrowShellDrawers,
  useNarrowShellEscape, useNarrowShellViewport, useSyncFitPanesOnGeometryChange, useWideDrawerViewport
} from './pelago-stage-geometry'
import {
  PelagoCompanyDeskMountedContext, PelagoHostOrgContext, PelagoTopBarMountedContext,
  PelagoTopBarSlotsContext, usePelagoTopBarSlotState
} from './pelago-topbar-context'
import { PelagoTopBar } from './PelagoTopBar'
import { setPelagoDrawerOverride, usePelagoDrawerOverride, usePelagoSidebarMode, usePelagoStatusBarStyle } from './pelago-atelier-preferences'
import { markPelagoWhatsNewSeen, setPelagoProjectsTreeOpen, usePelagoAppVersion, usePelagoProjectsTreeOpen, usePelagoWhatsNewSeenVersion } from './pelago-shell-preferences'
import { usePelagoShellContext } from './use-pelago-shell-context'

export function PelagoWorkspaceShell({
  layout,
  pageColumnRef,
  worktreeSidebar,
  terminalWorkbench,
  activePage,
  floatingToggle,
  rightSidebar
}: {
  layout: AppChromeLayout
  pageColumnRef: React.RefObject<HTMLDivElement | null>
  worktreeSidebar: React.ReactNode
  terminalWorkbench: React.ReactNode
  activePage: React.ReactNode
  floatingToggle: React.ReactNode
  rightSidebar: React.ReactNode
}): React.JSX.Element {
  const narrowMode = useNarrowShellViewport()
  const wideDrawerViewport = useWideDrawerViewport()
  const sidebarMode = usePelagoSidebarMode()
  const autoCollapsedForTreeRef = useRef(false)
  const projectsTreeOpen = usePelagoProjectsTreeOpen()
  const drawerOverride = usePelagoDrawerOverride()
  const desktopContextDrawerOpen =
    drawerOverride === 'open' ? true : drawerOverride === 'closed' ? false : wideDrawerViewport
  const appVersion = usePelagoAppVersion()
  const whatsNewSeen = usePelagoWhatsNewSeenVersion()
  const [whatsNewOpen, setWhatsNewOpen] = useState(false)
  const [feedbackOpen, setFeedbackOpen] = useState(false)

  const statusBarRendered = usePelagoStatusBarRendered()
  const statusBarStyle = usePelagoStatusBarStyle()
  const workspaceTier = usePelagoWorkspaceTier()
  const isEngineeringMode = workspaceTier === 'pro'
  const ideLayout = usePelagoIdeLayout()
  const isWebClient = isPairedWebClientWindow()
  const shell = usePelagoShellContext(layout.activeView)
  const { activeBot, activeGroup, activeWorktreeId, activeHost, hosts, hostOptions } = shell
  const showWhatsNewPill = !layout.zenMode && whatsNewSeen !== appVersion
  const topBar = usePelagoTopBarSlotState({
    zenMode: layout.zenMode,
    activeView: layout.activeView,
    multiHost: hostOptions.length > 1,
    showWhatsNewPill,
    isEngineeringMode
  })
  const topBarSlots = topBar.slots
  const activeEntityKey = `${layout.activeView}|${activeBot?.hostId ?? ''}:${activeBot?.id ?? ''}|${activeGroup?.hostId ?? ''}:${activeGroup?.id ?? ''}`
  const drawers = useNarrowShellDrawers({
    narrowMode,
    zenMode: layout.zenMode,
    activeEntityKey,
    activeWorktreeId
  })
  const { drawerOpen, setDrawerOpen, narrowContextDrawerOpen, setNarrowContextDrawerOpen } = drawers
  const closeAllNarrowDrawers = drawers.closeAllNarrowDrawers
  const contextDrawerOpen = narrowMode ? narrowContextDrawerOpen : desktopContextDrawerOpen
  const hasVisibleBrowserPane = useActiveWorktreeHasVisibleBrowserPane(
    activeWorktreeId,
    layout.terminalWorkbenchVisible
  )

  const hasBotOrGroup = activeBot !== null || activeGroup !== null
  const keepAliveTarget = usePelagoIdeKeepAliveTarget()
  const showVaultRightSidebar = layout.rightSidebarOpen && layout.rightSidebarTab === 'vault'
  const vaultRightSidebarReservePx = useAppStore((s) =>
    s.rightSidebarOpen && s.rightSidebarTab === 'vault'
      ? s.rightSidebarWidth + (s.activityBarPosition === 'side' ? 40 : 0)
      : 0
  )
  const vis = computePelagoBaseVisibility({
    layout,
    isEngineeringMode,
    narrowMode,
    projectsTreeOpen,
    hasContextEntity: hasBotOrGroup,
    contextDrawerOpen,
    activeWorktreeId,
    hasBotOrGroup,
    showVaultRightSidebar,
    sidebarMode
  })
  const ideWidths = usePelagoIdeWidthBudget(
    ideLayout,
    vis.showCursorIdeLayout && !narrowMode,
    showVaultRightSidebar && !narrowMode ? vaultRightSidebarReservePx : 0
  )
  const {
    narrowIdeSheet,
    setNarrowIdeSheet,
    handleManualSidebarMode,
    handleToggleSidebar,
    handleToggleNarrowIdeSheet,
    handleToggleContextDrawer,
    handleToggleProjectsTree,
    handleNarrowEscape
  } = usePelagoShellChromeActions({
    narrowMode, zenMode: layout.zenMode, wideDrawerViewport, isEngineeringMode, sidebarMode,
    desktopContextDrawerOpen, showCursorIdeChrome: vis.showCursorIdeChrome, drawerOpen,
    narrowContextDrawerOpen, autoCollapsedForTreeRef, setDrawerOpen, setNarrowContextDrawerOpen
  })
  const agentPanelMount = resolvePelagoIdeAgentPanelMount({
    narrowMode, showCursorIdeLayout: vis.showCursorIdeLayout, rightAgentOpen: ideLayout.rightAgentOpen,
    activeWorktreeId, activeHostId: activeHost.hostId, keepAliveTarget
  })
  const mountIdeWorkbenchColumn =
    vis.showCursorIdeLayout ||
    vis.showDedicatedIdeEditor ||
    vis.showWelcomeHub ||
    keepAliveTarget !== null

  useLayoutEffect(() => {
    setPelagoIdeDedicatedEditorWorktree(
      vis.showDedicatedIdeEditor ? activeWorktreeId : null,
      vis.isEngineeringCodeView,
      vis.showDedicatedIdeEditor ? activeHost.hostId : null
    )
    return () => setPelagoIdeDedicatedEditorWorktree(null, false)
  }, [activeHost.hostId, activeWorktreeId, vis.isEngineeringCodeView, vis.showDedicatedIdeEditor])

  useEffect(() => {
    if (activeWorktreeId && !hasBotOrGroup) {
      recordActiveRecentWorkspaceFromStore(activeWorktreeId, activeHost.hostId)
    }
  }, [activeHost.hostId, activeWorktreeId, hasBotOrGroup])

  useNarrowShellEscape({
    enabled:
      narrowMode &&
      (drawerOpen || vis.showNarrowProjectsTree || vis.showContextDrawer || narrowIdeSheet !== null),
    onEscape: () =>
      handleNarrowEscape({
        showContextDrawer: vis.showContextDrawer,
        drawerOpen,
        showNarrowProjectsTree: vis.showNarrowProjectsTree
      })
  })

  const { isSidebarDocked, showFloatingBar, barKey } = usePelagoShellStatusBarLayout({
    statusBarRendered,
    workspaceTier,
    statusBarStyle,
    showDesktopSidebar: vis.showDesktopSidebar,
    sidebarMode
  })
  const { isFramedStage, needsLeftStageMargin, siblingReservePx, rightSidebarMaxWidth, fitGeometryKey } =
    computePelagoStageMetrics({
      visibility: vis,
      layout,
      isEngineeringMode,
      narrowMode,
      sidebarMode,
      ideLayout,
      ideLeftWidth: ideWidths.leftWidth,
      hasAgentPanelMounted: agentPanelMount !== null,
      barKey
    })
  useSyncFitPanesOnGeometryChange(fitGeometryKey, layout.terminalWorkbenchVisible)
  useCompanySidebarTreeAutoCollapse({
    isEngineeringMode,
    showInlineProjectsTree: vis.showInlineProjectsTree,
    sidebarMode,
    autoCollapsedForTreeRef
  })

  const handleOpenWhatsNew = () => {
    markPelagoWhatsNewSeen(appVersion)
    setWhatsNewOpen(true)
  }

  const renderSidebar = (inDrawer: boolean) => (
    <RecoverableRenderErrorBoundary
      boundaryId={inDrawer ? 'pelago.company-sidebar.narrow' : 'pelago.company-sidebar'}
      surface="sidebar"
      compact
      resetKey={`${activeHost.hostId}:${isEngineeringMode ? 'pro' : 'simple'}`}
    >
      <PelagoPrimarySidebarSlot
        inDrawer={inDrawer} isEngineeringMode={isEngineeringMode} isWebClient={isWebClient}
        layout={layout} sidebarMode={sidebarMode} projectsTreeOpen={projectsTreeOpen}
        appVersion={appVersion} statusBarRendered={statusBarRendered} hostId={activeHost.hostId}
        bots={shell.hostBots} groups={shell.hostGroups} departments={shell.primaryDepartments}
        deptNameById={shell.deptNameById} activeBot={activeBot} activeGroup={activeGroup}
        onAfterNavigate={inDrawer ? closeAllNarrowDrawers : undefined}
        onChangeMode={inDrawer ? undefined : handleManualSidebarMode}
        onToggleProjectsTree={handleToggleProjectsTree}
        onOpenWhatsNew={handleOpenWhatsNew} onOpenFeedback={() => setFeedbackOpen(true)}
      />
    </RecoverableRenderErrorBoundary>
  )

  const contextDrawerProps = {
    activeBot, activeGroup, activeGroupRoom: shell.activeGroupRoom,
    sameHostBots: shell.activeEntitySameHostBots, departments: shell.activeEntityDepartments,
    groupMetaList: shell.activeEntityGroupMeta, groupMetaLoaded: shell.activeEntityOrgLoaded, hostLabel: shell.activeEntityHostLabel,
    worktreeId: activeWorktreeId, botTarget: shell.activeBotTarget
  }
  const onSelectHost = (id: string) => {
    const matched = hosts.find((entry) => entry.hostId === id)
    if (matched) { shell.setSelectedHostId(matched.hostId) }
  }
  const onCloseDesktopDrawer = () => setPelagoDrawerOverride(wideDrawerViewport ? 'closed' : 'auto')

  return (
    <PelagoCompanyDeskMountedContext.Provider value={true}>
      <PelagoTopBarMountedContext.Provider value={!layout.zenMode}>
        <PelagoTopBarSlotsContext.Provider value={topBarSlots}>
          <PelagoHostOrgContext.Provider value={shell.orgContextValue}>
            <PelagoRailAttentionPublisher />
            <div
              data-pelago-shell="company-desk"
              data-pelago-tier={workspaceTier}
              data-pelago-has-topbar={!layout.zenMode ? '' : undefined}
              data-pelago-floating-bar={showFloatingBar ? '' : undefined}
              data-pelago-web-client={isWebClient ? '' : undefined}
              className="relative flex min-h-0 flex-1 flex-row overflow-hidden bg-sidebar"
              style={layout.leftSidebarStyle}
            >
              {vis.showDesktopSidebar ? renderSidebar(false) : null}

              {narrowMode && drawerOpen && !layout.zenMode ? (
                <PelagoNarrowSidebarDrawer onClose={() => setDrawerOpen(false)}>
                  {renderSidebar(true)}
                </PelagoNarrowSidebarDrawer>
              ) : null}

              <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                {!layout.zenMode ? (
                  <RecoverableRenderErrorBoundary
                    boundaryId="pelago.topbar"
                    surface="workspace-shell"
                    compact
                    resetKey={`${activeHost.hostId}:${layout.activeView}:${isEngineeringMode ? 'pro' : 'simple'}`}
                    fallback={({ reset }) => (
                      <PelagoTopBarErrorFallback
                        isEngineeringMode={isEngineeringMode}
                        onRetry={reset}
                      />
                    )}
                  >
                    <PelagoTopBar
                      layout={layout} isEngineeringMode={isEngineeringMode}
                      sidebarVisible={vis.showDesktopSidebar}
                      sidebarInRailMode={vis.showDesktopSidebar && sidebarMode === 'rail'}
                      narrowMode={narrowMode} isWebClient={isWebClient}
                      activeWorktreeId={activeWorktreeId} activeBot={activeBot}
                      activeGroup={activeGroup} activeGroupRoom={shell.activeGroupRoom}
                      activeGroupThreadId={shell.activeGroupThreadId}
                      contextDrawerOpen={contextDrawerOpen}
                      onToggleContextDrawer={handleToggleContextDrawer}
                      activeHostId={activeHost.hostId} hostOptions={hostOptions}
                      appVersion={appVersion} showWhatsNewPill={showWhatsNewPill}
                      onSelectHost={onSelectHost} onToggleSidebar={handleToggleSidebar}
                      onToggleProjectsTree={handleToggleProjectsTree}
                      narrowIdeSheet={narrowIdeSheet}
                      onToggleNarrowIdeSheet={handleToggleNarrowIdeSheet}
                      onOpenWhatsNew={handleOpenWhatsNew}
                      onDismissWhatsNew={() => markPelagoWhatsNewSeen(appVersion)}
                      budget={topBar.budget} onHeaderRef={topBar.onHeaderRef}
                      onStartSlotRef={topBar.onStartSlotRef} onEndSlotRef={topBar.onEndSlotRef}
                    />
                  </RecoverableRenderErrorBoundary>
                ) : null}

                <div className="relative flex min-h-0 flex-1 flex-row overflow-hidden">
                  {vis.showCursorIdeLayout && !narrowMode && ideLayout.leftOpen ? (
                    <PelagoIdeExplorerSlot
                      hostId={activeHost.hostId}
                      activeTab={ideLayout.leftTab}
                      width={ideWidths.leftWidth}
                      maxWidth={ideWidths.maxLeftWidth}
                      activeWorktreeId={activeWorktreeId}
                      isWebClient={isWebClient}
                    />
                  ) : null}

                  <PelagoProjectsTreeSlots
                    showInline={vis.showInlineProjectsTree}
                    showNarrow={vis.showNarrowProjectsTree}
                    showDesktopSidebar={vis.showDesktopSidebar}
                    onCloseNarrow={() => setPelagoProjectsTreeOpen(false)}
                  >
                    {worktreeSidebar}
                  </PelagoProjectsTreeSlots>

                  <div
                    data-pelago-stage=""
                    data-pelago-framed-stage={isFramedStage ? 'true' : undefined}
                    data-pelago-stage-square={
                      hasVisibleBrowserPane || isEngineeringMode ? '' : undefined
                    }
                    className={cn(
                      'relative flex min-h-0 min-w-0 flex-1 flex-row overflow-clip bg-background',
                      isFramedStage &&
                        cn(
                          'sm:mr-2 sm:border sm:border-border sm:shadow-xs',
                          !statusBarRendered || showFloatingBar || isSidebarDocked
                            ? 'sm:mb-2'
                            : 'sm:mb-1.5',
                          !hasVisibleBrowserPane && 'sm:rounded-xl'
                        ),
                      !isEngineeringMode && needsLeftStageMargin && 'sm:ml-2'
                    )}
                  >
                    <PelagoStageWorkbenchSlot
                      mountIdeWorkbenchColumn={mountIdeWorkbenchColumn}
                      pageColumnRef={pageColumnRef}
                      showCursorIdeLayout={vis.showCursorIdeLayout}
                      showDedicatedIdeEditor={vis.showDedicatedIdeEditor}
                      showWelcomeHub={vis.showWelcomeHub}
                      isCompanyCodeProjectView={!isEngineeringMode && vis.isCodeProjectView}
                      activeWorktreeId={activeWorktreeId}
                      ideLayout={ideLayout}
                      terminalWorkbench={terminalWorkbench}
                      activePage={activePage}
                    />

                    {isEngineeringMode ? null : floatingToggle}
                    {vis.showInlineContextDrawer ? (
                      <PelagoContextDrawerBoundarySlot
                        {...contextDrawerProps}
                        resetKey={activeEntityKey}
                        onClose={onCloseDesktopDrawer}
                      />
                    ) : null}
                  </div>

                  {agentPanelMount ? (
                    <PelagoIdeAgentPanelSlot
                      mountKey={agentPanelMount.key}
                      worktreeId={agentPanelMount.worktreeId}
                      width={ideWidths.rightWidth}
                      maxWidth={ideWidths.maxRightWidth}
                      hidden={agentPanelMount.hidden}
                    />
                  ) : null}

                  {narrowMode && narrowIdeSheet !== null ? (
                    <PelagoNarrowIdeSheets
                      showCursorIdeChrome={vis.showCursorIdeChrome}
                      showCursorIdeLayout={vis.showCursorIdeLayout}
                      narrowMode={narrowMode}
                      narrowIdeSheet={narrowIdeSheet}
                      leftTab={ideLayout.leftTab}
                      hostId={activeHost.hostId}
                      activeWorktreeId={activeWorktreeId}
                      isWebClient={isWebClient}
                      onClose={() => setNarrowIdeSheet(null)}
                    />
                  ) : null}

                  {vis.showContextDrawer && narrowMode ? (
                    <PelagoContextDrawerBoundarySlot
                      {...contextDrawerProps}
                      resetKey={activeEntityKey}
                      narrow
                      onClose={() => setNarrowContextDrawerOpen(false)}
                    />
                  ) : null}
                  {vis.showDesktopRightSidebar && rightSidebar ? (
                    <PelagoDesktopRightSidebarSlot maxWidth={rightSidebarMaxWidth} siblingReservePx={siblingReservePx}>
                      {rightSidebar}
                    </PelagoDesktopRightSidebarSlot>
                  ) : null}
                </div>
              </div>

              <PelagoShellDialogs
                appVersion={appVersion}
                whatsNewOpen={whatsNewOpen}
                feedbackOpen={feedbackOpen}
                onWhatsNewOpenChange={setWhatsNewOpen}
                onFeedbackOpenChange={setFeedbackOpen}
              />
            </div>
          </PelagoHostOrgContext.Provider>
        </PelagoTopBarSlotsContext.Provider>
      </PelagoTopBarMountedContext.Provider>
    </PelagoCompanyDeskMountedContext.Provider>
  )
}

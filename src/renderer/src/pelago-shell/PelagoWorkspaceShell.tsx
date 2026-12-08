// Pelago v0.0.7 native Executive Atelier shell framing always-mounted TerminalWorkbenchContainer & active pages in an inset floating stage.
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { usePelagoExperienceMode } from '@/app-shell/appearance/pelago-experience-mode-store'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import type { AppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { usePelagoRailAttention } from '@/components/app-rail/use-pelago-rail-attention'
import { SYNC_FIT_PANES_EVENT } from '@/constants/terminal'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { PelagoCompanySidebar } from './PelagoCompanySidebar'
import { PelagoContextDrawerSlot } from './PelagoContextDrawerSlot'
import { usePelagoStatusBarRendered } from './PelagoStatusBarHost'
import {
  useActiveWorktreeHasVisibleBrowserPane,
  useNarrowShellDrawers,
  useNarrowShellEscape,
  useNarrowShellViewport,
  useWideDrawerViewport
} from './pelago-stage-geometry'
import {
  PelagoCompanyDeskMountedContext,
  PelagoHostOrgContext,
  PelagoTopBarMountedContext,
  PelagoTopBarSlotsContext,
  usePelagoTopBarSlotState
} from './pelago-topbar-context'
import { PelagoTopBar } from './PelagoTopBar'
import { PelagoWhatsNewSheet } from './PelagoWhatsNewSheet'
import {
  setPelagoDrawerOverride,
  setPelagoSidebarMode,
  usePelagoDrawerOverride,
  usePelagoSidebarMode,
  usePelagoStatusBarStyle,
  type PelagoSidebarMode
} from './pelago-atelier-preferences'
import {
  markPelagoWhatsNewSeen,
  OPEN_PELAGO_WHATS_NEW_EVENT,
  setPelagoProjectsTreeOpen,
  usePelagoAppVersion,
  usePelagoProjectsTreeOpen,
  usePelagoWhatsNewSeenVersion
} from './pelago-shell-preferences'
import { usePelagoShellContext } from './use-pelago-shell-context'

const SidebarFeedbackDialog = lazyWithRetry(() =>
  import('@/components/sidebar/sidebar-feedback/SidebarFeedbackDialog').then((mod) => ({
    default: mod.SidebarFeedbackDialog
  }))
)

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
  const t = useTranslate()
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
  const experienceMode = usePelagoExperienceMode()
  usePelagoRailAttention()
  const isWebClient = isPairedWebClientWindow()
  const shell = usePelagoShellContext(layout.activeView)
  const { activeBot, activeGroup, activeWorktreeId, activeHost, hosts, hostOptions } = shell
  const showWhatsNewPill = !layout.zenMode && whatsNewSeen !== appVersion
  const topBar = usePelagoTopBarSlotState({
    zenMode: layout.zenMode,
    activeView: layout.activeView,
    multiHost: hostOptions.length > 1,
    showWhatsNewPill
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

  useEffect(() => {
    const onOpen = () => {
      markPelagoWhatsNewSeen(appVersion)
      setWhatsNewOpen(true)
    }
    window.addEventListener(OPEN_PELAGO_WHATS_NEW_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_PELAGO_WHATS_NEW_EVENT, onOpen)
  }, [appVersion])

  const hasContextEntity = activeBot !== null || activeGroup !== null
  const showContextDrawer = !layout.zenMode && hasContextEntity && contextDrawerOpen

  const showProjectsTree =
    !layout.zenMode &&
    layout.activeView === 'terminal' &&
    activeBot === null &&
    activeGroup === null &&
    projectsTreeOpen &&
    layout.sidebarOpen
  const showNarrowProjectsTree = showProjectsTree && narrowMode
  const showInlineProjectsTree = showProjectsTree && !narrowMode
  const showInlineContextDrawer = showContextDrawer && !narrowMode
  const showDesktopRightSidebar = activeBot === null && activeGroup === null && !narrowMode

  useNarrowShellEscape({
    enabled: narrowMode && (drawerOpen || showNarrowProjectsTree || showContextDrawer),
    onEscape: () => {
      if (showContextDrawer) {
        setNarrowContextDrawerOpen(false)
      } else if (drawerOpen) {
        setDrawerOpen(false)
      } else if (showNarrowProjectsTree) {
        setPelagoProjectsTreeOpen(false)
      }
    }
  })

  const showDesktopSidebar = !layout.zenMode && !narrowMode && sidebarMode !== 'hidden'

  const barKey = statusBarRendered ? (experienceMode === 'simple' ? statusBarStyle : 'bar') : 'none'
  const fitGeometryKey = `${showDesktopSidebar ? sidebarMode : 'hidden'}|${showInlineProjectsTree}|${showInlineContextDrawer}|${showDesktopRightSidebar}|${layout.zenMode}|${barKey}`
  const prevFitGeometryKeyRef = useRef(fitGeometryKey)
  useLayoutEffect(() => {
    if (prevFitGeometryKeyRef.current === fitGeometryKey) {
      return
    }
    prevFitGeometryKeyRef.current = fitGeometryKey
    if (layout.terminalWorkbenchVisible) {
      window.dispatchEvent(new CustomEvent(SYNC_FIT_PANES_EVENT))
    }
  }, [fitGeometryKey, layout.terminalWorkbenchVisible])

  const prevInlineTreeRef = useRef(showInlineProjectsTree)
  useEffect(() => {
    const wasOpen = prevInlineTreeRef.current
    prevInlineTreeRef.current = showInlineProjectsTree
    if (!wasOpen && showInlineProjectsTree && sidebarMode === 'expanded') {
      autoCollapsedForTreeRef.current = true
      setPelagoSidebarMode('rail')
    } else if (wasOpen && !showInlineProjectsTree && autoCollapsedForTreeRef.current) {
      autoCollapsedForTreeRef.current = false
      if (sidebarMode === 'rail') {
        setPelagoSidebarMode('expanded')
      }
    }
  }, [showInlineProjectsTree, sidebarMode])

  const handleManualSidebarMode = (next: PelagoSidebarMode) => {
    autoCollapsedForTreeRef.current = false
    setPelagoSidebarMode(next)
  }

  const handleToggleSidebar = () => {
    if (narrowMode) {
      setDrawerOpen((prev) => !prev)
      return
    }
    autoCollapsedForTreeRef.current = false
    setPelagoSidebarMode(sidebarMode === 'expanded' ? 'rail' : 'expanded')
  }

  const handleToggleContextDrawer = () => {
    if (narrowMode) {
      setNarrowContextDrawerOpen((prev) => !prev)
      return
    }
    const nextOpen = !desktopContextDrawerOpen
    setPelagoDrawerOverride(nextOpen === wideDrawerViewport ? 'auto' : nextOpen ? 'open' : 'closed')
  }

  const handleCloseDesktopContextDrawer = () => {
    setPelagoDrawerOverride(wideDrawerViewport ? 'closed' : 'auto')
  }

  const handleToggleProjectsTree = (next: boolean) => {
    if (!narrowMode) {
      if (next && sidebarMode === 'expanded') {
        autoCollapsedForTreeRef.current = true
        setPelagoSidebarMode('rail')
      } else if (!next && autoCollapsedForTreeRef.current && sidebarMode === 'rail') {
        autoCollapsedForTreeRef.current = false
        setPelagoSidebarMode('expanded')
      }
    }
    setPelagoProjectsTreeOpen(next)
  }

  const handleOpenWhatsNew = () => {
    markPelagoWhatsNewSeen(appVersion)
    setWhatsNewOpen(true)
  }

  const renderSidebar = (inDrawer: boolean) => (
    <PelagoCompanySidebar
      hostId={activeHost.hostId}
      bots={shell.hostBots}
      groups={shell.hostGroups}
      deptNameById={shell.deptNameById}
      activeBotId={activeBot && activeBot.hostId === activeHost.hostId ? activeBot.id : null}
      activeGroupId={
        activeGroup && activeGroup.hostId === activeHost.hostId ? activeGroup.id : null
      }
      appVersion={appVersion}
      statusBarRendered={statusBarRendered}
      mode={inDrawer ? 'expanded' : sidebarMode === 'rail' ? 'rail' : 'expanded'}
      isFullScreen={layout.isFullScreen}
      inDrawer={inDrawer}
      isWebClient={isWebClient}
      onAfterNavigate={inDrawer ? closeAllNarrowDrawers : undefined}
      onChangeMode={inDrawer ? undefined : handleManualSidebarMode}
      onOpenWhatsNew={handleOpenWhatsNew}
      onOpenFeedback={() => setFeedbackOpen(true)}
    />
  )

  const showFloatingBar =
    statusBarRendered && experienceMode === 'simple' && statusBarStyle === 'floating'
  const contextDrawerProps = {
    activeBot,
    activeGroup,
    activeGroupRoom: shell.activeGroupRoom,
    sameHostBots: shell.activeEntitySameHostBots,
    departments: shell.activeEntityDepartments,
    groupMetaList: shell.activeEntityGroupMeta,
    hostLabel: shell.activeEntityHostLabel,
    worktreeId: activeWorktreeId,
    botTarget: shell.activeBotTarget
  }
  const needsLeftStageMargin = !layout.zenMode && !showDesktopSidebar && !showInlineProjectsTree
  const rightSidebarMaxWidth = showInlineProjectsTree
    ? `max(220px, calc(100% - ${320 + layout.sidebarWidth + 8}px))`
    : 'max(220px, calc(100% - 320px))'

  return (
    <PelagoCompanyDeskMountedContext.Provider value={true}>
      <PelagoTopBarMountedContext.Provider value={!layout.zenMode}>
        <PelagoTopBarSlotsContext.Provider value={topBarSlots}>
          <PelagoHostOrgContext.Provider value={shell.orgContextValue}>
            <div
              data-pelago-shell="company-desk"
              data-pelago-has-topbar={!layout.zenMode ? '' : undefined}
              data-pelago-floating-bar={showFloatingBar ? '' : undefined}
              data-pelago-web-client={isWebClient ? '' : undefined}
              className="relative flex min-h-0 flex-1 flex-row overflow-hidden bg-sidebar"
            >
              {showDesktopSidebar ? renderSidebar(false) : null}

              {narrowMode && drawerOpen && !layout.zenMode ? (
                <div className="fixed inset-0 z-40 flex">
                  <button
                    type="button"
                    data-pelago-nodrag=""
                    aria-label={t('pelago.sidebar.closeBackdrop', 'Close sidebar')}
                    onClick={() => setDrawerOpen(false)}
                    className="fixed inset-0 bg-foreground/20 backdrop-blur-[1px]"
                  />
                  <div className="relative z-10 flex h-full shadow-lg">{renderSidebar(true)}</div>
                </div>
              ) : null}

              <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                {!layout.zenMode ? (
                  <PelagoTopBar
                    layout={layout}
                    sidebarVisible={showDesktopSidebar}
                    sidebarInRailMode={showDesktopSidebar && sidebarMode === 'rail'}
                    narrowMode={narrowMode}
                    isWebClient={isWebClient}
                    activeWorktreeId={activeWorktreeId}
                    activeBot={activeBot}
                    activeGroup={activeGroup}
                    activeGroupRoom={shell.activeGroupRoom}
                    activeGroupThreadId={shell.activeGroupThreadId}
                    contextDrawerOpen={contextDrawerOpen}
                    onToggleContextDrawer={handleToggleContextDrawer}
                    activeHostId={activeHost.hostId}
                    hostOptions={hostOptions}
                    appVersion={appVersion}
                    showWhatsNewPill={showWhatsNewPill}
                    onSelectHost={(id) => {
                      const matched = hosts.find((entry) => entry.hostId === id)
                      if (matched) {
                        shell.setSelectedHostId(matched.hostId)
                      }
                    }}
                    onToggleSidebar={handleToggleSidebar}
                    onToggleProjectsTree={handleToggleProjectsTree}
                    onOpenWhatsNew={handleOpenWhatsNew}
                    onDismissWhatsNew={() => markPelagoWhatsNewSeen(appVersion)}
                    budget={topBar.budget}
                    onHeaderRef={topBar.onHeaderRef}
                    onStartSlotRef={topBar.onStartSlotRef}
                    onEndSlotRef={topBar.onEndSlotRef}
                  />
                ) : null}

                <div className="relative flex min-h-0 flex-1 flex-row overflow-hidden">
                  {showInlineProjectsTree ? (
                    <div
                      data-pelago-projects-tree-slot=""
                      className={cn(
                        'flex min-h-0 shrink-0 flex-row sm:mr-2 sm:mb-1.5',
                        !showDesktopSidebar && 'sm:ml-2'
                      )}
                    >
                      {worktreeSidebar}
                    </div>
                  ) : null}

                  {showNarrowProjectsTree ? (
                    <div className="absolute inset-0 z-30 flex">
                      <button
                        type="button"
                        aria-label={t('pelago.sidebar.closeBackdrop', 'Close sidebar')}
                        onClick={() => setPelagoProjectsTreeOpen(false)}
                        className="absolute inset-0 bg-foreground/20"
                      />
                      <div
                        data-pelago-projects-tree-slot=""
                        className="relative z-10 flex h-full max-w-[85vw] flex-row overflow-hidden border-r border-border bg-worktree-sidebar shadow-lg"
                      >
                        {worktreeSidebar}
                      </div>
                    </div>
                  ) : null}

                  <div
                    data-pelago-stage=""
                    data-pelago-stage-square={hasVisibleBrowserPane ? '' : undefined}
                    className={cn(
                      'relative flex min-h-0 min-w-0 flex-1 flex-row overflow-hidden bg-background',
                      !layout.zenMode &&
                        'sm:mr-2 sm:mb-1.5 sm:border sm:border-border sm:shadow-xs',
                      !layout.zenMode && !hasVisibleBrowserPane && 'sm:rounded-xl',
                      needsLeftStageMargin && 'sm:ml-2'
                    )}
                  >
                    <div
                      ref={pageColumnRef}
                      data-app-page-column=""
                      data-workspace-shell-content=""
                      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
                    >
                      {terminalWorkbench}
                      {activePage}
                    </div>

                    {floatingToggle}
                    {showInlineContextDrawer ? (
                      <PelagoContextDrawerSlot
                        {...contextDrawerProps}
                        onClose={handleCloseDesktopContextDrawer}
                      />
                    ) : null}
                  </div>

                  {showContextDrawer && narrowMode ? (
                    <PelagoContextDrawerSlot
                      {...contextDrawerProps}
                      narrow
                      onClose={() => setNarrowContextDrawerOpen(false)}
                    />
                  ) : null}
                  {showDesktopRightSidebar && rightSidebar ? (
                    <div
                      data-pelago-right-sidebar-slot=""
                      className="flex min-h-0 min-w-0 shrink-0 flex-row overflow-visible"
                      style={{ maxWidth: rightSidebarMaxWidth }}
                    >
                      {rightSidebar}
                    </div>
                  ) : null}
                </div>
              </div>

              <PelagoWhatsNewSheet
                open={whatsNewOpen}
                version={appVersion}
                onOpenChange={setWhatsNewOpen}
              />
              {feedbackOpen ? (
                <Suspense fallback={null}>
                  <SidebarFeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />
                </Suspense>
              ) : null}
            </div>
          </PelagoHostOrgContext.Provider>
        </PelagoTopBarSlotsContext.Provider>
      </PelagoTopBarMountedContext.Provider>
    </PelagoCompanyDeskMountedContext.Provider>
  )
}

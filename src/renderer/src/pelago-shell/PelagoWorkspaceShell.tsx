// Pelago v0.0.6 native Company Desk shell wrapping always-mounted TerminalWorkbenchContainer & active page engines.
import { Suspense, useEffect, useMemo, useState } from 'react'
import type { AppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { findBotByWorkspace } from '@/components/bots/bot-workspace'
import { usePelagoHostSelection } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { botTarget } from '@/lib/bot-hosts'
import { useAppStore } from '@/store/index'
import { parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { PelagoCompanySidebar } from './PelagoCompanySidebar'
import { PelagoEmployeeContextDrawer } from './PelagoEmployeeContextDrawer'
import { usePelagoStatusBarRendered } from './PelagoStatusBarHost'
import { PelagoTopBar } from './PelagoTopBar'
import { PelagoWhatsNewSheet } from './PelagoWhatsNewSheet'
import {
  markPelagoWhatsNewSeen,
  OPEN_PELAGO_WHATS_NEW_EVENT,
  setPelagoCompanySidebarOpen,
  setPelagoEmployeeDrawerOpen,
  setPelagoProjectsTreeOpen,
  usePelagoAppVersion,
  usePelagoCompanySidebarOpen,
  usePelagoEmployeeDrawerOpen,
  usePelagoProjectsTreeOpen,
  usePelagoWhatsNewSeenVersion
} from './pelago-shell-preferences'

const SidebarFeedbackDialog = lazyWithRetry(() =>
  import('@/components/sidebar/sidebar-feedback/SidebarFeedbackDialog').then((mod) => ({
    default: mod.SidebarFeedbackDialog
  }))
)

const NARROW_SHELL_QUERY = '(max-width: 899px)'

function useNarrowShellViewport(): boolean {
  const [narrow, setNarrow] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(NARROW_SHELL_QUERY).matches
      : false
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined
    }
    const mq = window.matchMedia(NARROW_SHELL_QUERY)
    const onChange = (event: MediaQueryListEvent) => setNarrow(event.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return narrow
}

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
  const desktopSidebarOpen = usePelagoCompanySidebarOpen()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const projectsTreeOpen = usePelagoProjectsTreeOpen()
  const employeeDrawerOpen = usePelagoEmployeeDrawerOpen()
  const appVersion = usePelagoAppVersion()
  const whatsNewSeen = usePelagoWhatsNewSeenVersion()
  const [whatsNewOpen, setWhatsNewOpen] = useState(false)
  const [feedbackOpen, setFeedbackOpen] = useState(false)

  const statusBarRendered = usePelagoStatusBarRendered()
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const activeWorkspaceHostId = useAppStore((s) => s.activeWorkspaceExecutionHostId ?? null)
  const activeGroupRoomId = useAppStore(selectActiveBotGroupRoomId)

  const { hosts, activeHost, hostOptions, setSelectedHostId } = usePelagoHostSelection()
  const allBots = useBots(true)
  const allGroups = useBotGroups(true)

  const hostBots = useMemo(
    () => allBots.filter((bot) => bot.hostId === activeHost.hostId),
    [activeHost.hostId, allBots]
  )
  const hostGroups = useMemo(
    () => allGroups.filter((group) => group.hostId === activeHost.hostId),
    [activeHost.hostId, allGroups]
  )

  const activeBot = useMemo(() => {
    if (layout.activeView !== 'terminal' || !activeWorktreeId) {
      return null
    }
    if (parseWorkspaceKey(activeWorktreeId)?.type !== 'folder') {
      return null
    }
    return findBotByWorkspace(allBots, activeWorktreeId, activeWorkspaceHostId ?? undefined) ?? null
  }, [activeWorktreeId, activeWorkspaceHostId, allBots, layout.activeView])

  const activeGroup = useMemo(() => {
    if (layout.activeView !== 'terminal' || activeBot !== null || !activeGroupRoomId) {
      return null
    }
    return (
      allGroups.find(
        (group) =>
          group.id === activeGroupRoomId &&
          (!activeWorkspaceHostId || group.hostId === activeWorkspaceHostId)
      ) ??
      allGroups.find((group) => group.id === activeGroupRoomId) ??
      null
    )
  }, [activeBot, activeGroupRoomId, activeWorkspaceHostId, allGroups, layout.activeView])

  useEffect(() => {
    const onOpen = () => {
      markPelagoWhatsNewSeen(appVersion)
      setWhatsNewOpen(true)
    }
    window.addEventListener(OPEN_PELAGO_WHATS_NEW_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_PELAGO_WHATS_NEW_EVENT, onOpen)
  }, [appVersion])

  const activeBotTarget = useMemo(() => {
    if (!activeBot) {
      return activeHost.target
    }
    return hosts.find((entry) => entry.hostId === activeBot.hostId)?.target ?? botTarget(activeBot)
  }, [activeBot, activeHost.target, hosts])

  const showEmployeeDrawer = !layout.zenMode && activeBot !== null && employeeDrawerOpen

  useEffect(() => {
    if (!narrowMode || (!drawerOpen && !projectsTreeOpen && !showEmployeeDrawer)) {
      return undefined
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (drawerOpen) {
          setDrawerOpen(false)
        } else if (projectsTreeOpen) {
          setPelagoProjectsTreeOpen(false)
        } else if (showEmployeeDrawer) {
          setPelagoEmployeeDrawerOpen(false)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [drawerOpen, narrowMode, projectsTreeOpen, showEmployeeDrawer])

  const showWhatsNewPill = !layout.zenMode && whatsNewSeen !== appVersion
  const showDesktopSidebar = !layout.zenMode && !narrowMode && desktopSidebarOpen
  const showProjectsTree =
    !layout.zenMode &&
    layout.activeView === 'terminal' &&
    activeBot === null &&
    activeGroup === null &&
    projectsTreeOpen

  const handleToggleSidebar = () => {
    if (narrowMode) {
      setDrawerOpen((prev) => !prev)
    } else {
      setPelagoCompanySidebarOpen(!desktopSidebarOpen)
    }
  }

  const handleOpenWhatsNew = () => {
    markPelagoWhatsNewSeen(appVersion)
    setWhatsNewOpen(true)
  }

  const sidebarNode = (
    <PelagoCompanySidebar
      hostId={activeHost.hostId}
      bots={hostBots}
      groups={hostGroups}
      activeBotId={activeBot?.id ?? null}
      appVersion={appVersion}
      statusBarRendered={statusBarRendered}
      isFullScreen={layout.isFullScreen}
      onAfterNavigate={narrowMode ? () => setDrawerOpen(false) : undefined}
      onOpenWhatsNew={handleOpenWhatsNew}
      onOpenFeedback={() => setFeedbackOpen(true)}
    />
  )

  return (
    <div
      data-pelago-shell="company-desk"
      className="relative flex min-h-0 flex-1 flex-row overflow-hidden bg-background"
    >
      {showDesktopSidebar ? sidebarNode : null}

      {narrowMode && drawerOpen && !layout.zenMode ? (
        <div className="fixed inset-0 z-40 flex">
          <button
            type="button"
            data-pelago-nodrag=""
            aria-label={t('pelago.sidebar.closeBackdrop', 'Close sidebar')}
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 bg-foreground/20 backdrop-blur-[1px]"
          />
          <div className="relative z-10 flex h-full shadow-lg">{sidebarNode}</div>
        </div>
      ) : null}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {!layout.zenMode ? (
          <PelagoTopBar
            layout={layout}
            sidebarVisible={showDesktopSidebar}
            narrowMode={narrowMode}
            activeBot={activeBot}
            activeGroup={activeGroup}
            activeHostId={activeHost.hostId}
            hostOptions={hostOptions}
            appVersion={appVersion}
            showWhatsNewPill={showWhatsNewPill}
            onSelectHost={(id) => {
              const matched = hosts.find((entry) => entry.hostId === id)
              if (matched) {
                setSelectedHostId(matched.hostId)
              }
            }}
            onToggleSidebar={handleToggleSidebar}
            onOpenWhatsNew={handleOpenWhatsNew}
            onDismissWhatsNew={() => markPelagoWhatsNewSeen(appVersion)}
          />
        ) : null}

        <div className="relative flex min-h-0 flex-1 flex-row overflow-hidden">
          {showProjectsTree && !narrowMode ? (
            <div
              className="flex min-h-0 shrink-0 flex-col overflow-hidden border-r border-border bg-worktree-sidebar"
              style={{ width: layout.sidebarWidth }}
            >
              {worktreeSidebar}
            </div>
          ) : null}

          {showProjectsTree && narrowMode ? (
            <div className="absolute inset-0 z-30 flex">
              <button
                type="button"
                aria-label={t('pelago.sidebar.closeBackdrop', 'Close sidebar')}
                onClick={() => setPelagoProjectsTreeOpen(false)}
                className="absolute inset-0 bg-foreground/20"
              />
              <div className="relative z-10 flex h-full max-w-[85vw] flex-col overflow-hidden border-r border-border bg-worktree-sidebar shadow-lg">
                {worktreeSidebar}
              </div>
            </div>
          ) : null}

          <div
            ref={pageColumnRef}
            data-app-page-column=""
            data-workspace-shell-content=""
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            {terminalWorkbench}
            {activePage}
          </div>

          {floatingToggle}
          {showEmployeeDrawer && !narrowMode && activeBot ? (
            <PelagoEmployeeContextDrawer
              bot={activeBot}
              target={activeBotTarget}
              onClose={() => setPelagoEmployeeDrawerOpen(false)}
            />
          ) : null}
          {showEmployeeDrawer && narrowMode && activeBot ? (
            <div className="absolute inset-0 z-30 flex justify-end">
              <button
                type="button"
                aria-label={t('pelago.desk.closeDrawer', 'Close employee context')}
                onClick={() => setPelagoEmployeeDrawerOpen(false)}
                className="absolute inset-0 bg-foreground/20"
              />
              <div className="relative z-10 flex h-full max-w-[85vw] shadow-lg">
                <PelagoEmployeeContextDrawer
                  bot={activeBot}
                  target={activeBotTarget}
                  onClose={() => setPelagoEmployeeDrawerOpen(false)}
                />
              </div>
            </div>
          ) : null}
          {activeBot === null && activeGroup === null && !narrowMode ? rightSidebar : null}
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
  )
}

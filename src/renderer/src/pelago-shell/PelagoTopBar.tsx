// Unified single-row top bar for Pelago's Company Desk and Engineering IDE shells.
import { useCallback, useRef } from 'react'
import { FolderTree, Menu, PanelLeft, PanelRight } from 'lucide-react'
import { hasMacTrafficLights } from '@/app-shell/chrome/app-window-chrome'
import { RightSidebarToggle } from '@/app-shell/chrome/RightSidebarToggle'
import {
  registerTitlebarSidebarToggle,
  unregisterTitlebarSidebarToggle
} from '@/app-shell/chrome/titlebar-sidebar-toggle-ref'
import type { AppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { openCodeWorkspaceFromRail } from '@/components/app-rail/pelago-code-workspace-switch'
import { HostCombobox, type HostComboboxOption } from '@/components/host-picker/HostCombobox'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import logo from '../../../../resources/logo.svg'
import { PelagoCollapsePaneButton } from './PelagoCollapsePaneButton'
import { PelagoDeskPaneActions, PelagoDeskSessionPill } from './PelagoDeskTopBarControls'
import { PelagoEngineeringTopBarStrip } from './PelagoEngineeringTopBarStrip'
import { PelagoIdeCommandCenter } from './PelagoIdeCommandCenter'
import { PelagoIdeWorkspaceSwitcher } from './PelagoIdeWorkspaceSwitcher'
import { PelagoSidebarQuotaCard } from './PelagoSidebarQuotaCard'
import { PelagoTopBarSearchAndReleaseControls } from './PelagoTopBarSearchAndReleaseControls'
import { PelagoTopBarSubNav } from './PelagoTopBarSubNav'
import { PelagoTopBarUpdateItem } from './PelagoTopBarUpdateItem'
import { setPelagoProjectsTreeOpen, usePelagoProjectsTreeOpen } from './pelago-shell-preferences'
import { useActiveIdeWorkspaceLabel, type PelagoTopBarBudget } from './pelago-topbar-context'
import { buildPelagoTopBarSubNav, resolvePelagoTopBarTitle } from './use-pelago-topbar-tabs'

export function PelagoTopBar({
  layout,
  isEngineeringMode = false,
  sidebarVisible,
  sidebarInRailMode = false,
  narrowMode,
  isWebClient = false,
  activeWorktreeId = null,
  activeBot,
  activeGroup,
  activeGroupRoom = null,
  activeGroupThreadId = null,
  contextDrawerOpen = false,
  onToggleContextDrawer,
  activeHostId,
  hostOptions,
  appVersion,
  showWhatsNewPill,
  onSelectHost,
  onToggleSidebar,
  onToggleProjectsTree,
  narrowIdeSheet = null,
  onToggleNarrowIdeSheet,
  onOpenWhatsNew,
  onDismissWhatsNew,
  budget,
  onHeaderRef,
  onStartSlotRef,
  onEndSlotRef
}: {
  layout: AppChromeLayout
  isEngineeringMode?: boolean
  sidebarVisible: boolean
  sidebarInRailMode?: boolean
  narrowMode: boolean
  isWebClient?: boolean
  activeWorktreeId?: string | null
  activeBot: Bot | null
  activeGroup: BotGroup | null
  activeGroupRoom?: BotGroup | null
  activeGroupThreadId?: string | null
  contextDrawerOpen?: boolean
  onToggleContextDrawer?: () => void
  activeHostId: string
  hostOptions: readonly HostComboboxOption[]
  appVersion: string
  showWhatsNewPill: boolean
  onSelectHost: (hostId: string) => void
  onToggleSidebar: () => void
  onToggleProjectsTree?: (next: boolean) => void
  narrowIdeSheet?: 'left' | 'right' | null
  onToggleNarrowIdeSheet?: (side: 'left' | 'right') => void
  onOpenWhatsNew: () => void
  onDismissWhatsNew: () => void
  budget: PelagoTopBarBudget
  onHeaderRef?: (el: HTMLElement | null) => void
  onStartSlotRef?: (el: HTMLDivElement | null) => void
  onEndSlotRef?: (el: HTMLDivElement | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const registeredSidebarToggleRef = useRef<HTMLButtonElement | null>(null)
  const sidebarToggleRef = useCallback((node: HTMLButtonElement | null) => {
    if (!node) {
      if (registeredSidebarToggleRef.current) {
        unregisterTitlebarSidebarToggle(registeredSidebarToggleRef.current)
        registeredSidebarToggleRef.current = null
      }
      return
    }
    if (registeredSidebarToggleRef.current && registeredSidebarToggleRef.current !== node) {
      unregisterTitlebarSidebarToggle(registeredSidebarToggleRef.current)
    }
    registeredSidebarToggleRef.current = node
    registerTitlebarSidebarToggle(node)
  }, [])
  const activeView = layout.activeView
  const ztcSection = useAppStore((s) => s.ztcDashboardSection)
  const sharedHubTab = useAppStore((s) => s.ztcSharedHubTab)
  const activeIdeWorkspaceLabel = useActiveIdeWorkspaceLabel(isEngineeringMode, activeWorktreeId)
  const projectsTreeOpen = usePelagoProjectsTreeOpen()
  const projectsTreeActive = projectsTreeOpen && layout.sidebarOpen
  const needsMacInset =
    !isWebClient &&
    hasMacTrafficLights &&
    !layout.isFullScreen &&
    (!sidebarVisible || narrowMode || isEngineeringMode)
  const needsMacRailInset =
    !isWebClient &&
    hasMacTrafficLights &&
    !layout.isFullScreen &&
    !narrowMode &&
    !isEngineeringMode &&
    sidebarInRailMode
  const isCodeProjectView = activeView === 'terminal' && activeBot === null && activeGroup === null
  const pageTitle = resolvePelagoTopBarTitle({
    activeView,
    ztcSection,
    sharedHubTab,
    activeBot,
    activeGroup,
    activeGroupThreadId,
    activeIdeWorkspaceLabel,
    t
  })

  const subNav = buildPelagoTopBarSubNav({ activeView, ztcSection, sharedHubTab, isWebClient, t })
  const { showFullWhatsNew, showFullSearch, showWideHost, showEngineeringLabel, updateItemSize, extraRightReserve, showInlineSubNav } = budget

  const setProjectsTree = (next: boolean) => {
    if (next && !useAppStore.getState().sidebarOpen) {
      useAppStore.getState().setSidebarOpen(true)
    }
    if (onToggleProjectsTree) {
      onToggleProjectsTree(next)
    } else {
      setPelagoProjectsTreeOpen(next)
    }
  }
  const toggleProjectsTree = () => setProjectsTree(!projectsTreeActive)
  const openCodeWorkspace = () => {
    if (isCodeProjectView) {
      return
    }
    navigateFromRail(() => {
      const state = useAppStore.getState()
      if (state.activeView === 'settings') {
        state.closeSettingsPage()
      }
      void openCodeWorkspaceFromRail(useAppStore, { ensureOpen: true })
    })
  }

  return (
    <div className="@container/topbar flex shrink-0 flex-col">
      <header
        data-pelago-topbar=""
        data-pelago-topbar-right-extra={extraRightReserve}
        data-pelago-topbar-subnav-inline={showInlineSubNav ? '1' : undefined}
        data-pelago-mac-inset={needsMacInset ? '' : undefined}
        data-pelago-mac-rail-inset={needsMacRailInset ? '' : undefined}
        className={cn(
          'flex shrink-0 items-center overflow-hidden border-b border-border bg-sidebar pl-3 text-sidebar-foreground select-none',
          isWebClient && 'pr-3',
          isEngineeringMode ? 'h-9.5 min-h-9.5' : 'h-11 min-h-11 sm:border-b-0'
        )}
      >
        <div ref={onHeaderRef} className={cn('relative flex min-w-0 flex-1 items-center justify-between gap-2 overflow-hidden', !isWebClient && 'pr-3')}>
          <div className="flex min-w-0 items-center gap-2 overflow-hidden">
            {!isEngineeringMode || narrowMode ? (
              <Button
                ref={sidebarToggleRef}
                type="button"
                size={isEngineeringMode ? 'icon-xs' : 'icon-toolbar'}
                variant="ghost"
                data-pelago-nodrag=""
                aria-label={
                  isEngineeringMode && narrowMode
                    ? t('pelago.ide.openNavDrawer', 'Open IDE navigation')
                    : t('pelago.topbar.toggleSidebar', 'Toggle company sidebar')
                }
                onClick={onToggleSidebar}
              >
                {isEngineeringMode && narrowMode ? (
                  <Menu className="size-4" aria-hidden />
                ) : (
                  <PanelLeft className="size-4" aria-hidden />
                )}
              </Button>
            ) : (
              <button
                type="button"
                data-pelago-nodrag=""
                aria-label={t('pelago.whatsNew.pill', "What's new")}
                onClick={onOpenWhatsNew}
                className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md bg-foreground text-background transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              >
                <img src={logo} alt="" aria-hidden className="size-3.5 dark:invert" />
              </button>
            )}

            {isCodeProjectView && !isEngineeringMode ? (
              <Button
                type="button"
                size="icon-toolbar"
                variant={projectsTreeActive ? 'secondary' : 'ghost'}
                data-pelago-nodrag=""
                aria-pressed={projectsTreeActive}
                aria-label={t('pelago.topbar.toggleProjectsTree', 'Toggle repositories & sessions')}
                onClick={toggleProjectsTree}
              >
                <FolderTree className="size-3.5" aria-hidden />
              </Button>
            ) : null}

            {isEngineeringMode && isCodeProjectView ? (
              <PelagoIdeWorkspaceSwitcher activeWorktreeId={activeWorktreeId} label={pageTitle} />
            ) : (
              <h1
                className={cn(
                  'truncate text-sm font-semibold tracking-tight text-sidebar-foreground',
                  showInlineSubNav && 'max-w-[clamp(10rem,18vw,22rem)] shrink-0'
                )}
              >
                {pageTitle}
              </h1>
            )}

            {!isEngineeringMode && activeView !== 'settings' && (!sidebarVisible || narrowMode) ? (
              <PelagoSidebarQuotaCard variant="topbar" />
            ) : null}

            {activeBot && activeBot.agent !== 'pelago-direct' ? (
              <Badge variant="outline">{getAgentLabel(activeBot.agent)}</Badge>
            ) : null}
            {!activeBot && activeGroup ? (
              <Badge variant="outline">
                {t('pelago.warroom.memberCount', '{{count}} members', {
                  count:
                    (activeGroupRoom ?? activeGroup).members.length +
                    ((activeGroupRoom ?? activeGroup).remoteMembers?.length ?? 0)
                })}
              </Badge>
            ) : null}

            {activeBot || activeGroup ? (
              <div data-pelago-nodrag="">
                <PelagoDeskSessionPill
                  activeBot={activeBot}
                  activeGroup={activeGroup}
                  activeGroupThreadId={activeGroupThreadId}
                  worktreeId={activeWorktreeId}
                />
              </div>
            ) : null}

            <div
              ref={onStartSlotRef}
              data-pelago-nodrag=""
              data-pelago-topbar-start-slot=""
              className="flex min-w-0 items-center gap-1.5 empty:hidden"
            />

            {showInlineSubNav ? <PelagoTopBarSubNav ariaLabel={subNav.ariaLabel} tabs={subNav.tabs} variant="inline" /> : null}
          </div>

          {isEngineeringMode && isCodeProjectView ? (
            <div className="flex min-w-10 flex-1 items-center justify-center px-1.5">
              <PelagoIdeCommandCenter
                activeWorktreeId={activeWorktreeId}
                workspaceLabel={pageTitle}
                isEngineeringMode={isEngineeringMode}
                isCodeProjectView={isCodeProjectView}
              />
            </div>
          ) : null}

          <div className="flex shrink-0 items-center gap-1.5" data-pelago-nodrag="">
            <div ref={onEndSlotRef} data-pelago-topbar-end-slot="" className="flex shrink-0 items-center gap-1.5 empty:hidden" />

            {layout.showTitlebarExpandButton ? (
              <PelagoCollapsePaneButton
                activeTabCanExpand={layout.activeTabCanExpand}
                isEngineeringMode={isEngineeringMode}
              />
            ) : null}

            {isEngineeringMode ? (
              <PelagoEngineeringTopBarStrip
                appVersion={appVersion}
                isCodeProjectView={isCodeProjectView}
                showLabel={showEngineeringLabel}
                narrowMode={narrowMode}
                narrowIdeSheet={narrowIdeSheet}
                leftPaneButtonRef={narrowMode ? undefined : sidebarToggleRef}
                onOpenCodeWorkspace={openCodeWorkspace}
                onToggleNarrowIdeSheet={onToggleNarrowIdeSheet}
                onOpenWhatsNew={onOpenWhatsNew}
              />
            ) : null}

            {hostOptions.length > 1 ? (
              <HostCombobox
                value={activeHostId}
                options={[...hostOptions]}
                size="xs"
                className={cn(
                  showWideHost ? 'w-auto min-w-36 max-w-48' : 'w-auto min-w-28 max-w-44',
                  !isEngineeringMode && 'h-7'
                )}
                ariaLabel={t('ztc.commandCenter.hostPickerAria', 'Select execution host')}
                onChange={onSelectHost}
              />
            ) : null}

            {updateItemSize ? <PelagoTopBarUpdateItem size={updateItemSize} /> : null}

            {!(isEngineeringMode && isCodeProjectView) ? (
              <PelagoTopBarSearchAndReleaseControls
                appVersion={appVersion}
                showWhatsNewPill={showWhatsNewPill && !isEngineeringMode && !updateItemSize}
                showFullWhatsNew={showFullWhatsNew}
                showFullSearch={showFullSearch && !isEngineeringMode}
                onOpenWhatsNew={onOpenWhatsNew}
                onDismissWhatsNew={onDismissWhatsNew}
              />
            ) : null}

            {activeBot ? (
              <>
                <PelagoDeskPaneActions activeBot={activeBot} worktreeId={activeWorktreeId} />
                <Button
                  type="button"
                  size={isEngineeringMode ? 'icon-xs' : 'icon-toolbar'}
                  variant={contextDrawerOpen ? 'secondary' : 'ghost'}
                  aria-pressed={contextDrawerOpen}
                  aria-label={t('pelago.desk.toggleDrawer', 'Toggle employee context drawer')}
                  onClick={onToggleContextDrawer}
                >
                  <PanelRight className="size-3.5" aria-hidden />
                </Button>
              </>
            ) : activeGroup ? (
              <Button
                type="button"
                size={isEngineeringMode ? 'icon-xs' : 'icon-toolbar'}
                variant={contextDrawerOpen ? 'secondary' : 'ghost'}
                aria-pressed={contextDrawerOpen}
                aria-label={t('pelago.warroom.toggleDrawer', 'Toggle channel context drawer')}
                onClick={onToggleContextDrawer}
              >
                <PanelRight className="size-3.5" aria-hidden />
              </Button>
            ) : isCodeProjectView && !isEngineeringMode && layout.showRightSidebarControls ? (
              <RightSidebarToggle />
            ) : null}
          </div>
        </div>
        {!isWebClient ? (
          <div
            aria-hidden
            data-pelago-nodrag=""
            className="h-full shrink-0"
            style={{ width: 'var(--window-controls-width, 0px)' }}
          />
        ) : null}
      </header>

      {!showInlineSubNav ? (
        <PelagoTopBarSubNav
          ariaLabel={subNav.ariaLabel}
          tabs={subNav.tabs}
          variant="stacked"
          isEngineeringMode={isEngineeringMode}
        />
      ) : null}
    </div>
  )
}

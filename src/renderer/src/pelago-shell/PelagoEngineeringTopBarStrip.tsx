// Engineering IDE titlebar right controls: 3-Pane Layout toggles (Left / Bottom / Right), Settings gear, and "Company Mode ↗" pill.
import { Activity, ArrowUpRight, PanelBottom, PanelLeft, PanelRight, Settings } from 'lucide-react'
import { usePelagoPublishedAttention } from '@/components/app-rail/use-pelago-rail-attention'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useFocusedChatWorkers } from '@/lib/focused-chat-workers'
import { keepPaneFocusPressProps } from '@/lib/overlay-interaction/focus-keeping-press'
import { useAppStore } from '@/store/index'
import { formatPelagoIdeBottomTerminalShortcut } from '../../../shared/keybindings/pelago-ide-shortcuts'
import { PelagoShellMoreMenu } from './PelagoShellMoreMenu'
import {
  setPelagoIdeBottomOpen,
  setPelagoIdeLeftOpen,
  setPelagoIdeRightAgentOpen,
  togglePelagoIdeBottomOpen,
  togglePelagoIdeLeftOpen,
  togglePelagoIdeRightAgentOpen,
  usePelagoIdeLayout
} from './pelago-ide-layout-store'
import { switchPelagoWorkspaceTier } from './pelago-mode-workspace-memory'

export function PelagoEngineeringTopBarStrip({
  appVersion,
  isCodeProjectView,
  showLabel,
  narrowMode = false,
  narrowIdeSheet = null,
  leftPaneButtonRef,
  onOpenCodeWorkspace,
  onToggleNarrowIdeSheet,
  onOpenWhatsNew
}: {
  appVersion?: string
  isCodeProjectView: boolean
  showLabel: boolean
  narrowMode?: boolean
  narrowIdeSheet?: 'left' | 'right' | null
  leftPaneButtonRef?: (node: HTMLButtonElement | null) => void
  onOpenCodeWorkspace: () => void
  onToggleNarrowIdeSheet?: (side: 'left' | 'right') => void
  onOpenWhatsNew?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const attention = usePelagoPublishedAttention()
  const ideLayout = usePelagoIdeLayout()
  const hasActiveWorkspace = useAppStore((s) => Boolean(s.activeWorktreeId))
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen)
  const rightSidebarTab = useAppStore((s) => s.rightSidebarTab)
  const focusedWorkers = useFocusedChatWorkers(isCodeProjectView && hasActiveWorkspace)
  const workersActive = rightSidebarOpen && rightSidebarTab === 'bot-activity'
  const runningCount = attention.activeDelegations + attention.workingAgents
  const needsCount = attention.homeNeedsYou
  const workspacePanelsUnavailable = isCodeProjectView && !hasActiveWorkspace

  const handleToggleChatWorkers = (): void => {
    const store = useAppStore.getState()
    if (store.rightSidebarOpen && store.rightSidebarTab === 'bot-activity') {
      store.setRightSidebarOpen(false)
      return
    }
    store.setRightSidebarTab('bot-activity')
    store.setRightSidebarOpen(true)
  }

  const handleLeftPaneClick = (): void => {
    if (!isCodeProjectView) {
      onOpenCodeWorkspace()
      if (narrowMode && onToggleNarrowIdeSheet) {
        onToggleNarrowIdeSheet('left')
      } else {
        setPelagoIdeLeftOpen(true)
      }
      return
    }
    if (narrowMode && onToggleNarrowIdeSheet) {
      onToggleNarrowIdeSheet('left')
      return
    }
    togglePelagoIdeLeftOpen()
  }

  const handleBottomPaneClick = (): void => {
    if (!isCodeProjectView) {
      onOpenCodeWorkspace()
      setPelagoIdeBottomOpen(true)
      return
    }
    togglePelagoIdeBottomOpen()
  }

  const handleRightAgentClick = (): void => {
    if (!isCodeProjectView) {
      onOpenCodeWorkspace()
      if (narrowMode && onToggleNarrowIdeSheet) {
        onToggleNarrowIdeSheet('right')
      } else {
        setPelagoIdeRightAgentOpen(true)
      }
      return
    }
    if (narrowMode && onToggleNarrowIdeSheet) {
      onToggleNarrowIdeSheet('right')
      return
    }
    togglePelagoIdeRightAgentOpen()
  }

  const companyLabel =
    needsCount > 0
      ? t('pelago.ide.companyPulseNeeds', 'Company · {{count}} needs you', { count: needsCount })
      : runningCount > 0
        ? t('pelago.ide.companyPulseRunning', 'Company · {{count}} running', {
            count: runningCount
          })
        : t('ztc.mode.simpleTitle', 'Company Mode')

  const companyTip =
    needsCount > 0
      ? t(
          'pelago.ide.companySwitchNeedsTip',
          'Switch to Company Mode ({{count}} awaiting attention · coding keeps running)',
          { count: needsCount }
        )
      : runningCount > 0
        ? t(
            'pelago.ide.companySwitchRunningTip',
            'Switch to Company Mode ({{count}} running in background · coding keeps running)',
            { count: runningCount }
          )
        : t(
            'pelago.ide.companySwitchIdleTip',
            'Switch to Company Mode (coding terminals keep running in background)'
          )

  const layoutBtnClass = (active: boolean): string =>
    cn(
      'inline-flex size-6 cursor-pointer items-center justify-center rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
      active
        ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs'
        : 'text-sidebar-foreground/65 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
    )

  const bottomShortcutHint = formatPelagoIdeBottomTerminalShortcut(
    typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac')
      ? 'darwin'
      : typeof navigator !== 'undefined' && navigator.userAgent.includes('Windows')
        ? 'win32'
        : 'linux'
  )
  const bottomPaneLabel = bottomShortcutHint
    ? `${t('pelago.ide.toggleBottomPane', 'Toggle Bottom Terminal Panel')} (${bottomShortcutHint})`
    : t('pelago.ide.toggleBottomPane', 'Toggle Bottom Terminal Panel')

  const leftActive =
    isCodeProjectView && (narrowMode ? narrowIdeSheet === 'left' : ideLayout.leftOpen)
  const bottomActive = isCodeProjectView && hasActiveWorkspace && ideLayout.bottomOpen
  const rightActive =
    isCodeProjectView &&
    hasActiveWorkspace &&
    (narrowMode ? narrowIdeSheet === 'right' : ideLayout.rightAgentOpen)
  const openWorkspaceTip = t('pelago.ide.welcome.openWorkspaceToEnable', 'Open a workspace to enable this panel')

  const companyPill = (
    <button
      type="button"
      data-pelago-company-pulse=""
      aria-label={companyTip}
      title={showLabel ? companyTip : undefined}
      onClick={() => switchPelagoWorkspaceTier('simple')}
      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-sidebar-border bg-sidebar-accent/75 px-2.5 text-3xs font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
    >
      {needsCount > 0 ? (
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
      ) : runningCount > 0 ? (
        <span
          aria-hidden
          className="size-1.5 shrink-0 animate-pulse rounded-full bg-agent-working motion-reduce:animate-none"
        />
      ) : null}
      {showLabel ? <span className="whitespace-nowrap tabular-nums">{companyLabel}</span> : null}
      <ArrowUpRight className="size-3 shrink-0 text-sidebar-foreground/75" aria-hidden />
    </button>
  )

  return (
    <div data-pelago-engineering-strip="" className="flex shrink-0 items-center gap-1.5">
      <div
        data-pelago-ide-layout-toggles=""
        className="flex shrink-0 items-center gap-0.5 rounded-md border border-sidebar-border bg-sidebar-foreground/5 p-0.5"
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              ref={leftPaneButtonRef}
              type="button"
              data-pelago-eng-action="left-explorer"
              aria-pressed={leftActive}
              aria-label={t('pelago.ide.toggleLeftPane', 'Toggle Left Explorer Sidebar')}
              {...keepPaneFocusPressProps}
              onClick={handleLeftPaneClick}
              className={layoutBtnClass(leftActive)}
            >
              <PanelLeft className="size-3.5" aria-hidden />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {t('pelago.ide.toggleLeftPane', 'Toggle Left Explorer Sidebar')}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex">
              <button
                type="button"
                data-pelago-eng-action="bottom-terminal"
                aria-pressed={bottomActive}
                aria-label={workspacePanelsUnavailable ? openWorkspaceTip : bottomPaneLabel}
                disabled={workspacePanelsUnavailable}
                {...keepPaneFocusPressProps}
                onClick={handleBottomPaneClick}
                className={cn(
                  layoutBtnClass(bottomActive),
                  workspacePanelsUnavailable && 'cursor-not-allowed opacity-45'
                )}
              >
                <PanelBottom className="size-3.5" aria-hidden />
              </button>
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {workspacePanelsUnavailable ? openWorkspaceTip : bottomPaneLabel}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex">
              <button
                type="button"
                data-pelago-eng-action="right-agent"
                aria-pressed={rightActive}
                aria-label={
                  workspacePanelsUnavailable
                    ? openWorkspaceTip
                    : t('pelago.ide.toggleRightAgent', 'Toggle Right AI Agent Panel')
                }
                disabled={workspacePanelsUnavailable}
                {...keepPaneFocusPressProps}
                onClick={handleRightAgentClick}
                className={cn(
                  layoutBtnClass(rightActive),
                  workspacePanelsUnavailable && 'cursor-not-allowed opacity-45'
                )}
              >
                <PanelRight className="size-3.5" aria-hidden />
              </button>
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {workspacePanelsUnavailable
              ? openWorkspaceTip
              : t('pelago.ide.toggleRightAgent', 'Toggle Right AI Agent Panel')}
          </TooltipContent>
        </Tooltip>
      </div>

      {focusedWorkers.workers.length > 0 ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              data-pelago-eng-action="chat-workers"
              aria-pressed={workersActive}
              aria-label={t('pelago.ide.chatWorkersAria', 'Running workers ({{count}})', {
                count: focusedWorkers.workers.length
              })}
              {...keepPaneFocusPressProps}
              onClick={handleToggleChatWorkers}
              className={cn(
                'inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-sidebar-border px-1.5 text-3xs font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
                workersActive
                  ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs'
                  : 'text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
              )}
            >
              <Activity className="size-3 shrink-0" aria-hidden />
              <span>{focusedWorkers.workers.length}</span>
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {t('pelago.ide.chatWorkersAria', 'Running workers ({{count}})', {
              count: focusedWorkers.workers.length
            })}
          </TooltipContent>
        </Tooltip>
      ) : null}

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            data-pelago-ide-settings=""
            aria-label={t('pelago.nav.settings', 'Settings')}
            onClick={() => useAppStore.getState().openSettingsPage()}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <Settings className="size-3.5" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {t('pelago.nav.settings', 'Settings')}
        </TooltipContent>
      </Tooltip>

      <PelagoShellMoreMenu
        appVersion={appVersion}
        side="bottom"
        align="end"
        onOpenWhatsNew={onOpenWhatsNew}
      />

      {showLabel ? (
        companyPill
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>{companyPill}</TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {companyTip}
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  )
}

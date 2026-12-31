// Narrow-viewport (<900px) Engineering IDE navigation drawer providing coding views and 1-click return to Company Mode.
import {
  Blocks,
  Building2,
  Files,
  FolderGit2,
  GitPullRequest,
  Search,
  Settings
} from 'lucide-react'
import { hasMacTrafficLights } from '@/app-shell/chrome/app-window-chrome'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { openCodeWorkspaceFromRail } from '@/components/app-rail/pelago-code-workspace-switch'
import { usePelagoPublishedAttention } from '@/components/app-rail/use-pelago-rail-attention'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { TopLevelView } from '../../../shared/ui-chrome/ui-chrome-types'
import logo from '../../../../resources/logo.svg'
import {
  requestPelagoIdeNarrowSheet,
  setPelagoIdeLeftOpen,
  setPelagoIdeLeftTab
} from './pelago-ide-layout-store'
import { switchPelagoWorkspaceTier } from './pelago-mode-workspace-memory'
import { PelagoShellMoreMenu } from './PelagoShellMoreMenu'

export function PelagoEngineeringNarrowDrawer({
  appVersion,
  activeView,
  isCodeProjectView,
  projectsTreeActive,
  isFullScreen = false,
  isWebClient,
  onAfterNavigate,
  onOpenProjectsTree,
  onOpenWhatsNew,
  onOpenFeedback
}: {
  appVersion: string
  activeView: TopLevelView
  isCodeProjectView: boolean
  projectsTreeActive: boolean
  isFullScreen?: boolean
  isWebClient: boolean
  onAfterNavigate?: () => void
  onOpenProjectsTree: () => void
  onOpenWhatsNew: () => void
  onOpenFeedback?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const pluginsSurfaceEnabled = useAppStore(
    (s) => s.settings?.pelagoCloudCompatEnabled === true && s.settings?.pluginSystemEnabled === true
  )
  const attention = usePelagoPublishedAttention()
  const runningCount = attention.activeDelegations + attention.workingAgents
  const needsCount = attention.homeNeedsYou
  const cleanVersion = appVersion.replace(/^v/i, '').trim()

  const runNav = (fn: (s: ReturnType<typeof useAppStore.getState>) => void): void => {
    onAfterNavigate?.()
    navigateFromRail(() => {
      const state = useAppStore.getState()
      if (state.activeView === 'settings') {
        state.closeSettingsPage()
      }
      fn(useAppStore.getState())
    })
  }

  const handleOpenWorktrees = (): void => {
    onAfterNavigate?.()
    const revealWorktreeTree = (): void => {
      useAppStore.getState().setSidebarOpen(true)
      setPelagoIdeLeftTab('worktrees')
      setPelagoIdeLeftOpen(true)
      requestPelagoIdeNarrowSheet('left')
      onOpenProjectsTree()
    }
    if (isCodeProjectView) {
      revealWorktreeTree()
      return
    }
    navigateFromRail(() => {
      const state = useAppStore.getState()
      if (state.activeView === 'settings') {
        state.closeSettingsPage()
      }
      void openCodeWorkspaceFromRail(useAppStore, { ensureOpen: true }).then(revealWorktreeTree)
    })
  }

  const companyLabel =
    needsCount > 0
      ? t('pelago.ide.companyPulseNeeds', 'Company · {{count}} needs you', { count: needsCount })
      : runningCount > 0
        ? t('pelago.ide.companyPulseRunning', 'Company · {{count}} running', {
            count: runningCount
          })
        : t('ztc.mode.simpleTitle', 'Company Mode')

  const rowClass = (active: boolean): string =>
    cn(
      'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
      active
        ? 'bg-sidebar-accent text-sidebar-accent-foreground'
        : 'text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
    )

  return (
    <aside
      data-pelago-company-sidebar=""
      data-pelago-sidebar-mode="ide-drawer"
      data-pelago-in-drawer=""
      aria-label={t('pelago.ide.activityBarAria', 'Engineering IDE navigation')}
      className="flex h-full w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground select-none"
    >
      <div
        data-pelago-mac-inset={
          !isWebClient && hasMacTrafficLights && !isFullScreen ? '' : undefined
        }
        className="flex h-11 shrink-0 items-center justify-between border-b border-sidebar-border/80 px-3"
      >
        <button
          type="button"
          data-pelago-nodrag=""
          onClick={() => {
            onAfterNavigate?.()
            onOpenWhatsNew()
          }}
          className="inline-flex cursor-pointer items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <span className="flex size-6 items-center justify-center rounded-md bg-foreground text-background">
            <img src={logo} alt="" aria-hidden className="size-3.5 dark:invert" />
          </span>
          <span className="text-sm font-semibold tracking-tight text-sidebar-foreground">
            {t('pelago.welcomeHub.title', 'Pelago IDE')}
          </span>
          {cleanVersion ? (
            <span className="font-mono text-3xs text-sidebar-foreground/60">{`v${cleanVersion}`}</span>
          ) : null}
        </button>
      </div>

      <nav
        aria-label={t('pelago.ide.codingNavAria', 'Coding workspace views')}
        className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2"
      >
        <button
          type="button"
          data-pelago-ide-rail="worktrees"
          aria-pressed={isCodeProjectView && projectsTreeActive}
          onClick={handleOpenWorktrees}
          className={rowClass(isCodeProjectView)}
        >
          <FolderGit2 className="size-4 shrink-0" aria-hidden />
          <span className="truncate">
            {t('pelago.topbar.openWorktreeTree', 'Git & Worktree tree')}
          </span>
        </button>

        <button
          type="button"
          data-pelago-ide-rail="search"
          onClick={() => {
            onAfterNavigate?.()
            useAppStore.getState().openModal('worktree-palette')
          }}
          className={rowClass(false)}
        >
          <Search className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{t('pelago.topbar.search', 'Search')}</span>
        </button>

        <button
          type="button"
          data-pelago-ide-rail="tasks"
          aria-current={activeView === 'tasks' ? 'page' : undefined}
          onClick={() => runNav((s) => s.openTaskPage())}
          className={rowClass(activeView === 'tasks')}
        >
          <GitPullRequest className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{t('pelago.nav.tasks', 'Tasks')}</span>
        </button>

        <button
          type="button"
          data-pelago-ide-rail="artifacts"
          aria-current={activeView === 'artifacts' ? 'page' : undefined}
          onClick={() => runNav((s) => s.openArtifactsPage())}
          className={rowClass(activeView === 'artifacts')}
        >
          <Files className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{t('pelago.nav.artifacts', 'Artifacts')}</span>
        </button>

        {!isWebClient && pluginsSurfaceEnabled ? (
          <button
            type="button"
            data-pelago-ide-rail="plugins"
            aria-current={activeView === 'plugins' || activeView === 'skills' ? 'page' : undefined}
            onClick={() => runNav((s) => s.openPluginsPage())}
            className={rowClass(activeView === 'plugins' || activeView === 'skills')}
          >
            <Blocks className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{t('pelago.nav.plugins', 'Plugins')}</span>
          </button>
        ) : null}
      </nav>

      <div className="flex shrink-0 flex-col gap-1 border-t border-sidebar-border/80 p-2">
        <button
          type="button"
          data-pelago-ide-company-switch=""
          onClick={() => {
            onAfterNavigate?.()
            switchPelagoWorkspaceTier('simple')
          }}
          className="flex w-full cursor-pointer items-center gap-2 rounded-lg border border-sidebar-border bg-sidebar-accent/55 px-2.5 py-2 text-xs font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <Building2 className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-left tabular-nums">{companyLabel}</span>
          {needsCount > 0 ? (
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-primary" />
          ) : runningCount > 0 ? (
            <span
              aria-hidden
              className="size-2 shrink-0 animate-pulse rounded-full bg-agent-working motion-reduce:animate-none"
            />
          ) : null}
        </button>

        <button
          type="button"
          data-pelago-ide-rail="settings"
          aria-current={activeView === 'settings' ? 'page' : undefined}
          onClick={() => {
            onAfterNavigate?.()
            useAppStore.getState().openSettingsPage()
          }}
          className={rowClass(activeView === 'settings')}
        >
          <Settings className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{t('pelago.nav.settings', 'Settings')}</span>
        </button>

        <PelagoShellMoreMenu
          appVersion={appVersion}
          side="top"
          align="start"
          triggerLabel={t('pelago.sidebar.moreAria', 'Help and shell options')}
          onAfterNavigate={onAfterNavigate}
          onOpenWhatsNew={onOpenWhatsNew}
          onOpenFeedback={onOpenFeedback}
        />
      </div>
    </aside>
  )
}

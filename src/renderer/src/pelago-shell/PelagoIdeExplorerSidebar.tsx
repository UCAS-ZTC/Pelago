// Left Explorer Sidebar with top horizontal icon strip (Explorer / Search / Source Control / Worktrees) and drag resize.
import { Suspense, useEffect } from 'react'
import {
  Blocks,
  Files,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  MoreHorizontal,
  Search
} from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { PelagoIdeWorkspaceTree } from './PelagoIdeWorkspaceTree'
import {
  setPelagoIdeLeftTab,
  setPelagoIdeLeftWidth,
  type PelagoIdeLeftTab
} from './pelago-ide-layout-store'
import { usePelagoIdePaneResize } from './use-pelago-ide-pane-resize'

const FileExplorer = lazy(
  () => import('@/components/right-sidebar/file-explorer/panel/FileExplorer')
)
const SourceControl = lazy(
  () => import('@/components/right-sidebar/source-control/panel/SourceControl')
)
const FolderWorkspaceSourceControl = lazy(
  () => import('@/components/right-sidebar/folder-workspaces/FolderWorkspaceSourceControlPanel')
)

export function PelagoIdeExplorerSidebar({
  activeTab,
  width,
  maxWidth = 420,
  resizable = true,
  activeWorktreeId,
  isWebClient = false
}: {
  activeTab: PelagoIdeLeftTab
  width: number
  maxWidth?: number
  resizable?: boolean
  activeWorktreeId: string | null
  isWebClient?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const isFolderWorkspace = activeWorktreeId?.startsWith('folder:') ?? false
  const pluginsSurfaceEnabled = useAppStore(
    (s) => s.settings?.pelagoCloudCompatEnabled === true && s.settings?.pluginSystemEnabled === true
  )
  const gitChangedCount = useAppStore((s) =>
    activeWorktreeId ? (s.gitStatusByWorktree[activeWorktreeId]?.length ?? 0) : 0
  )

  useEffect(() => {
    const state = useAppStore.getState()
    if (activeTab === 'explorer') {
      state.setRightSidebarExplorerView('files')
    } else if (activeTab === 'search') {
      state.setRightSidebarExplorerView('search')
    } else if (activeTab === 'worktrees' && !state.sidebarOpen) {
      state.setSidebarOpen(true)
    }
  }, [activeTab, activeWorktreeId])

  const resizeHandlers = usePelagoIdePaneResize({
    orientation: 'horizontal',
    direction: 1,
    value: width,
    min: 188,
    max: Math.max(188, maxWidth),
    onPreview: (next) => setPelagoIdeLeftWidth(next, false),
    onCommit: (next) => setPelagoIdeLeftWidth(next, true)
  })

  const runIdeView = (fn: (s: ReturnType<typeof useAppStore.getState>) => void): void => {
    navigateFromRail(() => {
      const s = useAppStore.getState()
      if (s.activeView === 'settings') {
        s.closeSettingsPage()
      }
      fn(useAppStore.getState())
    })
  }

  const tabs: {
    id: PelagoIdeLeftTab
    label: string
    icon: React.JSX.Element
    badge?: number
  }[] = [
    {
      id: 'explorer',
      label: t('pelago.ide.tabExplorer', 'Explorer'),
      icon: <Files className="size-4" aria-hidden />
    },
    {
      id: 'search',
      label: t('pelago.topbar.search', 'Search'),
      icon: <Search className="size-4" aria-hidden />
    },
    {
      id: 'source-control',
      label: t('pelago.ide.tabSourceControl', 'Source Control'),
      icon: <GitBranch className="size-4" aria-hidden />,
      badge: gitChangedCount > 0 ? gitChangedCount : undefined
    },
    {
      id: 'worktrees',
      label: t('pelago.topbar.openWorktreeTree', 'Projects & Worktrees'),
      icon: <FolderGit2 className="size-4" aria-hidden />
    }
  ]

  return (
    <aside
      data-pelago-ide-left-sidebar=""
      data-pelago-sidebar-mode="ide-explorer"
      aria-label={t('pelago.ide.explorerSidebarAria', 'IDE Explorer sidebar')}
      className="relative flex h-full shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground select-none"
      style={{ width }}
    >
      <div
        data-pelago-ide-left-tabs=""
        className="flex h-9 min-h-9 shrink-0 items-center justify-between border-b border-sidebar-border px-1.5"
      >
        <div className="flex items-center gap-0.5">
          {tabs.map((tab) => {
            const active = activeTab === tab.id
            return (
              <Tooltip key={tab.id}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    data-pelago-ide-left-tab={tab.id}
                    aria-pressed={active}
                    aria-label={tab.label}
                    onClick={() => {
                      if (tab.id === 'worktrees') {
                        useAppStore.getState().setSidebarOpen(true)
                      } else if (tab.id === 'explorer') {
                        useAppStore.getState().setRightSidebarExplorerView('files')
                      } else if (tab.id === 'search') {
                        useAppStore.getState().setRightSidebarExplorerView('search')
                      }
                      setPelagoIdeLeftTab(tab.id)
                    }}
                    className={cn(
                      'relative inline-flex size-7 cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
                      active
                        ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                        : 'text-sidebar-foreground/65 hover:bg-sidebar-accent/55 hover:text-sidebar-foreground'
                    )}
                  >
                    {tab.icon}
                    {tab.badge ? (
                      <span
                        aria-hidden
                        className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-3xs font-semibold text-primary-foreground tabular-nums"
                      >
                        {tab.badge > 99 ? '99+' : tab.badge}
                      </span>
                    ) : null}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={4}>
                  {tab.label}
                </TooltipContent>
              </Tooltip>
            )
          })}
        </div>

        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={t('pelago.ide.moreViews', 'More IDE views')}
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/65 transition-colors hover:bg-sidebar-accent/55 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            >
              <MoreHorizontal className="size-4" aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="bottom" align="end" sideOffset={4}>
            <DropdownMenuItem onSelect={() => runIdeView((s) => s.openTaskPage())}>
              <GitPullRequest className="size-3.5 shrink-0" aria-hidden />
              <span>{t('pelago.nav.tasks', 'Tasks')}</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => runIdeView((s) => s.openArtifactsPage())}>
              <Files className="size-3.5 shrink-0" aria-hidden />
              <span>{t('pelago.nav.artifacts', 'Artifacts')}</span>
            </DropdownMenuItem>
            {!isWebClient && pluginsSurfaceEnabled ? (
              <DropdownMenuItem onSelect={() => runIdeView((s) => s.openPluginsPage())}>
                <Blocks className="size-3.5 shrink-0" aria-hidden />
                <span>{t('pelago.nav.plugins', 'Plugins')}</span>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeTab === 'worktrees' ? (
          <RecoverableRenderErrorBoundary
            boundaryId="ide.left.worktrees"
            surface="sidebar"
            compact
            resetKey={activeWorktreeId ?? ''}
          >
            <PelagoIdeWorkspaceTree activeWorktreeId={activeWorktreeId} />
          </RecoverableRenderErrorBoundary>
        ) : (
          <RecoverableRenderErrorBoundary
            boundaryId={`ide.left.${activeTab}`}
            surface="sidebar"
            compact
            resetKey={`${activeTab}:${activeWorktreeId ?? ''}`}
          >
            <Suspense fallback={null}>
              {activeTab === 'explorer' || activeTab === 'search' ? <FileExplorer /> : null}
              {activeTab === 'source-control' ? (
                isFolderWorkspace ? (
                  <FolderWorkspaceSourceControl />
                ) : (
                  <SourceControl />
                )
              ) : null}
            </Suspense>
          </RecoverableRenderErrorBoundary>
        )}
      </div>

      {resizable ? (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-valuenow={width}
          aria-valuemin={188}
          aria-valuemax={Math.max(188, maxWidth)}
          aria-label={t('pelago.ide.resizeLeftSidebar', 'Resize Explorer sidebar')}
          onMouseDown={resizeHandlers.onMouseDown}
          onKeyDown={resizeHandlers.onKeyDown}
          className="absolute top-0 right-0 z-20 h-full w-1 cursor-col-resize transition-colors hover:bg-primary/40 focus-visible:bg-primary/60 focus-visible:outline-none"
        />
      ) : null}
    </aside>
  )
}

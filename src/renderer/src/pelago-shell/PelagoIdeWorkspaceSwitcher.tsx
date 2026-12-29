// Compact Cursor-style top-left project & worktree switcher dropdown inside the Engineering IDE titlebar.
import { Check, ChevronDown, Folder, FolderGit2, FolderOpen, FolderPlus, GitBranchPlus, Globe, Pin, Server } from 'lucide-react'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { openCodeWorkspaceFromRail } from '@/components/app-rail/pelago-code-workspace-switch'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import {
  requestPelagoIdeNarrowSheet,
  setPelagoIdeLeftOpen,
  setPelagoIdeLeftTab
} from './pelago-ide-layout-store'
import { reopenRecentWorkspace, usePelagoRecentWorkspaces } from './pelago-recent-workspaces'
import { openLocalFolderWithOneStepPicker } from './PelagoIdeWelcomeHub'

export function PelagoIdeWorkspaceSwitcher({
  activeWorktreeId,
  label
}: {
  activeWorktreeId: string | null
  label: string
}): React.JSX.Element {
  const t = useTranslate()
  const activeExecutionHostId = useAppStore((s) => s.activeWorkspaceExecutionHostId)
  const workspaceItems = usePelagoRecentWorkspaces()

  const handleOpenProjectsAndWorktrees = (): void => {
    const state = useAppStore.getState()
    const revealWorktreeTree = (): void => {
      useAppStore.getState().setSidebarOpen(true)
      setPelagoIdeLeftTab('worktrees')
      setPelagoIdeLeftOpen(true)
      requestPelagoIdeNarrowSheet('left')
    }
    if (state.activeView !== 'terminal') {
      navigateFromRail(() => {
        const current = useAppStore.getState()
        if (current.activeView === 'settings') {
          current.closeSettingsPage()
        }
        void openCodeWorkspaceFromRail(useAppStore, { ensureOpen: true }).then(revealWorktreeTree)
      })
      return
    }
    revealWorktreeTree()
  }

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-pelago-nodrag=""
          data-pelago-ide-workspace-switcher=""
          className="inline-flex h-6 max-w-52 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <FolderGit2 className="size-3.5 shrink-0 text-sidebar-foreground/70" aria-hidden />
          <span className="truncate">{label}</span>
          <ChevronDown className="size-3 shrink-0 text-sidebar-foreground/60" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="start" sideOffset={6} className="w-72">
        <DropdownMenuLabel>{t('pelago.nav.projects', 'Projects')}</DropdownMenuLabel>
        {workspaceItems.map((entry) => {
          const isCurrent =
            entry.id === activeWorktreeId &&
            (!activeExecutionHostId || entry.hostId === activeExecutionHostId)
          const itemLabel =
            entry.branch && entry.name !== entry.branch ? `${entry.name} · ${entry.branch}` : entry.name
          return (
            <DropdownMenuItem
              key={entry.key}
              onSelect={() => reopenRecentWorkspace(entry)}
            >
              {entry.kind === 'git' ? (
                <FolderGit2 className="size-3.5 shrink-0" aria-hidden />
              ) : (
                <Folder className="size-3.5 shrink-0" aria-hidden />
              )}
              <span
                className={
                  isCurrent ? 'min-w-0 flex-1 truncate font-semibold' : 'min-w-0 flex-1 truncate'
                }
              >
                {itemLabel}
              </span>
              {entry.pinned ? <Pin className="size-3 shrink-0 text-primary" aria-hidden /> : null}
              {isCurrent ? <Check className="size-3.5 shrink-0 text-primary" aria-hidden /> : null}
            </DropdownMenuItem>
          )
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void openLocalFolderWithOneStepPicker()}>
          <FolderOpen className="size-3.5 shrink-0" aria-hidden />
          <span>{t('pelago.welcomeHub.openLocalFolder', 'Open Local Folder')}</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() =>
            useAppStore.getState().openModal('add-repo', {
              entryRequest: {
                id: Date.now(),
                kind: 'create',
                hostId: LOCAL_EXECUTION_HOST_ID
              }
            })
          }
        >
          <FolderPlus className="size-3.5 shrink-0" aria-hidden />
          <span>{t('pelago.workspaceHub.newProjectMenu', 'New Folder / Project…')}</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() =>
            useAppStore.getState().openModal('add-repo', {
              entryRequest: {
                id: Date.now(),
                kind: 'clone',
                hostId: activeExecutionHostId ?? LOCAL_EXECUTION_HOST_ID
              }
            })
          }
        >
          <Globe className="size-3.5 shrink-0" aria-hidden />
          <span>{t('pelago.workspaceHub.cloneMenu', 'Clone from URL…')}</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() =>
            useAppStore.getState().openModal('add-repo', {
              entryRequest: {
                id: Date.now(),
                kind: 'remote',
                hostId: LOCAL_EXECUTION_HOST_ID
              }
            })
          }
        >
          <Server className="size-3.5 shrink-0" aria-hidden />
          <span>{t('pelago.workspaceHub.connectRemoteMenu', 'Connect Remote (SSH / Server)…')}</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => useAppStore.getState().openModal('new-workspace-composer')}
        >
          <GitBranchPlus className="size-3.5 shrink-0" aria-hidden />
          <span>{t('pelago.workspaceHub.newWorktreeMenu', 'New Isolated Worktree…')}</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={handleOpenProjectsAndWorktrees}>
          <FolderOpen className="size-3.5 shrink-0" aria-hidden />
          <span>{t('pelago.topbar.openWorktreeTree', 'Git & Worktree tree')}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

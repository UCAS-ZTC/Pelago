// Compact Cursor-style top-left project & worktree switcher dropdown inside the Engineering IDE titlebar.
import { useMemo } from 'react'
import { Check, ChevronDown, Folder, FolderGit2, FolderOpen, FolderPlus, GitBranchPlus, Globe, Server } from 'lucide-react'
import { isBotOrGroupHomeWorkspace } from '@/components/app-rail/pelago-code-workspace-switch'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { activateWorktreeFromSidebar } from '@/lib/workspace/activation/sidebar-worktree-activation'
import { useAppStore } from '@/store/index'
import { repoMatchesHostIdentity } from '@/store/repos/repo-host-identity'
import {
  getWorktreeExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { getFolderWorkspaceHostId } from '../../../shared/folder-workspaces/folder-workspace-host-id'
import { isRepoHidden } from '../../../shared/project/catalog/hidden-projects'
import { getRenderableFolderWorkspaces } from '../../../shared/sidebar-list/folders/folder-workspace-lanes'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { isWorktreeRetiredByRemoval } from '../../../shared/worktree/removal/removal-visibility'
import { setPelagoIdeLeftTab } from './pelago-ide-layout-store'

type SwitcherWorkspaceEntry = {
  id: string
  hostId: ExecutionHostId
  label: string
  kind: 'git' | 'folder'
}

export function PelagoIdeWorkspaceSwitcher({
  activeWorktreeId,
  label
}: {
  activeWorktreeId: string | null
  label: string
}): React.JSX.Element {
  const t = useTranslate()
  const repos = useAppStore((s) => s.repos)
  const worktreesByRepo = useAppStore((s) => s.worktreesByRepo)
  const folderWorkspaces = useAppStore((s) => s.folderWorkspaces)
  const projectGroups = useAppStore((s) => s.projectGroups)
  const activeExecutionHostId = useAppStore((s) => s.activeWorkspaceExecutionHostId)

  const workspaceItems = useMemo<SwitcherWorkspaceEntry[]>(() => {
    const items: SwitcherWorkspaceEntry[] = []
    for (const wt of Object.values(worktreesByRepo).flat()) {
      if (wt.isArchived || isWorktreeRetiredByRemoval(wt)) {
        continue
      }
      const wtHost = wt.hostId ?? LOCAL_EXECUTION_HOST_ID
      const repo = repos.find((r) => repoMatchesHostIdentity(r, wt.repoId, wtHost))
      if (!repo || isRepoHidden(repo)) {
        continue
      }
      const hostId = getWorktreeExecutionHostId(wt, repo)
      if (isBotOrGroupHomeWorkspace(wt.id, hostId)) {
        continue
      }
      const repoName = repo.displayName || wt.displayName
      const branch = (wt.branch || wt.displayName || '').replace(/^refs\/heads\//, '').trim()
      const itemLabel =
        repoName && branch && repoName !== branch ? `${repoName} · ${branch}` : repoName || branch
      items.push({ id: wt.id, hostId, label: itemLabel, kind: 'git' })
    }

    const groups = projectGroups ?? []
    const folders = getRenderableFolderWorkspaces(folderWorkspaces, groups)
    for (const { folderWorkspace } of folders) {
      if (folderWorkspace.isArchived || folderWorkspace.orcadRetained) {
        continue
      }
      const wsKey = folderWorkspaceKey(folderWorkspace.id)
      const hostId = getFolderWorkspaceHostId(folderWorkspace, groups)
      if (isBotOrGroupHomeWorkspace(wsKey, hostId)) {
        continue
      }
      items.push({
        id: wsKey,
        hostId,
        label: folderWorkspace.name || folderWorkspace.folderPath,
        kind: 'folder'
      })
    }
    return items
  }, [folderWorkspaces, projectGroups, repos, worktreesByRepo])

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
          return (
            <DropdownMenuItem
              key={`${entry.hostId}:${entry.id}`}
              onSelect={() => {
                void activateWorktreeFromSidebar(entry.id, entry.hostId)
              }}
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
                {entry.label}
              </span>
              {isCurrent ? <Check className="size-3.5 shrink-0 text-primary" aria-hidden /> : null}
            </DropdownMenuItem>
          )
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() =>
            useAppStore.getState().openModal('add-repo', {
              entryRequest: {
                id: Date.now(),
                kind: 'open',
                hostId: activeExecutionHostId ?? LOCAL_EXECUTION_HOST_ID
              }
            })
          }
        >
          <FolderOpen className="size-3.5 shrink-0" aria-hidden />
          <span>{t('pelago.workspaceHub.openFolderMenu', 'Open Folder / Project…')}</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() =>
            useAppStore.getState().openModal('add-repo', {
              entryRequest: {
                id: Date.now(),
                kind: 'create',
                hostId: activeExecutionHostId ?? LOCAL_EXECUTION_HOST_ID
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
                hostId: activeExecutionHostId ?? LOCAL_EXECUTION_HOST_ID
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
        <DropdownMenuItem
          onSelect={() => {
            useAppStore.getState().setSidebarOpen(true)
            setPelagoIdeLeftTab('worktrees')
          }}
        >
          <FolderOpen className="size-3.5 shrink-0" aria-hidden />
          <span>{t('pelago.topbar.openWorktreeTree', 'Projects & Worktrees')}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// Single flat Project -> Sessions row for Code Simple Mode (Git repos, Folder workspaces, Remote hosts & project context menu).
import { useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  EyeOff,
  Folder,
  FolderGit2,
  GitBranch,
  Plus,
  SlidersHorizontal,
  Trash2
} from 'lucide-react'
import { createNewTerminalTab } from '@/components/terminal/tab-lifecycle/terminal-tab-create'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { resumeEphemeralVmWorkspace } from '@/lib/workspace/activation/sidebar-worktree-activation'
import { activateAndRevealWorktreeWithOutcome } from '@/lib/workspace/activation/worktree-activation'
import { getTranslatedExecutionHostLabel } from '@/runtime/hosts/display/execution-host-label'
import { useAppStore } from '@/store/index'
import {
  getWorktreeExecutionHostId,
  isLocalExecutionHost,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { isFolderRepo } from '../../../../shared/repository/repo-kind'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { setProjectHidden } from './hidden-projects/set-project-hidden'
import { openHeaderCreateComposer } from './worktree-list/rows/header-create-workspace-target'
import { PelagoSimpleWorktreeSessions } from './PelagoSimpleWorktreeSessions'

export function PelagoSimpleProjectRow({
  repo,
  hostId,
  worktrees,
  onSelectSession
}: {
  repo: Repo
  hostId: ExecutionHostId
  worktrees: readonly Worktree[]
  onSelectSession?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const openModal = useAppStore((s) => s.openModal)
  const openSettingsTarget = useAppStore((s) => s.openSettingsTarget)
  const openSettingsPage = useAppStore((s) => s.openSettingsPage)
  const [expanded, setExpanded] = useState(true)
  const folderRepo = isFolderRepo(repo)
  const remoteHost = !isLocalExecutionHost(hostId)
  const hostLabel = remoteHost ? getTranslatedExecutionHostLabel(hostId, t) : null

  const primaryWorktree = worktrees.find((w) => w.isMainWorktree) ?? worktrees[0] ?? null

  const startNewSession = () => {
    if (!primaryWorktree) {
      openHeaderCreateComposer(repo, { pinHost: true })
      return
    }
    const wtHost = getWorktreeExecutionHostId(primaryWorktree, repo, hostId)
    onSelectSession?.()
    const outcome = activateAndRevealWorktreeWithOutcome(primaryWorktree.id, {
      navigationIntent: 'user-open',
      showWorkspaceList: true,
      revealInSidebar: false,
      executionHostId: wtHost,
      providesInitialSurface: true
    })
    if (!('opened' in outcome)) {
      return
    }
    const current = useAppStore.getState()
    if (current.activeView === 'terminal' && current.activeWorktreeId === primaryWorktree.id) {
      createNewTerminalTab(primaryWorktree.id)
    }
    void resumeEphemeralVmWorkspace(primaryWorktree.id)
  }

  const openRepoSettings = () => {
    openSettingsTarget({ pane: 'repo', repoId: repo.id })
    openSettingsPage()
  }

  const removeProject = () => {
    openModal('confirm-remove-folder', {
      repoId: repo.id,
      displayName: repo.displayName,
      hostId
    })
  }

  return (
    <div className="flex flex-col gap-0.5">
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div className="group flex items-center gap-1 rounded-md px-1.5 py-1 text-worktree-sidebar-foreground/85 hover:bg-worktree-sidebar-foreground/6">
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring"
            >
              {expanded ? (
                <ChevronDown className="size-3 shrink-0 text-muted-foreground" aria-hidden />
              ) : (
                <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden />
              )}
              {folderRepo ? (
                <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              ) : (
                <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              )}
              <span className="min-w-0 flex-1 truncate text-xs font-medium">
                {repo.displayName}
              </span>
              {hostLabel ? (
                <span className="max-w-16 shrink-0 truncate rounded bg-worktree-sidebar-foreground/8 px-1 py-0.5 text-3xs text-muted-foreground">
                  {hostLabel}
                </span>
              ) : null}
            </button>

            <div className="flex shrink-0 items-center gap-0.5 can-hover:hidden can-hover:group-hover:flex can-hover:group-focus-within:flex">
              <button
                type="button"
                onClick={startNewSession}
                title={t('ztc.code.simple.newSession', 'New session')}
                aria-label={t('ztc.code.simple.newSessionIn', 'New session in {{name}}', {
                  name: repo.displayName
                })}
                className="flex size-5 items-center justify-center rounded text-muted-foreground outline-none hover:bg-worktree-sidebar-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring"
              >
                <Plus className="size-3.5" />
              </button>
              {!folderRepo ? (
                <button
                  type="button"
                  onClick={() => openHeaderCreateComposer(repo, { pinHost: true })}
                  title={t('ztc.code.simple.newWorktree', 'New git worktree')}
                  aria-label={t('ztc.code.simple.newWorktreeIn', 'New git worktree in {{name}}', {
                    name: repo.displayName
                  })}
                  className="flex size-5 items-center justify-center rounded text-muted-foreground outline-none hover:bg-worktree-sidebar-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring"
                >
                  <GitBranch className="size-3" />
                </button>
              ) : null}
            </div>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-48">
          <ContextMenuItem onSelect={openRepoSettings}>
            <SlidersHorizontal className="size-3.5" />
            {t('auto.components.sidebar.WorktreeList.2cdffbc728', 'Project Settings')}
          </ContextMenuItem>
          {!folderRepo ? (
            <ContextMenuItem onSelect={() => openHeaderCreateComposer(repo, { pinHost: true })}>
              <GitBranch className="size-3.5" />
              {t('ztc.code.simple.newWorktree', 'New git worktree')}
            </ContextMenuItem>
          ) : null}
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => void setProjectHidden([repo], true, repo.displayName)}>
            <EyeOff className="size-3.5" />
            {t('sidebar.hiddenProjects.hideFromSidebar', 'Hide from Sidebar')}
          </ContextMenuItem>
          <ContextMenuItem variant="destructive" onSelect={removeProject}>
            <Trash2 className="size-3.5" />
            {t('auto.components.sidebar.WorktreeList.c83968f87f', 'Remove Project')}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      {expanded ? (
        <div className="flex flex-col gap-0.5">
          {worktrees.length === 0 ? (
            <button
              type="button"
              onClick={() => openHeaderCreateComposer(repo, { pinHost: true })}
              className="flex w-full items-center gap-1.5 rounded-md py-1 pr-2 pl-6 text-left text-2xs text-muted-foreground outline-none hover:bg-worktree-sidebar-foreground/8 hover:text-foreground focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring"
            >
              <Plus className="size-3 shrink-0" aria-hidden />
              <span className="truncate">
                {t('ztc.code.simple.createFirstWorkspace', 'Start workspace')}
              </span>
            </button>
          ) : (
            worktrees.map((worktree) => {
              const isPrimary = primaryWorktree?.id === worktree.id
              return (
                <PelagoSimpleWorktreeSessions
                  key={`${worktree.hostId ?? hostId}:${worktree.id}`}
                  worktreeId={worktree.id}
                  executionHostId={getWorktreeExecutionHostId(worktree, repo, hostId)}
                  runtimeOwnerEnvironmentId={worktree.runtimeOwnerEnvironmentId}
                  branch={worktree.branch}
                  isPrimaryWorktree={isPrimary}
                  showFallbackWhenEmpty
                  onSelectSession={onSelectSession}
                />
              )
            })
          )}
        </div>
      ) : null}
    </div>
  )
}

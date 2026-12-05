// Flat Projects -> Sessions list for Code Simple Mode (host-qualified, folder-workspace safe, zero orphan bot leakage).
import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Folder, FolderPlus, Plus } from 'lucide-react'
import { createNewTerminalTab } from '@/components/terminal/tab-lifecycle/terminal-tab-create'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { activateAndRevealFolderWorkspaceWithOutcome } from '@/lib/workspace/activation/worktree-activation'
import { useAppStore } from '@/store/index'
import { getRepoRowIdentity, worktreeBelongsToHost } from '@/store/repos/repo-host-identity'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import {
  getRepoExecutionHostIdOrDefault,
  getSettingsFocusedExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { getFolderWorkspaceHostId } from '../../../../shared/folder-workspaces/folder-workspace-host-id'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { isRepoHidden } from '../../../../shared/project/catalog/hidden-projects'
import { getRenderableFolderWorkspaces } from '../../../../shared/sidebar-list/folders/folder-workspace-lanes'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { isWorktreeRetiredByRemoval } from '../../../../shared/worktree/removal/removal-visibility'
import type { Worktree } from '../../../../shared/worktree/types'
import { PelagoSimpleProjectRow } from './PelagoSimpleProjectRow'
import { PelagoSimpleWorktreeSessions } from './PelagoSimpleWorktreeSessions'

const EMPTY_PROJECT_GROUPS: readonly never[] = []
const EMPTY_WORKTREES: readonly Worktree[] = []

function PelagoSimpleFolderRow({
  folderWorkspace,
  hostId,
  onSelectSession
}: {
  folderWorkspace: FolderWorkspace
  hostId: ExecutionHostId
  onSelectSession?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(true)
  const wsKey = folderWorkspaceKey(folderWorkspace.id)

  const startNewFolderSession = () => {
    onSelectSession?.()
    const outcome = activateAndRevealFolderWorkspaceWithOutcome(folderWorkspace.id, {
      navigationIntent: 'user-open',
      showWorkspaceList: true,
      executionHostId: hostId,
      providesInitialSurface: true
    })
    if (!('opened' in outcome)) {
      return
    }
    const current = useAppStore.getState()
    if (current.activeView === 'terminal' && current.activeWorktreeId === wsKey) {
      createNewTerminalTab(wsKey)
    }
  }

  return (
    <div className="flex flex-col gap-0.5">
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
          <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-xs font-medium">
            {folderWorkspace.name}
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-0.5 can-hover:hidden can-hover:group-hover:flex can-hover:group-focus-within:flex">
          <button
            type="button"
            onClick={startNewFolderSession}
            title={t('ztc.code.simple.newSession', 'New session')}
            aria-label={t('ztc.code.simple.newSessionIn', 'New session in {{name}}', {
              name: folderWorkspace.name
            })}
            className="flex size-5 items-center justify-center rounded text-muted-foreground outline-none hover:bg-worktree-sidebar-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring"
          >
            <Plus className="size-3.5" />
          </button>
        </div>
      </div>
      {expanded ? (
        <PelagoSimpleWorktreeSessions
          worktreeId={wsKey}
          executionHostId={hostId}
          isPrimaryWorktree
          showFallbackWhenEmpty
          onSelectSession={onSelectSession}
        />
      ) : null}
    </div>
  )
}

export function PelagoSimpleProjectsList({
  onSelectSession
}: {
  onSelectSession?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const repos = useAppStore((s) => s.repos)
  const projectGroups = useAppStore((s) => s.projectGroups ?? EMPTY_PROJECT_GROUPS)
  const activeRuntimeEnvironmentId = useAppStore((s) => s.settings?.activeRuntimeEnvironmentId)
  const openModal = useAppStore((s) => s.openModal)
  const allWorktrees = useAllWorktrees()
  const folderWorkspaces = useAppStore((s) => selectFolderWorkspaces(s))
  const botsEnabled = useBotsEnabled()
  const bots = useBots(botsEnabled)
  const groups = useBotGroups(botsEnabled)

  const defaultHostId = useMemo(
    () => getSettingsFocusedExecutionHostId({ activeRuntimeEnvironmentId }),
    [activeRuntimeEnvironmentId]
  )

  const botHomeKeys = useMemo(() => {
    const keys = new Set<string>()
    for (const bot of bots) {
      keys.add(`${bot.hostId}\0${bot.folderWorkspaceId}`)
    }
    for (const group of groups) {
      keys.add(`${group.hostId}\0${group.folderWorkspaceId}`)
    }
    return keys
  }, [bots, groups])

  const visibleRepos = useMemo(() => repos.filter((repo) => !isRepoHidden(repo)), [repos])

  const worktreesByRepoRowId = useMemo(() => {
    const liveWorktrees = allWorktrees.filter(
      (wt) => !wt.isArchived && !isWorktreeRetiredByRemoval(wt)
    )
    const map = new Map<string, Worktree[]>()
    for (const repo of visibleRepos) {
      const hostId = getRepoExecutionHostIdOrDefault(repo, defaultHostId)
      const rowId = getRepoRowIdentity(repo)
      const matching = liveWorktrees.filter(
        (wt) => wt.repoId === repo.id && worktreeBelongsToHost(wt, hostId)
      )
      if (matching.length > 0) {
        map.set(rowId, matching)
      }
    }
    return map
  }, [allWorktrees, defaultHostId, visibleRepos])

  const standaloneFolders = useMemo(() => {
    // Mirrors WorktreeList's renderable folder lane so orphan or bot-owned folders never leak into Code.
    const renderable = getRenderableFolderWorkspaces(folderWorkspaces, projectGroups)
    return renderable
      .map(({ folderWorkspace }) => ({
        folderWorkspace,
        hostId: getFolderWorkspaceHostId(folderWorkspace, projectGroups)
      }))
      .filter(({ folderWorkspace, hostId }) => {
        if (folderWorkspace.isArchived || folderWorkspace.orcadRetained) {
          return false
        }
        return !botHomeKeys.has(`${hostId}\0${folderWorkspace.id}`)
      })
  }, [botHomeKeys, folderWorkspaces, projectGroups])

  if (visibleRepos.length === 0 && standaloneFolders.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2.5 px-4 py-8 text-center">
        <FolderPlus className="size-6 text-muted-foreground" />
        <div className="text-xs font-medium text-foreground">
          {t('ztc.code.simple.emptyTitle', 'No projects yet')}
        </div>
        <div className="text-3xs text-muted-foreground">
          {t(
            'ztc.code.simple.emptyDesc',
            'Add a local folder or Git repository to start coding with AI sessions.'
          )}
        </div>
        <Button size="xs" onClick={() => openModal('add-repo')}>
          <Plus className="size-3" />
          <span>{t('auto.components.Landing.f9eaa9e12d', 'Add project')}</span>
        </Button>
      </div>
    )
  }

  return (
    <div
      data-pelago-simple-projects=""
      className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-2 pt-1 pb-2"
    >
      {visibleRepos.map((repo) => {
        const hostId = getRepoExecutionHostIdOrDefault(repo, defaultHostId)
        const rowId = getRepoRowIdentity(repo)
        const repoWorktrees = worktreesByRepoRowId.get(rowId) ?? EMPTY_WORKTREES
        return (
          <PelagoSimpleProjectRow
            key={rowId}
            repo={repo}
            hostId={hostId}
            worktrees={repoWorktrees}
            onSelectSession={onSelectSession}
          />
        )
      })}

      {standaloneFolders.length > 0 ? (
        <div className="flex flex-col gap-1 border-t border-worktree-sidebar-border/70 pt-1.5">
          {standaloneFolders.map(({ folderWorkspace, hostId }) => (
            <PelagoSimpleFolderRow
              key={`${hostId}:${folderWorkspace.id}`}
              folderWorkspace={folderWorkspace}
              hostId={hostId}
              onSelectSession={onSelectSession}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

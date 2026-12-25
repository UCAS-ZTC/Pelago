// Up to 6 compact clickable recent workspace quick-open cards on Landing (Git worktrees, folders & remote hosts).
import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { ArrowUpRight, Folder, GitBranch, Server } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { resumeEphemeralVmWorkspace } from '@/lib/workspace/activation/sidebar-worktree-activation'
import {
  activateAndRevealFolderWorkspaceWithOutcome,
  activateAndRevealWorktreeWithOutcome
} from '@/lib/workspace/activation/worktree-activation'
import { useAppStore } from '@/store/index'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { worktreeMatchesHost } from '@/store/slices/worktrees/listing/worktree-host-ownership'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import {
  LOCAL_EXECUTION_HOST_ID,
  getRepoExecutionHostId,
  normalizeHostPart,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { getFolderWorkspaceHostId } from '../../../../../shared/folder-workspaces/folder-workspace-host-id'
import { isRepoHidden } from '../../../../../shared/project/catalog/hidden-projects'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { getRenderableFolderWorkspaces } from '../../../../../shared/sidebar-list/folders/folder-workspace-lanes'
import { isWorktreeRetiredByRemoval } from '../../../../../shared/worktree/removal/removal-visibility'

const MAX_RECENT_CARDS = 6
const EMPTY_PROJECT_GROUPS: readonly never[] = []

type RecentWorkspaceCardItem = {
  key: string
  kind: 'worktree' | 'folder'
  id: string
  title: string
  subtitle: string
  hostId: ExecutionHostId
  isRemote: boolean
  lastUsedAt: number
}

export function LandingRecentWorkspaces({
  repos
}: {
  repos: readonly Repo[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const gitWorkspaceLabel = t('pelago.landing.gitWorkspace', 'Workspace')
  const folderWorkspaceLabel = t('pelago.landing.folderWorkspace', 'Folder')
  const allWorktrees = useAllWorktrees()
  const visibleRepos = useMemo(
    () => repos.filter((repo) => !isRepoHidden(repo) && !repo.orcadRetained),
    [repos]
  )
  const liveWorktrees = useMemo(
    () => allWorktrees.filter((wt) => !wt.isArchived && !isWorktreeRetiredByRemoval(wt)),
    [allWorktrees]
  )
  // Derive a bounded shallow-compared list of top recent worktree visit keys instead of subscribing to the whole lastVisitedAtByWorktreeId map.
  const recentWorktreeVisitEntries = useAppStore(
    useShallow((s) => {
      const visits = s.lastVisitedAtByWorktreeId
      const ranked: { id: string; recency: number }[] = []
      const seen = new Set<string>()
      for (const repo of visibleRepos) {
        const hostId = getRepoExecutionHostId(repo)
        const parsedHost = parseExecutionHostId(hostId)
        const nestedSshId =
          parsedHost?.kind === 'runtime' ? normalizeHostPart(repo.connectionId) : ''
        const expectedNestedHost = nestedSshId ? `ssh:${nestedSshId}` : null
        const matching = liveWorktrees
          .filter((wt) => {
            if (wt.repoId !== repo.id || !worktreeMatchesHost(wt, hostId)) {
              return false
            }
            if (parsedHost?.kind === 'runtime') {
              if (expectedNestedHost) {
                return wt.hostId === expectedNestedHost
              }
              return wt.hostId === undefined || wt.hostId === hostId
            }
            return true
          })
          .map((wt) => ({
            id: wt.id,
            recency: Math.max(visits[wt.id] ?? 0, wt.lastActivityAt ?? 0, wt.createdAt ?? 0)
          }))
          .toSorted((a, b) => b.recency - a.recency)
        for (const item of matching.slice(0, 2)) {
          if (!seen.has(item.id)) {
            seen.add(item.id)
            ranked.push(item)
          }
        }
      }
      ranked.sort((a, b) => b.recency - a.recency || a.id.localeCompare(b.id))
      return ranked.slice(0, MAX_RECENT_CARDS).map((entry) => `${entry.id}\0${entry.recency}`)
    })
  )
  const folderWorkspaces = useAppStore((s) => selectFolderWorkspaces(s))
  const projectGroups = useAppStore((s) => s.projectGroups ?? EMPTY_PROJECT_GROUPS)
  const hasFolders = folderWorkspaces.length > 0
  const botsEnabled = useBotsEnabled()
  const bots = useBots(botsEnabled && hasFolders)
  const groups = useBotGroups(botsEnabled && hasFolders)

  const items = useMemo<RecentWorkspaceCardItem[]>(() => {
    const botHomeKeys = new Set<string>()
    for (const bot of bots) {
      botHomeKeys.add(`${bot.hostId}\0${bot.folderWorkspaceId}`)
    }
    for (const group of groups) {
      botHomeKeys.add(`${group.hostId}\0${group.folderWorkspaceId}`)
    }

    const recentRecencyById = new Map<string, number>()
    for (const entry of recentWorktreeVisitEntries) {
      const sep = entry.indexOf('\0')
      if (sep !== -1) {
        recentRecencyById.set(entry.slice(0, sep), Number(entry.slice(sep + 1)) || 0)
      }
    }
    const entries: RecentWorkspaceCardItem[] = []
    const wtRecency = (wt: { id: string; lastActivityAt?: number; createdAt?: number }): number =>
      recentRecencyById.get(wt.id) ?? Math.max(wt.lastActivityAt ?? 0, wt.createdAt ?? 0)

    const seenWorktreeKeys = new Set<string>()
    for (const repo of visibleRepos) {
      const hostId = getRepoExecutionHostId(repo)
      const parsedHost = parseExecutionHostId(hostId)
      const nestedSshId = parsedHost?.kind === 'runtime' ? normalizeHostPart(repo.connectionId) : ''
      const expectedNestedHost = nestedSshId ? `ssh:${nestedSshId}` : null
      const matching = liveWorktrees
        .filter((wt) => {
          if (wt.repoId !== repo.id || !worktreeMatchesHost(wt, hostId)) {
            return false
          }
          if (parsedHost?.kind === 'runtime') {
            if (expectedNestedHost) {
              return wt.hostId === expectedNestedHost
            }
            return wt.hostId === undefined || wt.hostId === hostId
          }
          return true
        })
        .toSorted((a, b) => wtRecency(b) - wtRecency(a))
      for (const wt of matching.slice(0, 2)) {
        const wtHost = wt.hostId ?? hostId
        const dedupeKey = `wt:${wt.runtimeOwnerEnvironmentId ?? ''}:${wtHost}:${wt.id}`
        if (seenWorktreeKeys.has(dedupeKey)) {
          continue
        }
        seenWorktreeKeys.add(dedupeKey)
        const label = wt.displayName.trim() || repo.displayName
        entries.push({
          key: dedupeKey,
          kind: 'worktree',
          id: wt.id,
          title: label,
          subtitle: label === repo.displayName ? gitWorkspaceLabel : repo.displayName,
          hostId,
          isRemote: hostId !== LOCAL_EXECUTION_HOST_ID || wtHost !== LOCAL_EXECUTION_HOST_ID,
          lastUsedAt: wtRecency(wt)
        })
      }
    }

    // Group folders & projectGroups per execution host so colliding remote ProjectGroup IDs never overwrite each other.
    const groupsByHost = new Map<string, (typeof projectGroups)[number][]>()
    for (const group of projectGroups) {
      const gh = group.executionHostId ?? LOCAL_EXECUTION_HOST_ID
      const list = groupsByHost.get(gh) ?? []
      list.push(group)
      groupsByHost.set(gh, list)
    }
    const foldersByHost = new Map<ExecutionHostId, (typeof folderWorkspaces)[number][]>()
    for (const fw of folderWorkspaces) {
      if (fw.isArchived || fw.orcadRetained) {
        continue
      }
      const fh = fw.executionHostId ?? getFolderWorkspaceHostId(fw, projectGroups)
      const list = foldersByHost.get(fh) ?? []
      list.push(fw)
      foldersByHost.set(fh, list)
    }
    for (const [hostId, hostFolders] of foldersByHost) {
      const hostGroups = groupsByHost.get(hostId) ?? EMPTY_PROJECT_GROUPS
      for (const { folderWorkspace } of getRenderableFolderWorkspaces(hostFolders, hostGroups)) {
        if (botHomeKeys.has(`${hostId}\0${folderWorkspace.id}`)) {
          continue
        }
        entries.push({
          key: `fw:${hostId}:${folderWorkspace.id}`,
          kind: 'folder',
          id: folderWorkspace.id,
          title: folderWorkspace.name,
          subtitle: folderWorkspaceLabel,
          hostId,
          isRemote: hostId !== LOCAL_EXECUTION_HOST_ID,
          lastUsedAt:
            folderWorkspace.lastActivityAt || folderWorkspace.updatedAt || folderWorkspace.createdAt
        })
      }
    }

    return entries
      .toSorted((a, b) => b.lastUsedAt - a.lastUsedAt || a.title.localeCompare(b.title))
      .slice(0, MAX_RECENT_CARDS)
  }, [
    bots,
    folderWorkspaceLabel,
    folderWorkspaces,
    gitWorkspaceLabel,
    groups,
    liveWorktrees,
    projectGroups,
    recentWorktreeVisitEntries,
    visibleRepos
  ])

  if (items.length === 0) {
    return null
  }

  const handleOpen = (item: RecentWorkspaceCardItem): void => {
    const outcome =
      item.kind === 'folder'
        ? activateAndRevealFolderWorkspaceWithOutcome(item.id, {
            navigationIntent: 'user-open',
            executionHostId: item.hostId
          })
        : activateAndRevealWorktreeWithOutcome(item.id, {
            navigationIntent: 'user-open',
            executionHostId: item.hostId
          })
    if ('refused' in outcome) {
      if (!outcome.refused.failureNotified) {
        toast.error(
          t('auto.components.WorktreeJumpPalette.2c38630a01', 'Workspace no longer exists')
        )
      }
      return
    }
    if (item.kind === 'worktree') {
      void resumeEphemeralVmWorkspace(item.id)
    }
  }

  return (
    <section
      data-pelago-landing-recent=""
      aria-label={t('pelago.landing.recentWorkspaces', 'Recent workspaces')}
      className="mt-2 w-full space-y-2"
    >
      <div className="text-center text-3xs font-medium tracking-wide text-muted-foreground uppercase">
        {t('pelago.landing.recentWorkspaces', 'Recent workspaces')}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => handleOpen(item)}
            className="group flex min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border border-border bg-card px-3 py-2.5 text-left shadow-2xs transition-colors hover:border-primary/40 hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
          >
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-muted/40 text-muted-foreground transition-colors group-hover:border-primary/30 group-hover:text-foreground">
              {item.kind === 'folder' ? (
                <Folder className="size-3.5" aria-hidden />
              ) : (
                <GitBranch className="size-3.5" aria-hidden />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-medium text-foreground">
                {item.title}
              </span>
              <span className="flex items-center gap-1 truncate text-3xs text-muted-foreground">
                {item.isRemote ? <Server className="size-2.5 shrink-0" aria-hidden /> : null}
                <span className="truncate">{item.subtitle}</span>
              </span>
            </span>
            <ArrowUpRight
              className="size-3.5 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground motion-reduce:transition-none"
              aria-hidden
            />
          </button>
        ))}
      </div>
    </section>
  )
}

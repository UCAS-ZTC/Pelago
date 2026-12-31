// Pure data & tree-building helpers for PelagoIdeWorkspaceTree.
import { resolveWorktreeOperationRouteForHost } from '@/lib/workspace/ownership/worktree-operation-route'
import { useAppStore } from '@/store/index'
import { repoMatchesHostIdentity } from '@/store/repos/repo-host-identity'
import { worktreeMatchesHost } from '@/store/slices/worktrees/listing/worktree-host-ownership'
import {
  getRepoExecutionHostId,
  normalizeHostPart,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { getFolderWorkspaceHostId } from '../../../shared/folder-workspaces/folder-workspace-host-id'
import type { FolderWorkspace } from '../../../shared/folder-workspaces/folder-workspace-types'
import { isRepoHidden } from '../../../shared/project/catalog/hidden-projects'
import type { ProjectGroup } from '../../../shared/project/groups/project-group-types'
import type { PublicKnownRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { RuntimeClientTarget } from '../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { Repo } from '../../../shared/repository/repo-types'
import { getRenderableFolderWorkspaces } from '../../../shared/sidebar-list/folders/folder-workspace-lanes'
import {
  getHostScopedWorktreeLineageInputs,
  getWorktreeLineageAncestors
} from '../../../shared/sidebar-list/lineage/worktree-lineage-projection'
import { getWorktreeLineageGroupKey } from '../../../shared/sidebar-list/sections/group-keys'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { WorktreeLineage } from '../../../shared/worktree/lineage-types'
import { isWorktreeRetiredByRemoval } from '../../../shared/worktree/removal/removal-visibility'
import type { Worktree } from '../../../shared/worktree/types'
import {
  resolveRecentWorkspaceHostInfo,
  type RecentWorkspaceHostKind
} from './pelago-recent-workspaces'

export type TreeWorktreeNode = {
  wt: Worktree
  branchLabel: string
  /** A name somebody gave it, when it says more than the branch and the project do. */
  ownName: string | null
  hostId: ExecutionHostId
  active: boolean
}

export type TreeProjectNode =
  | {
      kind: 'repo'
      key: string
      repo: Repo
      hostId: ExecutionHostId
      name: string
      items: TreeWorktreeNode[]
    }
  | {
      kind: 'folder'
      key: string
      workspaceId: string
      folder: FolderWorkspace
      hostId: ExecutionHostId
      name: string
      active: boolean
    }

export type EnvSection = {
  hostId: ExecutionHostId
  envKind: RecentWorkspaceHostKind
  title: string
  projects: TreeProjectNode[]
}

export type BranchSwitchTarget = {
  worktree: Worktree
  repo: Repo
  hostId: ExecutionHostId
  branchLabel: string
  clientTarget: RuntimeClientTarget
}

const HOST_SORT_ORDER: Record<RecentWorkspaceHostKind, number> = {
  local: 0,
  wsl: 1,
  ssh: 2,
  server: 3
}

export function stripBranchPrefix(raw: string | null | undefined): string {
  return (raw ?? '')
    .trim()
    .replace(/^refs\/remotes\/[^/]+\//, '')
    .replace(/^refs\/heads\//, '')
    .replace(/^origin\//, '')
    .trim()
}

export function resolveEnvSectionTitle(
  envKind: RecentWorkspaceHostKind,
  label: string,
  labels: { local: string; wsl: string; ssh: string; server: string }
): string {
  if (envKind === 'local') {
    return labels.local
  }
  const prefix =
    envKind === 'wsl' ? labels.wsl : envKind === 'ssh' ? labels.ssh : labels.server
  return label ? `${prefix}: ${label}` : prefix
}

export function resolveRuntimeTargetFor(
  hostId: ExecutionHostId,
  worktreeId: string
): RuntimeClientTarget {
  const route = resolveWorktreeOperationRouteForHost(useAppStore.getState(), worktreeId, hostId)
  if (route?.runtimeEnvironmentId) {
    return { kind: 'environment', environmentId: route.runtimeEnvironmentId }
  }
  const parsed = parseExecutionHostId(hostId)
  if (parsed?.kind === 'runtime') {
    return { kind: 'environment', environmentId: parsed.environmentId }
  }
  return { kind: 'local' }
}

function ownWorkspaceName(wt: Worktree, repo: Repo): string | null {
  const name = wt.displayName.trim()
  const known = [stripBranchPrefix(wt.branch || ''), repo.displayName]
  return name && !known.includes(name) ? name : null
}

export function buildWorkspaceTreeSections(args: {
  repos: readonly Repo[]
  worktrees: readonly Worktree[]
  folders: readonly FolderWorkspace[]
  projectGroups: readonly ProjectGroup[]
  runtimeEnvironments: readonly PublicKnownRuntimeEnvironment[]
  sshTargetLabels: ReadonlyMap<string, string>
  botHomeKeys: ReadonlySet<string>
  activeWorktreeId: string | null
  activeExecutionHostId: ExecutionHostId | null
  hostLabels: { local: string; wsl: string; ssh: string; server: string }
  visibleWorktreeIds?: ReadonlySet<string> | null
  collapsedGroups?: ReadonlySet<string>
  worktreeLineageById?: Readonly<Record<string, WorktreeLineage>>
}): EnvSection[] {
  const byEnv = new Map<ExecutionHostId, EnvSection>()
  const ensureSection = (envId: ExecutionHostId): EnvSection => {
    const existing = byEnv.get(envId)
    if (existing) {
      return existing
    }
    const info = resolveRecentWorkspaceHostInfo(
      envId,
      args.runtimeEnvironments,
      args.sshTargetLabels
    )
    const created: EnvSection = {
      hostId: envId,
      envKind: info.hostKind,
      title: resolveEnvSectionTitle(info.hostKind, info.hostLabel, args.hostLabels),
      projects: []
    }
    byEnv.set(envId, created)
    return created
  }

  for (const repo of args.repos) {
    if (isRepoHidden(repo) || repo.orcadRetained) {
      continue
    }
    const repoHostId = getRepoExecutionHostId(repo)
    const parsedHost = parseExecutionHostId(repoHostId)
    const nestedSsh = parsedHost?.kind === 'runtime' ? normalizeHostPart(repo.connectionId) : null
    const expectedNested = nestedSsh ? `ssh:${nestedSsh}` : null
    const hostWorktrees = args.worktrees.filter((wt) => {
      if (
        wt.isArchived ||
        isWorktreeRetiredByRemoval(wt) ||
        !repoMatchesHostIdentity(repo, wt.repoId, repoHostId) ||
        !worktreeMatchesHost(wt, repoHostId)
      ) {
        return false
      }
      if (
        parsedHost?.kind === 'runtime' &&
        (expectedNested ? wt.hostId !== expectedNested : wt.hostId && wt.hostId !== repoHostId)
      ) {
        return false
      }
      return true
    })
    const lineageInputs =
      args.collapsedGroups && args.collapsedGroups.size > 0 && args.worktreeLineageById
        ? getHostScopedWorktreeLineageInputs(hostWorktrees, args.worktreeLineageById, repoHostId)
        : null
    const repoWorktrees = hostWorktrees
      .filter((wt) => {
        if (
          args.visibleWorktreeIds &&
          wt.id !== args.activeWorktreeId &&
          !args.visibleWorktreeIds.has(wt.id)
        ) {
          return false
        }
        if (lineageInputs && args.collapsedGroups) {
          const ancestors = getWorktreeLineageAncestors(
            wt,
            lineageInputs.lineageById,
            lineageInputs.worktreeMap
          )
          if (
            ancestors.some((ancestor) =>
              args.collapsedGroups!.has(getWorktreeLineageGroupKey(ancestor))
            )
          ) {
            return false
          }
        }
        return true
      })
      .toSorted(
        (a, b) =>
          Number(b.isMainWorktree) - Number(a.isMainWorktree) ||
          a.displayName.localeCompare(b.displayName)
      )
    if (repoWorktrees.length === 0) {
      continue
    }
    ensureSection(repoHostId).projects.push({
      kind: 'repo',
      key: `${repoHostId}:${repo.id}`,
      repo,
      hostId: repoHostId,
      name: repo.displayName || repo.path,
      items: repoWorktrees.map((wt) => ({
        wt,
        hostId: repoHostId,
        branchLabel: stripBranchPrefix(wt.branch || wt.displayName) || wt.displayName,
        ownName: ownWorkspaceName(wt, repo),
        active:
          wt.id === args.activeWorktreeId &&
          (!args.activeExecutionHostId || repoHostId === args.activeExecutionHostId)
      }))
    })
  }

  for (const { folderWorkspace: fw } of getRenderableFolderWorkspaces(
    args.folders,
    args.projectGroups
  )) {
    if (fw.isArchived || fw.orcadRetained) {
      continue
    }
    const envId = getFolderWorkspaceHostId(fw, args.projectGroups)
    if (args.botHomeKeys.has(`${envId}\0${fw.id}`)) {
      continue
    }
    const workspaceId = folderWorkspaceKey(fw.id)
    ensureSection(envId).projects.push({
      kind: 'folder',
      key: `${envId}:${workspaceId}`,
      workspaceId,
      folder: fw,
      hostId: envId,
      name: fw.name || fw.folderPath,
      active:
        workspaceId === args.activeWorktreeId &&
        (!args.activeExecutionHostId || envId === args.activeExecutionHostId)
    })
  }

  return [...byEnv.values()].toSorted(
    (a, b) =>
      HOST_SORT_ORDER[a.envKind] - HOST_SORT_ORDER[b.envKind] || a.title.localeCompare(b.title)
  )
}

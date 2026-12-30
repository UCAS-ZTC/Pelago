// Zero-trust collector and prompt formatter for owner-registered non-bot local workspaces (read-only).
import { stat } from 'node:fs/promises'
import { basename, isAbsolute, resolve } from 'node:path'
import { hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../shared/project/groups/project-group-types'
import type { Repo } from '../../shared/repository/repo-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { realpathAcrossWslDriveMount, windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { botHomeFolder, botsRootFolder, isBotsProjectGroup } from './bot-home'
import { isDisallowedRegisteredProjectPath } from './pelago-registered-project-filter'

export {
  appendRegisteredWorkspacesSection,
  collectRuntimeRegisteredNonBotWorkspaces,
  createStoreRegisteredWorkspacesLister,
  findRegisteredWorkspaceForPath,
  formatRegisteredWorkspacesSection,
  mergeReadonlyAllowedDirs
} from './pelago-registered-workspaces-prompt'

export type RegisteredReadableWorkspace = {
  worktreeId: string
  kind: 'folder' | 'worktree' | 'repo'
  name: string
  rootPath: string
}

export type RegisteredWorkspaceWorktreeRow = {
  id: string
  path: string
  displayName?: string
  branch?: string
  hostId?: string | null
  connectionId?: string | null
  executionHostId?: string | null
  isArchived?: boolean
}

type FolderLike = Pick<
  FolderWorkspace,
  | 'id'
  | 'name'
  | 'folderPath'
  | 'projectGroupId'
  | 'connectionId'
  | 'executionHostId'
  | 'isArchived'
  | 'orcadRetained'
>

type RepoLike = Pick<
  Repo,
  'id' | 'displayName' | 'path' | 'connectionId' | 'executionHostId' | 'hiddenAt' | 'orcadRetained'
>

export type CollectRegisteredWorkspacesInput = {
  bots?: readonly Pick<Bot, 'id' | 'folder' | 'folderWorkspaceId'>[]
  folderWorkspaces?: readonly FolderLike[]
  allFolderWorkspaces?: readonly Pick<FolderWorkspace, 'id' | 'folderPath' | 'projectGroupId'>[]
  projectGroups?: readonly Pick<ProjectGroup, 'id' | 'parentPath' | 'connectionId'>[]
  botGroupHomeFolderIds?: readonly string[]
  repos?: readonly RepoLike[]
  worktrees?: readonly RegisteredWorkspaceWorktreeRow[]
  botsRoot?: string | null
  homeDir?: string | null
  userDataDirs?: readonly string[]
}

function safeDefaultBotsRoot(): string | null {
  if (!hasAppEnvironment()) {
    return null
  }
  try {
    return botsRootFolder()
  } catch {
    return null
  }
}

async function resolveExistingDirRealpath(rawPath: string): Promise<string | null> {
  if (!rawPath || !isAbsolute(rawPath)) {
    return null
  }
  try {
    const real = resolve(await realpathAcrossWslDriveMount(windowsFsPath(rawPath)))
    return (await stat(windowsFsPath(real))).isDirectory() ? real : null
  } catch {
    return null
  }
}

function isRemoteHost(connId?: string | null, hostId?: string | null): boolean {
  return Boolean(connId) || (Boolean(hostId) && hostId !== LOCAL_EXECUTION_HOST_ID)
}

function dedupeKey(absPath: string): string {
  return process.platform === 'win32' ? absPath.toLowerCase() : absPath
}

async function buildExcludedRoots(
  input: CollectRegisteredWorkspacesInput,
  resolvedBotsRoot: string | null,
  excludedFolderIds: ReadonlySet<string>,
  botsProjectGroupIds: ReadonlySet<string>
): Promise<string[]> {
  const rawRoots: string[] = []
  if (resolvedBotsRoot) {
    rawRoots.push(resolve(windowsFsPath(resolvedBotsRoot)))
    for (const bot of input.bots ?? []) {
      if (bot.folder) {
        rawRoots.push(resolve(windowsFsPath(botHomeFolder({ folder: bot.folder }, resolvedBotsRoot))))
      }
    }
  }
  for (const list of [input.folderWorkspaces ?? [], input.allFolderWorkspaces ?? []]) {
    for (const folder of list) {
      const isBotsGroup = folder.projectGroupId ? botsProjectGroupIds.has(folder.projectGroupId) : false
      if (folder.folderPath && (excludedFolderIds.has(folder.id) || isBotsGroup)) {
        rawRoots.push(resolve(windowsFsPath(folder.folderPath)))
      }
    }
  }
  const out = new Set<string>()
  await Promise.all(
    rawRoots.map(async (root) => {
      out.add(root)
      const real = await realpathAcrossWslDriveMount(windowsFsPath(root)).then(resolve, () => null)
      if (real) {
        out.add(real)
      }
    })
  )
  return [...out]
}

function overlapsExcludedRoot(
  lexicalAbs: string,
  realAbs: string,
  excludedRoots: readonly string[]
): boolean {
  return excludedRoots.some(
    (excluded) =>
      isDescendantOrEqual(lexicalAbs, excluded) ||
      isDescendantOrEqual(realAbs, excluded) ||
      isDescendantOrEqual(excluded, lexicalAbs) ||
      isDescendantOrEqual(excluded, realAbs)
  )
}

/** Collects owner-registered local non-bot workspaces (Folder Workspaces, worktrees, repos). */
export async function collectRegisteredNonBotWorkspaces(
  input: CollectRegisteredWorkspacesInput
): Promise<RegisteredReadableWorkspace[]> {
  const resolvedBotsRoot = input.botsRoot !== undefined ? input.botsRoot : safeDefaultBotsRoot()
  const excludedFolderIds = new Set<string>(input.botGroupHomeFolderIds ?? [])
  for (const bot of input.bots ?? []) {
    if (bot.folderWorkspaceId) {
      excludedFolderIds.add(bot.folderWorkspaceId)
    }
  }
  const botsProjectGroupIds = new Set<string>()
  const remoteProjectGroupIds = new Set<string>()
  for (const group of input.projectGroups ?? []) {
    if (group.connectionId) {
      remoteProjectGroupIds.add(group.id)
    }
    if (resolvedBotsRoot && isBotsProjectGroup(group, resolvedBotsRoot)) {
      botsProjectGroupIds.add(group.id)
    }
  }
  const filterOpts = {
    botsRoot: resolvedBotsRoot,
    ...(input.homeDir !== undefined ? { homeDir: input.homeDir } : {}),
    ...(input.userDataDirs !== undefined ? { userDataDirs: input.userDataDirs } : {})
  }
  const excludedRoots = await buildExcludedRoots(
    input,
    resolvedBotsRoot,
    excludedFolderIds,
    botsProjectGroupIds
  )
  const seenPaths = new Set<string>()
  const results: RegisteredReadableWorkspace[] = []

  const tryAdd = async (
    rawPath: string | undefined,
    meta: Omit<RegisteredReadableWorkspace, 'rootPath'>
  ): Promise<void> => {
    const trimmed = rawPath?.trim()
    if (!trimmed || !isAbsolute(trimmed)) {
      return
    }
    if (isDisallowedRegisteredProjectPath(trimmed, filterOpts)) {
      return
    }
    const lexicalAbs = resolve(windowsFsPath(trimmed))
    if (
      isDisallowedRegisteredProjectPath(lexicalAbs, filterOpts) ||
      overlapsExcludedRoot(lexicalAbs, lexicalAbs, excludedRoots)
    ) {
      return
    }
    const realAbs = await resolveExistingDirRealpath(lexicalAbs)
    if (
      !realAbs ||
      isDisallowedRegisteredProjectPath(realAbs, filterOpts) ||
      overlapsExcludedRoot(lexicalAbs, realAbs, excludedRoots)
    ) {
      return
    }
    const key = dedupeKey(realAbs)
    if (!seenPaths.has(key)) {
      seenPaths.add(key)
      results.push({ ...meta, rootPath: realAbs })
    }
  }

  for (const folder of input.folderWorkspaces ?? []) {
    if (
      folder.isArchived ||
      folder.orcadRetained ||
      excludedFolderIds.has(folder.id) ||
      (folder.projectGroupId &&
        (botsProjectGroupIds.has(folder.projectGroupId) ||
          remoteProjectGroupIds.has(folder.projectGroupId))) ||
      isRemoteHost(folder.connectionId, folder.executionHostId)
    ) {
      continue
    }
    await tryAdd(folder.folderPath, {
      worktreeId: folderWorkspaceKey(folder.id),
      kind: 'folder',
      name: folder.name?.trim() || basename(folder.folderPath)
    })
  }
  for (const wt of input.worktrees ?? []) {
    if (
      !wt.isArchived &&
      !isRemoteHost(wt.connectionId, wt.executionHostId ?? wt.hostId)
    ) {
      await tryAdd(wt.path, {
        worktreeId: wt.id,
        kind: 'worktree',
        name: wt.displayName?.trim() || wt.branch?.trim() || basename(wt.path)
      })
    }
  }
  for (const repo of input.repos ?? []) {
    if (
      !repo.orcadRetained &&
      typeof repo.hiddenAt !== 'number' &&
      !isRemoteHost(repo.connectionId, repo.executionHostId)
    ) {
      await tryAdd(repo.path, {
        worktreeId: `${repo.id}::${repo.path}`,
        kind: 'repo',
        name: repo.displayName?.trim() || basename(repo.path)
      })
    }
  }
  return results
}

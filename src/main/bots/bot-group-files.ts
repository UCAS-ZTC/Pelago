// Confined, symlink-safe shared file scanner for War Room workspaces and linked department deliverable zones.
import { resolve } from 'node:path'
import type { BotGroup, BotGroupSharedFileEntry } from '../../shared/bots/bot-group'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { realpathAcrossWslDriveMount, windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { botHomeFolder, botsRootFolder } from './bot-home'
import { listWarRoomDepartmentDeliverableFiles } from './bot-group-deliverable-files'
import {
  DEFAULT_FILE_LIMIT,
  MAX_FILE_LIMIT,
  canonicalPathKey,
  isSafeSingleFolderSegment,
  isStrictAbsolutePath,
  resolveCanonicalDirectory,
  sameCanonicalPath,
  scanConfinedDirectoryFiles,
  type ScannedZoneFile
} from './bot-group-file-scan-core'

type BotGroupFilesRuntime = Pick<
  Partial<OrcaRuntimeService>,
  'listFolderWorkspaces' | 'bots' | 'pelagoOrg'
>

/** Resolves the canonical on-disk directory backing a War Room's shared workspace, or null if unavailable/unsafe. */
export async function resolveBotGroupFolderPath(
  runtime: Pick<Partial<OrcaRuntimeService>, 'listFolderWorkspaces'>,
  group: Pick<BotGroup, 'folder' | 'folderWorkspaceId'>
): Promise<string | null> {
  let realBotsRoot: string | null = null
  try {
    realBotsRoot = resolve(
      await realpathAcrossWslDriveMount(windowsFsPath(resolve(botsRootFolder())))
    )
  } catch {
    realBotsRoot = null
  }

  if (group.folderWorkspaceId) {
    const fw = runtime.listFolderWorkspaces?.().find((entry) => entry.id === group.folderWorkspaceId)
    if (fw) {
      // Fail closed on archived or retained workspaces instead of falling through to `group.folder`.
      if (fw.isArchived || fw.orcadRetained) {
        return null
      }
      if (fw.folderPath?.trim()) {
        const candidate = fw.folderPath.trim()
        const insideBotsRoot =
          realBotsRoot !== null &&
          isStrictAbsolutePath(candidate) &&
          isDescendantOrEqual(resolve(windowsFsPath(candidate)), realBotsRoot)
        const resolved = await resolveCanonicalDirectory(
          candidate,
          insideBotsRoot ? realBotsRoot : null
        )
        if (resolved && realBotsRoot && sameCanonicalPath(resolved, realBotsRoot)) {
          return null
        }
        return resolved
      }
    }
  }
  const safeFolder = group.folder?.trim() ?? ''
  if (!isSafeSingleFolderSegment(safeFolder) || !realBotsRoot) {
    return null
  }
  try {
    const candidate = botHomeFolder({ folder: safeFolder })
    const resolved = await resolveCanonicalDirectory(candidate, realBotsRoot)
    if (resolved && sameCanonicalPath(resolved, realBotsRoot)) {
      return null
    }
    return resolved
  } catch {
    return null
  }
}

export type BotGroupSharedFilesResult = {
  files: BotGroupSharedFileEntry[]
  truncated: boolean
  folderExists: boolean
}

/**
 * Lists non-sensitive, non-symlink files inside a War Room's canonical shared workspace folder
 * and (by default) its linked department shared deliverable zone(s), deduplicated by real path.
 */
export async function listBotGroupSharedFilesForGroup(
  runtime: BotGroupFilesRuntime,
  group: Pick<BotGroup, 'folder' | 'folderWorkspaceId'> & Partial<Pick<BotGroup, 'id' | 'members'>>,
  options?: {
    limit?: number
    sinceMs?: number
    includeFullPath?: boolean
    includeDepartmentDeliverables?: boolean
    authorizedForBotId?: string
    excludeSubdirs?: readonly string[]
    botsRootOverride?: string | null
  }
): Promise<BotGroupSharedFilesResult> {
  const limit = Math.max(
    1,
    Math.min(MAX_FILE_LIMIT, Math.floor(options?.limit ?? DEFAULT_FILE_LIMIT))
  )
  const includeFullPath = options?.includeFullPath === true
  const includeDept = options?.includeDepartmentDeliverables !== false

  const rootDir = await resolveBotGroupFolderPath(runtime, group)
  const merged: ScannedZoneFile[] = []
  let truncated = false

  if (rootDir) {
    const channelRes = await scanConfinedDirectoryFiles(rootDir, {
      sinceMs: options?.sinceMs,
      includeFullPath,
      zone: 'channel',
      excludeSubdirs: options?.excludeSubdirs
    })
    merged.push(...channelRes.files)
    if (channelRes.truncated) {
      truncated = true
    }
  }

  let deptDirExists = false
  if (includeDept && group.id) {
    const deptRes = await listWarRoomDepartmentDeliverableFiles(
      runtime,
      { id: group.id, members: group.members },
      {
        sinceMs: options?.sinceMs,
        includeFullPath,
        authorizedForBotId: options?.authorizedForBotId,
        botsRootOverride: options?.botsRootOverride
      }
    )
    deptDirExists = deptRes.anyDirExists
    merged.push(...deptRes.files)
    if (deptRes.truncated) {
      truncated = true
    }
  }

  if (!rootDir && !deptDirExists && merged.length === 0) {
    return { files: [], truncated: false, folderExists: false }
  }

  // Deduplicate by canonical real path (channel entry wins if a folder somehow overlaps).
  const seen = new Set<string>()
  const deduped: BotGroupSharedFileEntry[] = []
  for (const item of merged) {
    const key = canonicalPathKey(item.canonicalPath)
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    deduped.push(item.entry)
  }

  deduped.sort(
    (left, right) =>
      right.updatedAt - left.updatedAt ||
      (left.zone ?? 'channel').localeCompare(right.zone ?? 'channel') ||
      left.relativePath.localeCompare(right.relativePath)
  )
  const overLimit = deduped.length > limit
  return {
    files: deduped.slice(0, limit),
    truncated: truncated || overLimit,
    folderExists: Boolean(rootDir || deptDirExists)
  }
}

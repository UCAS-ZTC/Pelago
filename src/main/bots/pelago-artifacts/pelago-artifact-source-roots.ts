// Workspace root resolution and cross-bot home isolation helpers for Pelago Verified Artifacts.
import { resolve, sep } from 'node:path'
import { parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import {
  ZTC_SHARED_FOLDER_NAME,
  ztcBotSharedMemoryEnabled
} from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  realpathAcrossWslDriveMount,
  windowsFsPath
} from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { botGroupRoomOfSession, loadedBotGroupHomeFolderIds } from '../bot-group-runtime'
import { botHomeFolder, botsRootFolder } from '../bot-home'
import { resolveSharedDeliverableZonesForBot } from '../pelago-shared-deliverables'
import {
  collectRuntimeRegisteredNonBotWorkspaces,
  type RegisteredReadableWorkspace
} from '../pelago-registered-workspaces'

export function isInsideArtifactRoot(rootReal: string, candidateReal: string): boolean {
  const normRoot = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal
  const normCand = process.platform === 'win32' ? candidateReal.toLowerCase() : candidateReal
  if (normCand === normRoot) {
    return true
  }
  const prefix = normRoot.endsWith(sep) ? normRoot : `${normRoot}${sep}`
  return normCand.startsWith(prefix)
}

export function findMostSpecificArtifactRoot(
  roots: readonly string[],
  candidateReal: string
): string | null {
  let best: string | null = null
  for (const root of roots) {
    if (isInsideArtifactRoot(root, candidateReal) && (!best || root.length > best.length)) {
      best = root
    }
  }
  return best
}

export async function resolveWorktreeRootPath(
  runtime: OrcaRuntimeService,
  worktreeId: string | null | undefined,
  isAgentCaller: boolean,
  callerBotId: string | null | undefined,
  callerSessionId?: string | null
): Promise<string | null> {
  if (!worktreeId) {
    return null
  }
  const parsed = parseWorkspaceKey(worktreeId)
  if (parsed?.type === 'folder') {
    if (isAgentCaller) {
      const bots = runtime.bots?.list?.() ?? []
      const otherBotHome = bots.some(
        (b) => b.folderWorkspaceId === parsed.folderWorkspaceId && b.id !== callerBotId
      )
      if (otherBotHome) {
        throw new Error('Agents cannot read files from another bot home folder workspace.')
      }
      // Block cross-War-Room folder access unless the calling session is an active member of that room.
      const groupFolderIds = loadedBotGroupHomeFolderIds(runtime)
      if (groupFolderIds.includes(parsed.folderWorkspaceId)) {
        const activeRoom = callerSessionId
          ? botGroupRoomOfSession(runtime, callerSessionId)
          : null
        const authorizedRoomFolder =
          activeRoom &&
          activeRoom.group.folderWorkspaceId === parsed.folderWorkspaceId &&
          (!callerBotId || activeRoom.group.members.some((m) => m.botId === callerBotId))
        if (!authorizedRoomFolder) {
          throw new Error('Agents cannot read files from another War Room channel workspace.')
        }
      }
    }
    const folders = runtime.listFolderWorkspaces?.() ?? []
    const folder = folders.find((entry) => entry.id === parsed.folderWorkspaceId)
    if (isAgentCaller && (folder?.isArchived || folder?.orcadRetained)) {
      throw new Error('Agents cannot read files from archived or retained workspaces.')
    }
    return folder?.folderPath ?? null
  }
  const targetWorktreeId = parsed?.type === 'worktree' ? parsed.worktreeId : worktreeId
  try {
    const { worktrees } = await runtime.listManagedWorktrees(undefined, Number.MAX_SAFE_INTEGER)
    const hit = worktrees.find((wt) => wt.id === targetWorktreeId || wt.id === worktreeId)
    if (hit?.path) {
      return hit.path
    }
  } catch {
    // Worktree catalog unavailable; fall through.
  }
  return null
}

/** Resolves allowed workspace, bot-home, shared-brain, shared-deliverable, and owner-registered non-bot workspace roots. */
export async function resolveArtifactAllowedRoots(args: {
  runtime: OrcaRuntimeService
  worktreeId: string | null | undefined
  isAgentCaller: boolean
  callerBotId: string | null | undefined
  callerSessionId?: string | null
  actsForOwner?: boolean
  botFolder: string | null
  includeSharedBrain?: boolean
}): Promise<{
  worktreeRoot: string | null
  botOwnRoot: string | null
  allowedRoots: string[]
  registeredWorkspaces: RegisteredReadableWorkspace[]
}> {
  const {
    runtime,
    worktreeId,
    isAgentCaller,
    callerBotId,
    callerSessionId,
    actsForOwner,
    botFolder,
    includeSharedBrain = true
  } = args
  const rawWtRoot = await resolveWorktreeRootPath(
    runtime,
    worktreeId,
    isAgentCaller,
    callerBotId,
    callerSessionId
  )
  if (worktreeId && !rawWtRoot) {
    throw new Error(`Workspace "${worktreeId}" could not be resolved.`)
  }
  const botsRoot = botsRootFolder()
  const rawBotRoot = botFolder ? botHomeFolder({ folder: botFolder }, botsRoot) : null
  const callerBot = callerBotId
    ? (runtime.bots?.list?.().find((b) => b.id === callerBotId) ?? null)
    : null
  const allowRegisteredWorkspaces = isAgentCaller && Boolean(callerBot) && actsForOwner === true
  const allowSharedZones = isAgentCaller && Boolean(callerBot) && actsForOwner === true
  const [departments, registeredWorkspaces] = await Promise.all([
    allowSharedZones && runtime.pelagoOrg?.listDepartments
      ? runtime.pelagoOrg.listDepartments().catch(() => [])
      : Promise.resolve([]),
    allowRegisteredWorkspaces
      ? collectRuntimeRegisteredNonBotWorkspaces(runtime, {
          botGroupHomeFolderIds: loadedBotGroupHomeFolderIds(runtime),
          botsRoot
        }).catch(() => [])
      : Promise.resolve([])
  ])
  const sharedZones = allowSharedZones
    ? await resolveSharedDeliverableZonesForBot({
        bot: callerBot,
        actsForOwner: true,
        sessionId: callerSessionId ?? undefined,
        departments,
        botsRoot,
        ensureDirs: false
      }).catch(() => [])
    : []
  const sharedBrainDirs: string[] = []
  if (includeSharedBrain) {
    if (!isAgentCaller) {
      sharedBrainDirs.push(resolve(botsRoot, ZTC_SHARED_FOLDER_NAME))
    } else {
      // Confine agent callers strictly to shared memory/skills subdirs rather than exposing `_shared/*.sqlite` / policy files.
      if (!callerBot || ztcBotSharedMemoryEnabled(callerBot)) {
        sharedBrainDirs.push(resolve(botsRoot, ZTC_SHARED_FOLDER_NAME, 'memory'))
      }
      sharedBrainDirs.push(resolve(botsRoot, ZTC_SHARED_FOLDER_NAME, 'skills'))
    }
  }
  const candidates: string[] = [
    ...(rawWtRoot ? [rawWtRoot] : []),
    ...(rawBotRoot ? [rawBotRoot] : []),
    ...sharedBrainDirs,
    ...sharedZones.map((zone) => zone.rootPath)
  ]
  const settled = await Promise.all(
    candidates.map((dir) =>
      realpathAcrossWslDriveMount(windowsFsPath(dir)).then(resolve, () => null)
    )
  )
  const worktreeRoot = rawWtRoot ? (settled[0] ?? null) : null
  const botOwnRoot = rawBotRoot ? (settled[rawWtRoot ? 1 : 0] ?? null) : null
  if (worktreeId && !worktreeRoot) {
    throw new Error(`Workspace root directory for "${worktreeId}" does not exist.`)
  }
  const seen = new Set<string>()
  const allowedRoots: string[] = []
  for (const root of [...settled, ...registeredWorkspaces.map((ws) => ws.rootPath)]) {
    if (!root) {
      continue
    }
    const key = process.platform === 'win32' ? root.toLowerCase() : root
    if (!seen.has(key)) {
      seen.add(key)
      allowedRoots.push(root)
    }
  }
  return { worktreeRoot, botOwnRoot, allowedRoots, registeredWorkspaces }
}

export async function assertNotInOtherBotHome(
  runtime: OrcaRuntimeService,
  callerBotId: string | null | undefined,
  realCandidate: string,
  callerSessionId?: string | null
): Promise<void> {
  const bots = runtime.bots?.list?.() ?? []
  const folders = runtime.listFolderWorkspaces?.() ?? []
  const folderPathById = new Map(folders.map((f) => [f.id, f.folderPath]))
  const botsRoot = botsRootFolder()
  const otherBotDirs: string[] = []
  for (const b of bots) {
    if (b.id === callerBotId) {
      continue
    }
    if (b.folder) {
      otherBotDirs.push(botHomeFolder({ folder: b.folder }, botsRoot))
    }
    const fwPath = b.folderWorkspaceId ? folderPathById.get(b.folderWorkspaceId) : undefined
    if (fwPath) {
      otherBotDirs.push(fwPath)
    }
  }
  // Also block War Room channel folders that the calling session does not belong to.
  const activeRoomFolderId = callerSessionId
    ? (botGroupRoomOfSession(runtime, callerSessionId)?.group.folderWorkspaceId ?? null)
    : null
  for (const groupFolderId of loadedBotGroupHomeFolderIds(runtime)) {
    if (activeRoomFolderId && groupFolderId === activeRoomFolderId) {
      continue
    }
    const fwPath = folderPathById.get(groupFolderId)
    if (fwPath) {
      otherBotDirs.push(fwPath)
    }
  }
  const otherRealDirs = await Promise.all(
    otherBotDirs.map((dir) =>
      realpathAcrossWslDriveMount(windowsFsPath(dir)).then(resolve, () => null)
    )
  )
  if (otherRealDirs.some((dir) => dir !== null && isInsideArtifactRoot(dir, realCandidate))) {
    throw new Error('Agents cannot read files inside another bot or War Room directory.')
  }
}

// Lightweight active-host lookup for group channel metadata (purpose/kind) by bot-group member sessionId.
import { isBotGroupMemberSession } from '../../../shared/bots/bot-group'
import { botHomeFolder } from '../bot-home'

export function resolveSafeGroupFolderPath(
  listFolderWorkspaces:
    | (() => readonly { id: string; folderPath?: string; isArchived?: boolean; orcadRetained?: unknown }[])
    | undefined,
  group: { folder?: string; folderWorkspaceId?: string }
): string | null {
  if (group.folderWorkspaceId) {
    const fw = listFolderWorkspaces?.().find((entry) => entry.id === group.folderWorkspaceId)
    if (fw) {
      // Fail closed when the bound War Room folder workspace is archived or retained.
      if (fw.isArchived || fw.orcadRetained) {
        return null
      }
      if (fw.folderPath?.trim()) {
        return fw.folderPath.trim()
      }
    }
  }
  const safeFolder = group.folder?.trim()
  if (
    safeFolder &&
    !safeFolder.includes('..') &&
    !safeFolder.includes('/') &&
    !safeFolder.includes('\\') &&
    !safeFolder.includes('\0')
  ) {
    return botHomeFolder({ folder: safeFolder })
  }
  return null
}

export type PelagoActiveGroupContext = {
  groupId: string
  groupName: string
  purpose: string | null
  kind: string
  customKindLabel: string | null
  folderPath?: string | null
  folderWorkspaceId?: string | null
  memberBotIds?: readonly string[]
}

type GroupContextResolver = (sessionId: string) => Promise<PelagoActiveGroupContext | null>

let activeResolver: GroupContextResolver | null = null

export function registerPelagoGroupContextResolver(resolver: GroupContextResolver): () => void {
  activeResolver = resolver
  return () => {
    if (activeResolver === resolver) {
      activeResolver = null
    }
  }
}

export async function resolveActivePelagoGroupContext(
  sessionId: string | undefined
): Promise<PelagoActiveGroupContext | null> {
  if (!sessionId || !isBotGroupMemberSession(sessionId) || !activeResolver) {
    return null
  }
  return activeResolver(sessionId).catch(() => null)
}

export function bindPelagoGroupContextResolver(deps: {
  isDisposed: () => boolean
  findRoom: (
    sessionId: string
  ) => {
    group: {
      id: string
      name: string
      folder?: string
      folderWorkspaceId?: string
      members?: readonly { botId: string }[]
    }
  } | null
  resolveGroupFolderPath?: (group: {
    id: string
    name: string
    folder?: string
    folderWorkspaceId?: string
  }) => string | null
  getGroupMeta: (groupId: string) => Promise<{
    purpose?: string | null
    kind?: string
    customKindLabel?: string | null
  } | null>
}): () => void {
  return registerPelagoGroupContextResolver(async (sessionId) => {
    if (deps.isDisposed()) {
      return null
    }
    const room = deps.findRoom(sessionId)
    if (!room) {
      return null
    }
    const meta = await deps.getGroupMeta(room.group.id)
    const folderPath = deps.resolveGroupFolderPath?.(room.group) ?? null
    return {
      groupId: room.group.id,
      groupName: room.group.name,
      purpose: meta?.purpose ?? null,
      kind: meta?.kind ?? 'squad',
      customKindLabel: meta?.customKindLabel ?? null,
      folderPath,
      folderWorkspaceId: room.group.folderWorkspaceId ?? null,
      ...(room.group.members
        ? { memberBotIds: room.group.members.map((member) => member.botId) }
        : {})
    }
  })
}

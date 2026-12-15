// Lightweight active-host lookup for group channel metadata (purpose/kind) by bot-group member sessionId.
import { isBotGroupMemberSession } from '../../../shared/bots/bot-group'

export type PelagoActiveGroupContext = {
  groupId: string
  groupName: string
  purpose: string | null
  kind: string
  customKindLabel: string | null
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
  findRoom: (sessionId: string) => { group: { id: string; name: string } } | null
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
    return {
      groupId: room.group.id,
      groupName: room.group.name,
      purpose: meta?.purpose ?? null,
      kind: meta?.kind ?? 'squad',
      customKindLabel: meta?.customKindLabel ?? null
    }
  })
}

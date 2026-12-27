// A new bot's record before its home exists: its id, defaults, and what an import made it from.
import { randomUUID } from 'node:crypto'
import { randomMascotAvatar } from '../../shared/bot-avatar'
import type { Bot } from '../../shared/bot-types'
import type { BotImportedFrom } from '../../shared/bots/bot-import'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { BotCreateParams } from '../../shared/rpc-contract/bots-params'

/** What a new bot keeps of the import it was made by; the reply itself goes in its home. */
function importedFrom({
  reply,
  ...from
}: NonNullable<BotCreateParams['importFrom']>): BotImportedFrom {
  return { ...from, ...(reply?.trim() ? { reply: true } : {}) }
}

export function newBotRecord(
  input: BotCreateParams,
  now: number
): Omit<Bot, 'folder' | 'folderWorkspaceId'> {
  return {
    id: randomUUID(),
    name: input.name,
    hostId: LOCAL_EXECUTION_HOST_ID,
    agent: input.agent ?? 'pelago-direct',
    ...(input.launch ? { launch: input.launch } : {}),
    ...(input.modelFabric ? { modelFabric: input.modelFabric } : {}),
    ...(input.permissionMode ? { permissionMode: input.permissionMode } : {}),
    ...(input.google !== undefined ? { google: input.google } : {}),
    ...(input.hostMcpServers !== undefined ? { hostMcpServers: input.hostMcpServers } : {}),
    ...(input.disabledHostMcpIds?.length
      ? { disabledHostMcpIds: [...new Set(input.disabledHostMcpIds)] }
      : {}),
    ...(input.webAccessEnabled !== undefined ? { webAccessEnabled: input.webAccessEnabled } : {}),
    avatar: input.avatar === undefined ? randomMascotAvatar(null) : input.avatar,
    ...(input.avatarColor ? { avatarColor: input.avatarColor } : {}),
    ...(input.avatarOutfit ? { avatarOutfit: input.avatarOutfit } : {}),
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    chatSessionId: null,
    ...(input.skipFirstRun ? {} : { firstRun: true }),
    ...(input.botLanguage ? { botLanguage: input.botLanguage } : {}),
    ...(input.templateNameShown ? { templateNameShown: input.templateNameShown } : {}),
    ...(input.importFrom ? { importedFrom: importedFrom(input.importFrom) } : {}),
    linear: null,
    github: null,
    createdAt: now,
    updatedAt: now
  }
}

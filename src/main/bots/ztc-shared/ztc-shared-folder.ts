// Path helpers and idempotent folder initialization for ~/.pelago/bots/_shared.
import { join } from 'node:path'
import {
  buildLocalizedSharedMemorySeed,
  buildLocalizedSharedSoulSeed,
  ZTC_SHARED_FOLDER_NAME,
  ZTC_SHARED_MEMORY_FILE,
  ZTC_SHARED_SOUL_FILE
} from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { botsRootFolder, localBotHomeFilesystem, type BotHomeFilesystem } from '../bot-home'

export function ztcSharedBotsFolder(botsRoot: string = botsRootFolder()): string {
  return join(botsRoot, ZTC_SHARED_FOLDER_NAME)
}

export function ztcSharedSkillsFolder(botsRoot: string = botsRootFolder()): string {
  return join(ztcSharedBotsFolder(botsRoot), 'skills')
}

/** Idempotently initializes ~/.pelago/bots/_shared without overwriting user-edited files. */
export async function ensureZtcSharedBotFolder(
  fs: Pick<BotHomeFilesystem, 'makeDirectory' | 'writeText'> = localBotHomeFilesystem,
  botsRoot: string = botsRootFolder(),
  locale?: string
): Promise<string> {
  const folder = ztcSharedBotsFolder(botsRoot)
  await fs.makeDirectory(join(folder, 'memory'))
  await fs.makeDirectory(join(folder, 'skills'))
  // `exclusive: true` guarantees existing user-edited SOUL.md / MEMORY.md are never overwritten.
  await fs.writeText(join(folder, ZTC_SHARED_SOUL_FILE), buildLocalizedSharedSoulSeed(locale), {
    exclusive: true
  })
  await fs.writeText(join(folder, ZTC_SHARED_MEMORY_FILE), buildLocalizedSharedMemorySeed(locale), {
    exclusive: true
  })
  return folder
}

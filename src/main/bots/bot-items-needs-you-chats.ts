// Fail-closed read of chat IDs that currently have open Needs-you items: absence is empty, unreadable is null.
import { access } from 'node:fs/promises'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import { botItemsStoreFile } from './bot-items-input'
import type { BotItemsRemote } from './bot-items-ops'
import { warn } from './bot-items-runtime'

export type BotItemsNeedsYouSource = {
  openedStore?: () => Pick<BotItemsRemote, 'needsYouChatIds'> | null
  store?: (startUsageLimitWaits?: boolean) => Pick<BotItemsRemote, 'needsYouChatIds'>
  needsYouChatIds?: (botId: string) => Promise<string[] | null>
}

export type ReadBotItemsNeedsYouOptions = {
  accessFn?: (path: string) => Promise<void>
  storePath?: string
  isCurrentPath?: () => boolean
}

/** Reads open Needs-you chat IDs for `botId`; returns `[]` only when the items DB genuinely does not exist, and `null` on any read/access failure. */
export async function readBotItemsNeedsYouChatIds(
  botItems: BotItemsNeedsYouSource,
  botId: string,
  options: ReadBotItemsNeedsYouOptions = {}
): Promise<string[] | null> {
  if (botItems.needsYouChatIds) {
    try {
      return await botItems.needsYouChatIds(botId)
    } catch (error) {
      warn(error)
      return null
    }
  }
  let store = botItems.openedStore?.() ?? null
  if (!store) {
    const path = options.storePath ?? botItemsStoreFile(getProfileUserDataPath())
    const isCurrentPath =
      options.isCurrentPath ?? (() => path === botItemsStoreFile(getProfileUserDataPath()))
    const checkAccess = options.accessFn ?? ((target: string) => access(target))
    try {
      await checkAccess(path)
    } catch (error) {
      if (isDefinitiveAbsence(error)) {
        return []
      }
      warn(error)
      return null
    }
    if (!isCurrentPath()) {
      return null
    }
    try {
      store = botItems.store?.(false) ?? null
    } catch (error) {
      warn(error)
      return null
    }
    if (!store) {
      return null
    }
  }
  try {
    return await store.needsYouChatIds(botId)
  } catch (error) {
    warn(error)
    return null
  }
}

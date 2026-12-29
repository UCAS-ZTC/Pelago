// Fail-closed host reader for one employee's delegation chat states: missing DB is empty, unreadable DB is null.
import { access } from 'node:fs/promises'
import { isDefinitiveAbsence } from '../../../shared/errors/definitive-filesystem-absence'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import {
  EMPTY_BOT_DELEGATION_CHAT_STATES,
  type BotDelegationChatStates
} from './pelago-delegation-chat-states'
import { pelagoOrgStoreFile, type PelagoOrgRemote } from './pelago-org-ops'

export type PelagoOrgDelegationStatesSource = {
  store?: () => Pick<PelagoOrgRemote, 'readBotDelegationChatStates'>
  readBotDelegationChatStates?: (botId: string) => Promise<BotDelegationChatStates | null>
}

export type ReadPelagoOrgDelegationStatesOptions = {
  accessFn?: (path: string) => Promise<void>
  storePath?: string
  isCurrentPath?: () => boolean
}

/** Reads delegation chat states for `botId`; returns empty only when the org DB does not exist, and `null` on any read/access failure. */
export async function readPelagoOrgDelegationChatStates(
  org: PelagoOrgDelegationStatesSource,
  botId: string,
  options: ReadPelagoOrgDelegationStatesOptions = {}
): Promise<BotDelegationChatStates | null> {
  if (org.readBotDelegationChatStates) {
    try {
      return await org.readBotDelegationChatStates(botId)
    } catch (error) {
      console.warn('[pelago-org] delegation chat states read failed', error)
      return null
    }
  }
  if (!org.store) {
    return EMPTY_BOT_DELEGATION_CHAT_STATES
  }
  const path = options.storePath ?? pelagoOrgStoreFile(getProfileUserDataPath())
  const isCurrentPath =
    options.isCurrentPath ?? (() => path === pelagoOrgStoreFile(getProfileUserDataPath()))
  const checkAccess = options.accessFn ?? ((target: string) => access(target))
  try {
    await checkAccess(path)
  } catch (error) {
    if (isDefinitiveAbsence(error)) {
      return EMPTY_BOT_DELEGATION_CHAT_STATES
    }
    console.warn('[pelago-org] delegation chat states access failed', error)
    return null
  }
  if (!isCurrentPath()) {
    return null
  }
  try {
    return await org.store().readBotDelegationChatStates(botId)
  } catch (error) {
    console.warn('[pelago-org] delegation chat states query failed', error)
    return null
  }
}

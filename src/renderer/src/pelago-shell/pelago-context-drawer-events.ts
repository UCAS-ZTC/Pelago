// Event/registry bridge connecting bot/group links, avatar pills, and settings links to Pelago's live drawer & sheet hosts.
import { useSyncExternalStore } from 'react'
import type { Bot } from '../../../shared/bot-types'
import type { BotSettingsPlace } from '@/components/bots/bot-settings-open'

export type PelagoContextDrawerOpenIntent = {
  tab?: 'overview' | 'item' | 'chats'
}

type DrawerOpenListener = (intent: PelagoContextDrawerOpenIntent) => void
const drawerOpenListeners = new Set<DrawerOpenListener>()

export function subscribePelagoContextDrawerOpen(listener: DrawerOpenListener): () => void {
  drawerOpenListeners.add(listener)
  return () => drawerOpenListeners.delete(listener)
}

export function requestPelagoContextDrawerOpen(
  intent: PelagoContextDrawerOpenIntent = {}
): boolean {
  if (drawerOpenListeners.size === 0) {
    return false
  }
  drawerOpenListeners.forEach((listener) => listener(intent))
  return true
}

let chatsTabBotId: string | null = null
const chatsTabListeners = new Set<() => void>()

function setChatsTabBotId(botId: string | null): void {
  if (chatsTabBotId !== botId) {
    chatsTabBotId = botId
    chatsTabListeners.forEach((listener) => listener())
  }
}

/** Opens the drawer on this employee's chats; false where no drawer lives. The request waits for a
 *  drawer that is still closed or shows another employee. */
export function requestPelagoDrawerChats(botId: string): boolean {
  setChatsTabBotId(botId)
  if (requestPelagoContextDrawerOpen({ tab: 'chats' })) {
    return true
  }
  setChatsTabBotId(null)
  return false
}

export function clearPelagoDrawerChatsRequest(): void {
  setChatsTabBotId(null)
}

/** Whether somebody asked for this employee's chats and no drawer has shown them yet. */
export function usePelagoDrawerChatsRequested(botId: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      chatsTabListeners.add(listener)
      return () => chatsTabListeners.delete(listener)
    },
    () => chatsTabBotId === botId
  )
}

export type PelagoBotSettingsSheetRequest = {
  bot: Bot
  place: BotSettingsPlace | undefined
  seq: number
}

let sheetHostCount = 0
let sheetRequest: PelagoBotSettingsSheetRequest | null = null
let sheetSeq = 0
const sheetListeners = new Set<() => void>()

function emitSheetChange(): void {
  sheetListeners.forEach((listener) => listener())
}

export function registerPelagoBotSettingsSheetHost(): () => void {
  sheetHostCount += 1
  return () => {
    sheetHostCount = Math.max(0, sheetHostCount - 1)
    if (sheetHostCount === 0 && sheetRequest !== null) {
      sheetRequest = null
      emitSheetChange()
    }
  }
}

export function isPelagoBotSettingsSheetHosted(): boolean {
  return sheetHostCount > 0
}

export function openPelagoBotSettingsSheet(bot: Bot, place?: BotSettingsPlace): boolean {
  if (sheetHostCount === 0) {
    return false
  }
  sheetSeq += 1
  sheetRequest = { bot, place, seq: sheetSeq }
  emitSheetChange()
  return true
}

export function closePelagoBotSettingsSheet(): void {
  if (sheetRequest === null) {
    return
  }
  sheetRequest = null
  emitSheetChange()
}

export function usePelagoBotSettingsSheetRequest(): PelagoBotSettingsSheetRequest | null {
  return useSyncExternalStore(
    (listener) => {
      sheetListeners.add(listener)
      return () => sheetListeners.delete(listener)
    },
    () => sheetRequest
  )
}

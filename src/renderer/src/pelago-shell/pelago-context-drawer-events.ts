// Event/registry bridge connecting bot/group links, avatar pills, and settings links to Pelago's live drawer & sheet hosts.
import { useSyncExternalStore } from 'react'
import type { Bot } from '../../../shared/bot-types'
import {
  botSettingsLinkPlace,
  type BotSettingsLink,
  setBotSettingsPlace
} from '@/components/bots/settings-view/bot-settings-place'
import { isSameBot } from '@/lib/bot-hosts'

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
  place: BotSettingsLink | undefined
  /** What had focus when the drawer was asked for; closing gives it back. */
  opener: HTMLElement | null
}

/** Resolves true when the drawer may close or show another employee. */
type SheetLeaveGuard = () => Promise<boolean>

let sheetHostCount = 0
let sheetRequest: PelagoBotSettingsSheetRequest | null = null
let sheetLeaveGuard: SheetLeaveGuard | null = null
let askingToLeave = false
/** Who was asked for while the question about the shown employee's changes stood open. */
let requestAfterLeave: PelagoBotSettingsSheetRequest | null = null
const sheetListeners = new Set<() => void>()

function setSheetRequest(next: PelagoBotSettingsSheetRequest | null): void {
  sheetRequest = next
  setBotSettingsPlace('sheet', next ? botSettingsLinkPlace(next.bot.id, next.place) : null)
  sheetListeners.forEach((listener) => listener())
}

/** A menu item is gone once its menu closes, so the button that opened the menu stands for it. */
function readOpener(): HTMLElement | null {
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || active === document.body) {
    return null
  }
  const menu = active.closest('[role="menu"]')
  const trigger = menu?.getAttribute('aria-labelledby')
  return menu ? (trigger ? document.getElementById(trigger) : null) : active
}

async function askToLeave(): Promise<boolean> {
  if (askingToLeave) {
    return false
  }
  askingToLeave = true
  try {
    return sheetLeaveGuard ? await sheetLeaveGuard() : true
  } finally {
    askingToLeave = false
  }
}

export function registerPelagoBotSettingsSheetHost(): () => void {
  sheetHostCount += 1
  return () => {
    sheetHostCount = Math.max(0, sheetHostCount - 1)
    if (sheetHostCount === 0 && sheetRequest !== null) {
      setSheetRequest(null)
    }
  }
}

/** The shown employee's settings answer here before the drawer leaves them. */
export function registerPelagoBotSettingsSheetGuard(guard: SheetLeaveGuard): () => void {
  sheetLeaveGuard = guard
  return () => {
    if (sheetLeaveGuard === guard) {
      sheetLeaveGuard = null
    }
  }
}

/** Opens the drawer on this employee, asking first when another one has unsaved changes; false where no drawer lives. */
export function openPelagoBotSettingsSheet(bot: Bot, place?: BotSettingsLink): boolean {
  if (sheetHostCount === 0) {
    return false
  }
  const next = { bot, place, opener: readOpener() }
  if (sheetRequest === null || isSameBot(sheetRequest.bot, bot)) {
    // A link inside the drawer moves within it; closing still returns to what opened the drawer.
    setSheetRequest(sheetRequest ? { ...next, opener: sheetRequest.opener } : next)
    return true
  }
  requestAfterLeave = next
  void askToLeave().then((allowed) => {
    if (allowed && requestAfterLeave) {
      setSheetRequest(requestAfterLeave)
    }
    if (!askingToLeave) {
      requestAfterLeave = null
    }
  })
  return true
}

export function closePelagoBotSettingsSheet(): void {
  if (sheetRequest !== null) {
    setSheetRequest(null)
  }
}

/** Closes the drawer unless the owner keeps unsaved changes; true once no drawer is open. */
export async function requestPelagoBotSettingsSheetClose(): Promise<boolean> {
  if (sheetRequest === null) {
    return true
  }
  if (!(await askToLeave())) {
    return false
  }
  closePelagoBotSettingsSheet()
  return true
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

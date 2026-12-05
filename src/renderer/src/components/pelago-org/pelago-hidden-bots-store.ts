// Local-only store for hiding active bots from the Team sidebar without pausing or stopping them.
import { useSyncExternalStore } from 'react'
import { botRefKey, type BotRef } from '@/lib/bot-hosts'

const STORAGE_KEY = 'pelago.hiddenActiveBots.v1'

let hiddenKeys: ReadonlySet<string> = loadInitialHiddenKeys()
const listeners = new Set<() => void>()

function loadInitialHiddenKeys(): ReadonlySet<string> {
  if (typeof window === 'undefined') {
    return new Set()
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return new Set()
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return new Set()
    }
    return new Set(parsed.filter((entry): entry is string => typeof entry === 'string'))
  } catch {
    return new Set()
  }
}

function persist(next: ReadonlySet<string>): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]))
  } catch {
    // Ignore storage quota / private-browsing failures; keep in-memory state responsive.
  }
}

function emit(): void {
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): ReadonlySet<string> {
  return hiddenKeys
}

export function usePelagoHiddenBotKeys(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function togglePelagoBotSidebarHidden(bot: BotRef): boolean {
  const key = botRefKey(bot)
  const next = new Set(hiddenKeys)
  const nowHidden = !next.has(key)
  if (nowHidden) {
    next.add(key)
  } else {
    next.delete(key)
  }
  hiddenKeys = next
  persist(next)
  emit()
  return nowHidden
}

export function isPelagoBotSidebarHidden(bot: BotRef, keys: ReadonlySet<string>): boolean {
  return keys.has(botRefKey(bot))
}

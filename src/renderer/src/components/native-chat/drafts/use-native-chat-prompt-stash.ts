// Per-conversation Prompt Stash (Ctrl/Cmd+S) with reversible swap/restore and sessionStorage persistence.
import { useCallback, useSyncExternalStore } from 'react'

const STORAGE_KEY = 'pelago.composer.prompt-stash.v1'
const MAX_STASH_SCOPES = 64

const listeners = new Set<() => void>()

function readStore(): Record<string, string> {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return {}
    }
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return {}
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v.trim().length > 0) {
        out[k] = v
      }
    }
    return out
  } catch {
    return {}
  }
}

let store: Record<string, string> = readStore()

function writeStore(next: Record<string, string>): void {
  const entries = Object.entries(next)
  store =
    entries.length > MAX_STASH_SCOPES
      ? Object.fromEntries(entries.slice(entries.length - MAX_STASH_SCOPES))
      : next
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(store))
    }
  } catch {
    // Ignore quota/sandboxed storage errors.
  }
  for (const listener of listeners) {
    listener()
  }
}

export function readPromptStash(scopeKey: string): string | null {
  return store[scopeKey] ?? null
}

/** Stashes current draft (reversibly swapping with any prior stash) and returns the next composer draft. */
export function stashOrSwapPromptDraft(scopeKey: string, currentDraft: string): {
  changed: boolean
  nextDraft: string
  stashed: string | null
} {
  const existing = store[scopeKey] ?? null
  const hasCurrent = currentDraft.trim().length > 0
  if (!hasCurrent && !existing) {
    return { changed: false, nextDraft: currentDraft, stashed: null }
  }
  const next = { ...store }
  if (hasCurrent) {
    next[scopeKey] = currentDraft
  } else {
    delete next[scopeKey]
  }
  writeStore(next)
  return {
    changed: true,
    nextDraft: existing ?? '',
    stashed: hasCurrent ? currentDraft : null
  }
}

export function clearPromptStash(scopeKey: string): void {
  if (!(scopeKey in store)) {
    return
  }
  const next = { ...store }
  delete next[scopeKey]
  writeStore(next)
}

export function resetPromptStashForTests(): void {
  writeStore({})
}

export function useNativeChatPromptStash(scopeKey: string): {
  stashedText: string | null
  toggleStash: (currentDraft: string) => { changed: boolean; nextDraft: string; stashed: string | null }
  restoreStash: (currentDraft: string) => { changed: boolean; nextDraft: string }
  dismissStash: () => void
} {
  const stashedText = useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => store[scopeKey] ?? null,
    () => null
  )

  const toggleStash = useCallback(
    (currentDraft: string) => stashOrSwapPromptDraft(scopeKey, currentDraft),
    [scopeKey]
  )

  const restoreStash = useCallback(
    (currentDraft: string) => {
      const existing = store[scopeKey] ?? null
      if (!existing) {
        return { changed: false, nextDraft: currentDraft }
      }
      const res = stashOrSwapPromptDraft(scopeKey, currentDraft)
      return { changed: res.changed, nextDraft: res.nextDraft }
    },
    [scopeKey]
  )

  const dismissStash = useCallback(() => clearPromptStash(scopeKey), [scopeKey])

  return { stashedText, toggleStash, restoreStash, dismissStash }
}

// For 30 days, who comes by an old way is told once where the page is now: after a link into a part of Settings that is
// gone, or after looking for a page by its former name.
import { useSyncExternalStore } from 'react'
import type { PelagoPlace } from './pelago-page-places'

const SINCE_KEY = 'pelago.movedPages.since'
const SHOWN_FOR_MS = 30 * 24 * 3_600_000

/** What the owner called the page, and where it is now. */
export type PelagoMovedNoteValue = { formerName: string; place: PelagoPlace }

let note: PelagoMovedNoteValue | null = null
const listeners = new Set<() => void>()

function set(next: PelagoMovedNoteValue | null): void {
  note = next
  for (const listener of listeners) {
    listener()
  }
}

function isStillNew(now: number): boolean {
  try {
    const since = Number(window.localStorage.getItem(SINCE_KEY))
    if (since > 0) {
      return now - since < SHOWN_FOR_MS
    }
    window.localStorage.setItem(SINCE_KEY, String(now))
    return true
  } catch {
    // Nothing can be kept here: better no line than one that never ends.
    return false
  }
}

export function noteMovedPage(formerName: string, place: PelagoPlace, now = Date.now()): void {
  if (isStillNew(now)) {
    set({ formerName, place })
  }
}

export function clearMovedPageNote(): void {
  if (note) {
    set(null)
  }
}

export function useMovedPageNote(): PelagoMovedNoteValue | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => note,
    () => null
  )
}

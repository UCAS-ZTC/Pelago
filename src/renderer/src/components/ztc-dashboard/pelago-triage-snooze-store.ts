// Reactive local snooze & settled-items store for Pelago 3-tier attention triage (preserving BotItems snooze).
import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'pelago.triage.state.v1'
export const DEFAULT_TRIAGE_SNOOZE_MS = 2 * 60 * 60_000

export type PelagoTriageLocalState = {
  snoozedUntilById: Record<string, number>
  settledIds: string[]
}

export type PelagoTriageSnapshot = {
  snoozedUntilById: ReadonlyMap<string, number>
  settledItemIds: ReadonlySet<string>
}

const listeners = new Set<() => void>()

function readStorage(): PelagoTriageLocalState {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { snoozedUntilById: {}, settledIds: [] }
    }
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return { snoozedUntilById: {}, settledIds: [] }
    }
    const parsed = JSON.parse(raw) as Partial<PelagoTriageLocalState>
    const now = Date.now()
    const snoozedUntilById: Record<string, number> = {}
    if (parsed.snoozedUntilById && typeof parsed.snoozedUntilById === 'object') {
      for (const [id, until] of Object.entries(parsed.snoozedUntilById)) {
        if (typeof until === 'number' && Number.isFinite(until) && until > now) {
          snoozedUntilById[id] = until
        }
      }
    }
    const settledIds = Array.isArray(parsed.settledIds)
      ? parsed.settledIds.filter((x): x is string => typeof x === 'string').slice(-500)
      : []
    return { snoozedUntilById, settledIds }
  } catch {
    return { snoozedUntilById: {}, settledIds: [] }
  }
}

function buildSnapshot(state: PelagoTriageLocalState): PelagoTriageSnapshot {
  return {
    snoozedUntilById: new Map(Object.entries(state.snoozedUntilById)),
    settledItemIds: new Set(state.settledIds)
  }
}

let rawState: PelagoTriageLocalState = readStorage()
let currentSnapshot: PelagoTriageSnapshot = buildSnapshot(rawState)

function persistAndEmit(next: PelagoTriageLocalState): void {
  rawState = next
  currentSnapshot = buildSnapshot(next)
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    }
  } catch {
    // Ignore restricted/quota storage failures; keep in-memory state responsive.
  }
  for (const listener of listeners) {
    listener()
  }
}

export function snoozeTriageItem(itemId: string, untilMs = Date.now() + DEFAULT_TRIAGE_SNOOZE_MS): void {
  persistAndEmit({
    ...rawState,
    snoozedUntilById: { ...rawState.snoozedUntilById, [itemId]: untilMs }
  })
}

export function unsnoozeTriageItem(itemId: string): void {
  if (!(itemId in rawState.snoozedUntilById)) {
    return
  }
  const next = { ...rawState.snoozedUntilById }
  delete next[itemId]
  persistAndEmit({ ...rawState, snoozedUntilById: next })
}

export function settleTriageItems(itemIds: readonly string[]): string[] {
  const existing = new Set(rawState.settledIds)
  const newlySettled: string[] = []
  for (const id of itemIds) {
    if (!existing.has(id)) {
      existing.add(id)
      newlySettled.push(id)
    }
  }
  if (newlySettled.length === 0) {
    return []
  }
  persistAndEmit({ ...rawState, settledIds: [...existing].slice(-500) })
  return newlySettled
}

export function unsettleTriageItems(itemIds: readonly string[]): void {
  const drop = new Set(itemIds)
  const next = rawState.settledIds.filter((id) => !drop.has(id))
  if (next.length === rawState.settledIds.length) {
    return
  }
  persistAndEmit({ ...rawState, settledIds: next })
}

export function resetPelagoTriageStoreForTests(): void {
  persistAndEmit({ snoozedUntilById: {}, settledIds: [] })
}

export function usePelagoTriageLocalState(): PelagoTriageSnapshot {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => currentSnapshot,
    () => currentSnapshot
  )
}

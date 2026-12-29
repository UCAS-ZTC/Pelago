// Lightweight external-store navigation request targeting a specific Pelago Org Governance Rail tab/section.
import { useSyncExternalStore } from 'react'

export type PelagoOrgRailTab = 'overview' | 'approvals' | 'finops'
export type PelagoOrgRailFocusSection = 'proposals' | 'delegations'

export type PelagoOrgRailNavigationRequest = {
  tab: PelagoOrgRailTab
  focus?: PelagoOrgRailFocusSection
  nonce: number
}

let pendingRequest: PelagoOrgRailNavigationRequest | null = null
let nextNonce = 1
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

export function requestPelagoOrgRailNavigation(input: {
  tab: PelagoOrgRailTab
  focus?: PelagoOrgRailFocusSection
}): void {
  pendingRequest = {
    tab: input.tab,
    ...(input.focus ? { focus: input.focus } : {}),
    nonce: nextNonce++
  }
  emit()
}

export function consumePelagoOrgRailNavigation(nonce: number): void {
  if (pendingRequest?.nonce !== nonce) {
    return
  }
  pendingRequest = null
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function usePendingPelagoOrgRailNavigation(): PelagoOrgRailNavigationRequest | null {
  return useSyncExternalStore(
    subscribe,
    () => pendingRequest,
    () => null
  )
}

export type PelagoOrgStandingNavigationRequest = { nonce: number }

let pendingStanding: PelagoOrgStandingNavigationRequest | null = null
const standingListeners = new Set<() => void>()

function emitStanding(): void {
  for (const listener of standingListeners) {
    listener()
  }
}

/** Requests expanding the governance card and "Allowed without asking" list on the Organization page. */
export function requestPelagoOrgStandingNavigation(): void {
  pendingStanding = { nonce: nextNonce++ }
  emitStanding()
}

export function consumePelagoOrgStandingNavigation(nonce: number): void {
  if (pendingStanding?.nonce !== nonce) {
    return
  }
  pendingStanding = null
  emitStanding()
}

function subscribeStanding(listener: () => void): () => void {
  standingListeners.add(listener)
  return () => {
    standingListeners.delete(listener)
  }
}

export function usePendingPelagoOrgStandingNavigation(): PelagoOrgStandingNavigationRequest | null {
  return useSyncExternalStore(
    subscribeStanding,
    () => pendingStanding,
    () => null
  )
}

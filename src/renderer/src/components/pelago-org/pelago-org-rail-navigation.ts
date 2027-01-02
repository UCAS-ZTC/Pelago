// Lightweight external-store navigation request targeting a specific Pelago Org Governance Rail tab/section/item.
import { useSyncExternalStore } from 'react'

export type PelagoOrgRailTab = 'overview' | 'approvals' | 'finops'
export type PelagoOrgRailFocusSection = 'proposals' | 'delegations'
export type PelagoOrgRailJumpTarget = { kind: 'bot' | 'dept'; id: string }
export type PelagoOrgItemFocusTarget = {
  kind: 'delegation' | 'proposal'
  id: string
  nonce: number
}

export type PelagoOrgRailNavigationRequest = {
  tab: PelagoOrgRailTab
  focus?: PelagoOrgRailFocusSection
  jump?: PelagoOrgRailJumpTarget
  delegationId?: string
  proposalId?: string
  nonce: number
}

let pendingRequest: PelagoOrgRailNavigationRequest | null = null
let pendingItemFocus: PelagoOrgItemFocusTarget | null = null
let pendingInProgress: number | null = null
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
  jump?: PelagoOrgRailJumpTarget
  delegationId?: string
  proposalId?: string
  /** Shows only the tasks in progress, as the count the owner clicked on. */
  onlyInProgress?: boolean
}): void {
  const nonce = nextNonce++
  pendingRequest = {
    tab: input.tab,
    ...(input.focus ? { focus: input.focus } : {}),
    ...(input.jump ? { jump: input.jump } : {}),
    ...(input.delegationId ? { delegationId: input.delegationId } : {}),
    ...(input.proposalId ? { proposalId: input.proposalId } : {}),
    nonce
  }
  if (input.delegationId) {
    pendingItemFocus = { kind: 'delegation', id: input.delegationId, nonce }
  } else if (input.proposalId) {
    pendingItemFocus = { kind: 'proposal', id: input.proposalId, nonce }
  } else {
    pendingItemFocus = null
  }
  pendingInProgress = input.onlyInProgress ? nonce : null
  emit()
}

/** The request to show only tasks in progress; the list takes it over and clears it. */
export function usePendingInProgressFilter(): number | null {
  return useSyncExternalStore(
    subscribe,
    () => pendingInProgress,
    () => null
  )
}

export function consumeInProgressFilter(nonce: number): void {
  if (pendingInProgress !== nonce) {
    return
  }
  pendingInProgress = null
  emit()
}

export function consumePelagoOrgRailNavigation(nonce: number): void {
  if (pendingRequest?.nonce !== nonce) {
    return
  }
  pendingRequest = null
  emit()
}

export function consumePelagoOrgItemFocus(nonce: number): void {
  if (pendingItemFocus?.nonce !== nonce) {
    return
  }
  pendingItemFocus = null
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

export function usePendingPelagoOrgItemFocus(): PelagoOrgItemFocusTarget | null {
  return useSyncExternalStore(
    subscribe,
    () => pendingItemFocus,
    () => null
  )
}

/** `botId`: only what applies to this employee is shown first. */
export type PelagoOrgStandingNavigationRequest = { nonce: number; botId?: string }

let pendingStanding: PelagoOrgStandingNavigationRequest | null = null
const standingListeners = new Set<() => void>()

function emitStanding(): void {
  for (const listener of standingListeners) {
    listener()
  }
}

/** Asks for the permission record, which is under "Policies & Knowledge > Approval rules". A caller that still opens the
 *  Organization page is brought there by the dashboard. */
export function requestPelagoOrgStandingNavigation(input: { botId?: string } = {}): void {
  pendingStanding = { nonce: nextNonce++, ...(input.botId ? { botId: input.botId } : {}) }
  emitStanding()
}

/** Adds whose records are meant to a request that is open and does not say so itself. */
export function namePelagoOrgStandingEmployee(botId: string): void {
  if (pendingStanding && !pendingStanding.botId) {
    pendingStanding = { ...pendingStanding, botId }
    emitStanding()
  }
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

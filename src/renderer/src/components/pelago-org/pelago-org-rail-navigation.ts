// Lightweight external-store navigation request targeting a specific Pelago Org Governance Rail tab/section.
import { useSyncExternalStore } from 'react'

export type PelagoOrgRailTab = 'overview' | 'approvals' | 'finops'
export type PelagoOrgRailFocusSection = 'proposals' | 'delegations'
export type PelagoOrgRailJumpTarget = { kind: 'bot' | 'dept'; id: string }

export type PelagoOrgRailNavigationRequest = {
  tab: PelagoOrgRailTab
  focus?: PelagoOrgRailFocusSection
  jump?: PelagoOrgRailJumpTarget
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
  jump?: PelagoOrgRailJumpTarget
}): void {
  pendingRequest = {
    tab: input.tab,
    ...(input.focus ? { focus: input.focus } : {}),
    ...(input.jump ? { jump: input.jump } : {}),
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

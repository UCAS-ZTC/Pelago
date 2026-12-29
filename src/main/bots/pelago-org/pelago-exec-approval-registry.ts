// Process-wide in-memory waiter registry bridging suspended execution tool calls to durable governance proposals.
import type { PelagoExecutionGovernanceAction } from '../../../shared/ztc-bots/pelago-governance-contract'
import { isSameVaultCall } from '../../../shared/ztc-bots/pelago-credential-vault-calls'
import type { VaultStandingCallRequest } from '../pelago-vault/pelago-credential-vault-owner-words'
import {
  isSameApprovalMatter,
  ownTaskOf,
  type ApprovalMatter
} from './pelago-matter-approval-grants'

export type ExecutionApprovalDecision = {
  approved: boolean
  interrupted?: boolean
  note?: string | null
  /** The manager who answered; absent when the owner did. */
  managerBotId?: string
}

type PendingExecutionWaiter = {
  proposalId: string
  sessionId: string
  botId: string
  delegationId: string | null
  action: PelagoExecutionGovernanceAction
  fingerprint: string
  createdAt: number
  /** Set when one approval may cover the whole matter this request belongs to. */
  matter?: ApprovalMatter
  /** Set when the owner may allow this call of a saved service for good. */
  vaultCall?: VaultStandingCallRequest
  resolve: (decision: ExecutionApprovalDecision) => void
}

const waitersByProposalId = new Map<string, PendingExecutionWaiter>()
const pendingSessionListeners = new Map<string, Set<(hasPending: boolean) => void>>()

function notifySessionPendingChanged(sessionId: string): void {
  const listeners = pendingSessionListeners.get(sessionId)
  if (!listeners || listeners.size === 0) {
    return
  }
  const hasPending = hasPendingExecutionApprovalForSession(sessionId)
  for (const listener of Array.from(listeners)) {
    try {
      listener(hasPending)
    } catch {
      // Ignore listener errors.
    }
  }
}

/** Subscribes to execution-approval pending transitions for `sessionId` (used by stream watchdog pause/resume). */
export function onExecutionApprovalPendingChanged(
  sessionId: string,
  listener: (hasPending: boolean) => void
): () => void {
  let set = pendingSessionListeners.get(sessionId)
  if (!set) {
    set = new Set()
    pendingSessionListeners.set(sessionId, set)
  }
  set.add(listener)
  return () => {
    set?.delete(listener)
    if (set && set.size === 0) {
      pendingSessionListeners.delete(sessionId)
    }
  }
}

/** Registers a suspended tool call waiting on a durable governance proposal; resolves once on decision or abort. */
export function registerExecutionApprovalWaiter(input: {
  proposalId: string
  sessionId: string
  botId: string
  delegationId?: string | null
  action: PelagoExecutionGovernanceAction
  fingerprint: string
  matter?: ApprovalMatter
  vaultCall?: VaultStandingCallRequest
  signal?: AbortSignal
}): { promise: Promise<ExecutionApprovalDecision>; cancel: () => void } {
  let settled = false
  let resolveFn!: (decision: ExecutionApprovalDecision) => void

  const promise = new Promise<ExecutionApprovalDecision>((resolve) => {
    resolveFn = resolve
  })

  const cleanup = (): void => {
    waitersByProposalId.delete(input.proposalId)
    if (input.signal) {
      input.signal.removeEventListener('abort', onAbort)
    }
    notifySessionPendingChanged(input.sessionId)
  }

  const finish = (decision: ExecutionApprovalDecision): void => {
    if (settled) {
      return
    }
    settled = true
    cleanup()
    resolveFn(decision)
  }

  const onAbort = (): void => {
    finish({ approved: false, interrupted: true, note: 'Session ended or canceled before approval.' })
  }

  if (input.signal?.aborted) {
    return {
      promise: Promise.resolve({
        approved: false,
        interrupted: true,
        note: 'Session ended or canceled before approval.'
      }),
      cancel: () => undefined
    }
  }

  waitersByProposalId.set(input.proposalId, {
    proposalId: input.proposalId,
    sessionId: input.sessionId,
    botId: input.botId,
    delegationId: input.delegationId ?? null,
    action: input.action,
    fingerprint: input.fingerprint,
    createdAt: Date.now(),
    ...(input.matter ? { matter: input.matter } : {}),
    ...(input.vaultCall ? { vaultCall: input.vaultCall } : {}),
    resolve: finish
  })
  notifySessionPendingChanged(input.sessionId)

  if (input.signal) {
    input.signal.addEventListener('abort', onAbort, { once: true })
  }

  return {
    promise,
    cancel: () => finish({ approved: false, interrupted: true, note: 'Execution wait canceled.' })
  }
}

/** Resolves a live waiting tool call when the owner approves or rejects its governance proposal. */
export function resolveExecutionApprovalWaiter(
  proposalId: string,
  decision: ExecutionApprovalDecision
): boolean {
  const waiter = waitersByProposalId.get(proposalId)
  if (!waiter) {
    return false
  }
  waiter.resolve(decision)
  return true
}

/** Returns whether a specific execution governance proposal still has a live waiting session. */
export function hasPendingExecutionApprovalWaiter(proposalId: string): boolean {
  return waitersByProposalId.has(proposalId)
}

/** Returns metadata for a live pending execution approval waiter (used for TOCTOU fingerprint checks). */
export function getPendingExecutionApprovalWaiter(proposalId: string): {
  sessionId: string
  botId: string
  delegationId: string | null
  action: PelagoExecutionGovernanceAction
  fingerprint: string
  createdAt: number
  matter?: ApprovalMatter
  vaultCall?: VaultStandingCallRequest
} | null {
  const w = waitersByProposalId.get(proposalId)
  if (!w) {
    return null
  }
  return {
    sessionId: w.sessionId,
    botId: w.botId,
    delegationId: w.delegationId,
    action: w.action,
    fingerprint: w.fingerprint,
    createdAt: w.createdAt,
    ...(w.matter ? { matter: w.matter } : {}),
    ...(w.vaultCall ? { vaultCall: w.vaultCall } : {})
  }
}

/** Requests now waiting that an approval of `matter` also answers. */
export function pendingProposalIdsForMatter(matter: ApprovalMatter): string[] {
  return Array.from(waitersByProposalId.values())
    .filter((w) =>
      [w.matter, w.matter && ownTaskOf(w.matter)].some(
        (waiting) => waiting && isSameApprovalMatter(waiting, matter)
      )
    )
    .map((w) => w.proposalId)
}

/** Requests now waiting, of any employee, for the call the owner just allowed for good. */
export function pendingProposalIdsForVaultCall(request: VaultStandingCallRequest): string[] {
  return Array.from(waitersByProposalId.values())
    .filter(
      ({ vaultCall }) =>
        vaultCall?.entryId === request.entryId &&
        vaultCall.entryUpdatedAt === request.entryUpdatedAt &&
        isSameVaultCall(vaultCall.call, request.call)
    )
    .map((w) => w.proposalId)
}

/** True when any session in `sessionIds` currently has an execution tool call paused for Founder approval. */
export function hasPendingExecutionApprovalForSession(
  sessionIdOrIds: string | readonly string[]
): boolean {
  if (waitersByProposalId.size === 0) {
    return false
  }
  const set =
    typeof sessionIdOrIds === 'string' ? new Set([sessionIdOrIds]) : new Set(sessionIdOrIds)
  for (const w of waitersByProposalId.values()) {
    if (set.has(w.sessionId)) {
      return true
    }
  }
  return false
}

/** True when `delegationId` currently has an execution tool call paused for Founder approval. */
export function hasPendingExecutionApprovalForDelegation(delegationId: string): boolean {
  if (!delegationId || waitersByProposalId.size === 0) {
    return false
  }
  for (const w of waitersByProposalId.values()) {
    if (w.delegationId === delegationId) {
      return true
    }
  }
  return false
}

/** Cancels all pending execution approval waiters bound to a closed/aborted session and returns their proposal IDs. */
export function cancelExecutionApprovalsForSession(
  sessionId: string,
  note = 'Session ended before approval.'
): string[] {
  const canceled: string[] = []
  for (const w of Array.from(waitersByProposalId.values())) {
    if (w.sessionId === sessionId) {
      canceled.push(w.proposalId)
      w.resolve({ approved: false, interrupted: true, note })
    }
  }
  return canceled
}

/** Cancels all pending execution approval waiters bound to a paused/deleted bot. */
export function cancelExecutionApprovalsForBot(
  botId: string,
  note = 'Employee became unavailable before approval.'
): string[] {
  const canceled: string[] = []
  for (const w of Array.from(waitersByProposalId.values())) {
    if (w.botId === botId) {
      canceled.push(w.proposalId)
      w.resolve({ approved: false, interrupted: true, note })
    }
  }
  return canceled
}

/** Cancels all pending execution approval waiters bound to a canceled delegation. */
export function cancelExecutionApprovalsForDelegation(
  delegationId: string,
  note = 'Delegation was canceled before approval.'
): string[] {
  const canceled: string[] = []
  for (const w of Array.from(waitersByProposalId.values())) {
    if (w.delegationId === delegationId) {
      canceled.push(w.proposalId)
      w.resolve({ approved: false, interrupted: true, note })
    }
  }
  return canceled
}

/** Test-only cleanup helper. */
export function clearExecutionApprovalWaitersForTests(): void {
  for (const w of Array.from(waitersByProposalId.values())) {
    w.resolve({ approved: false, interrupted: true, note: 'Test reset.' })
  }
  waitersByProposalId.clear()
}

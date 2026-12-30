// Process-wide in-memory waiter registry bridging suspended execution tool calls to durable governance proposals.
import type { PelagoApprovalBoundary } from '../../../shared/ztc-bots/pelago-approval-boundary'
import type { PelagoGovernanceAction } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { StandingOfferGrant } from '../../pelago-direct/pelago-direct-standing-approval'
import type { VaultStandingCallRequest } from '../pelago-vault/pelago-credential-vault-owner-words'
import type { ApprovalMatter } from './pelago-matter-approval-grants'
import {
  cancelProposalSubscribersWhere,
  findPendingProposalIdsForMatter,
  findPendingProposalIdsForStandingOffer,
  findPendingProposalIdsForVaultCall,
  hasPendingSubscriberForDelegation,
  hasPendingSubscriberForSessions,
  matchesJoinableProposal,
  type ExecutionApprovalDecision,
  type ExecutionApprovalWaiterHandle,
  type PendingExecutionProposal,
  type PendingExecutionReady
} from './pelago-exec-approval-queries'

export type {
  ExecutionApprovalDecision,
  ExecutionApprovalWaiterHandle,
  PendingExecutionReady
} from './pelago-exec-approval-queries'

const waitersByProposalId = new Map<string, PendingExecutionProposal>()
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

function attachSubscriber(
  proposal: PendingExecutionProposal,
  input: { sessionId: string; botId: string; delegationId: string | null; signal?: AbortSignal }
): ExecutionApprovalWaiterHandle {
  let settled = false
  let lastWaiter = false
  let resolveFn!: (decision: ExecutionApprovalDecision) => void
  const id = Symbol('waiter')
  const promise = new Promise<ExecutionApprovalDecision>((resolve) => {
    resolveFn = resolve
  })
  const cleanup = (): void => {
    input.signal?.removeEventListener('abort', onAbort)
  }
  const finish = (decision: ExecutionApprovalDecision): void => {
    if (settled) {
      return
    }
    settled = true
    cleanup()
    if (proposal.subscribers.delete(id) && proposal.subscribers.size === 0) {
      if (waitersByProposalId.get(proposal.proposalId) === proposal) {
        waitersByProposalId.delete(proposal.proposalId)
        lastWaiter = decision.interrupted === true
      }
    }
    notifySessionPendingChanged(input.sessionId)
    resolveFn(decision)
  }
  const onAbort = (): void => {
    finish({ approved: false, interrupted: true, note: 'Session ended or canceled before approval.' })
  }
  proposal.subscribers.set(id, {
    id,
    sessionId: input.sessionId,
    botId: input.botId,
    delegationId: input.delegationId,
    finish,
    cleanup
  })
  notifySessionPendingChanged(input.sessionId)
  input.signal?.addEventListener('abort', onAbort, { once: true })
  return {
    proposalId: proposal.proposalId,
    promise,
    cancel: () => finish({ approved: false, interrupted: true, note: 'Execution wait canceled.' }),
    wasLastWaiter: () => lastWaiter
  }
}

/** Registers a suspended tool call waiting on a durable governance proposal; resolves once on decision or abort. */
export function registerExecutionApprovalWaiter(input: {
  proposalId: string
  sessionId: string
  botId: string
  delegationId?: string | null
  action: PelagoGovernanceAction
  fingerprint: string
  callKey?: string
  matter?: ApprovalMatter
  boundary?: PelagoApprovalBoundary
  vaultCall?: VaultStandingCallRequest
  standingOffer?: StandingOfferGrant
  ready?: Promise<PendingExecutionReady>
  signal?: AbortSignal
}): ExecutionApprovalWaiterHandle {
  if (input.signal?.aborted) {
    return {
      proposalId: input.proposalId,
      promise: Promise.resolve({
        approved: false,
        interrupted: true,
        note: 'Session ended or canceled before approval.'
      }),
      cancel: () => undefined,
      wasLastWaiter: () => true
    }
  }
  const proposal: PendingExecutionProposal = {
    proposalId: input.proposalId,
    sessionId: input.sessionId,
    botId: input.botId,
    delegationId: input.delegationId ?? null,
    action: input.action,
    fingerprint: input.fingerprint,
    ...(input.callKey ? { callKey: input.callKey } : {}),
    createdAt: Date.now(),
    ...(input.matter ? { matter: input.matter } : {}),
    ...(input.boundary ? { boundary: input.boundary } : {}),
    ...(input.vaultCall ? { vaultCall: input.vaultCall } : {}),
    ...(input.standingOffer ? { standingOffer: input.standingOffer } : {}),
    ...(input.ready ? { ready: input.ready } : {}),
    subscribers: new Map()
  }
  waitersByProposalId.set(input.proposalId, proposal)
  return attachSubscriber(proposal, {
    sessionId: input.sessionId,
    botId: input.botId,
    delegationId: input.delegationId ?? null,
    signal: input.signal
  })
}

/** Joins an already-waiting identical proposal on the same matter, or returns null when a new sheet is needed. */
export function joinExecutionApprovalWaiter(input: {
  sessionId: string
  botId: string
  delegationId?: string | null
  action: PelagoGovernanceAction
  matter?: ApprovalMatter
  boundary?: PelagoApprovalBoundary
  callKey?: string
  signal?: AbortSignal
}): (ExecutionApprovalWaiterHandle & {
  ready?: Promise<PendingExecutionReady>
  alreadyWaitingInSession: boolean
}) | null {
  if (!input.matter || (!input.callKey && !input.boundary) || input.signal?.aborted) {
    return null
  }
  const criteria = {
    botId: input.botId,
    action: input.action,
    matter: input.matter,
    ...(input.callKey ? { callKey: input.callKey } : {}),
    ...(input.boundary ? { boundary: input.boundary } : {})
  }
  for (const proposal of waitersByProposalId.values()) {
    if (!matchesJoinableProposal(proposal, criteria)) {
      continue
    }
    const alreadyWaitingInSession = Array.from(proposal.subscribers.values()).some(
      (sub) => sub.sessionId === input.sessionId
    )
    const handle = attachSubscriber(proposal, {
      sessionId: input.sessionId,
      botId: input.botId,
      delegationId: input.delegationId ?? null,
      signal: input.signal
    })
    return { ...handle, ...(proposal.ready ? { ready: proposal.ready } : {}), alreadyWaitingInSession }
  }
  return null
}

/** Resolves all live waiting callers when the owner approves or rejects their governance proposal. */
export function resolveExecutionApprovalWaiter(
  proposalId: string,
  decision: ExecutionApprovalDecision
): boolean {
  const proposal = waitersByProposalId.get(proposalId)
  if (!proposal) {
    return false
  }
  waitersByProposalId.delete(proposalId)
  const subs = Array.from(proposal.subscribers.values())
  proposal.subscribers.clear()
  for (const sub of subs) {
    sub.finish(decision)
  }
  return true
}

/** Cancels a proposal and every waiter on it when creating its durable record failed. */
export function abortExecutionApprovalProposal(proposalId: string, note: string): void {
  resolveExecutionApprovalWaiter(proposalId, { approved: false, interrupted: true, note })
}

/** Returns whether a specific execution governance proposal still has a live waiting session. */
export function hasPendingExecutionApprovalWaiter(proposalId: string): boolean {
  const proposal = waitersByProposalId.get(proposalId)
  return Boolean(proposal && proposal.subscribers.size > 0)
}

/** Returns metadata for a live pending execution approval waiter (used for TOCTOU fingerprint checks). */
export function getPendingExecutionApprovalWaiter(proposalId: string): {
  sessionId: string
  botId: string
  delegationId: string | null
  action: PelagoGovernanceAction
  fingerprint: string
  createdAt: number
  matter?: ApprovalMatter
  vaultCall?: VaultStandingCallRequest
  standingOffer?: StandingOfferGrant
} | null {
  const w = waitersByProposalId.get(proposalId)
  if (!w || w.subscribers.size === 0) {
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
    ...(w.vaultCall ? { vaultCall: w.vaultCall } : {}),
    ...(w.standingOffer ? { standingOffer: w.standingOffer } : {})
  }
}

/** Requests now waiting that an approval of `matter` also answers. */
export function pendingProposalIdsForMatter(matter: ApprovalMatter): string[] {
  return findPendingProposalIdsForMatter(waitersByProposalId.values(), matter)
}

/** Requests now waiting, of any employee, for the call the owner just allowed for good. */
export function pendingProposalIdsForVaultCall(request: VaultStandingCallRequest): string[] {
  return findPendingProposalIdsForVaultCall(waitersByProposalId.values(), request)
}

/** Requests now waiting that a newly granted standing permission also answers. */
export function pendingProposalIdsForStandingOffer(grant: StandingOfferGrant): string[] {
  return findPendingProposalIdsForStandingOffer(waitersByProposalId.values(), grant)
}

/** True when any session in `sessionIds` currently has an execution tool call paused for Founder approval. */
export function hasPendingExecutionApprovalForSession(sessionIdOrIds: string | readonly string[]): boolean {
  return waitersByProposalId.size > 0 && hasPendingSubscriberForSessions(waitersByProposalId.values(), sessionIdOrIds)
}

/** True when `delegationId` currently has an execution tool call paused for Founder approval. */
export function hasPendingExecutionApprovalForDelegation(delegationId: string): boolean {
  return Boolean(delegationId) && waitersByProposalId.size > 0 && hasPendingSubscriberForDelegation(waitersByProposalId.values(), delegationId)
}

/** Cancels all pending execution approval waiters bound to a closed/aborted session and returns their proposal IDs. */
export function cancelExecutionApprovalsForSession(sessionId: string, note = 'Session ended before approval.'): string[] {
  return cancelProposalSubscribersWhere(waitersByProposalId.values(), (sub) => sub.sessionId === sessionId, note)
}

/** Cancels all pending execution approval waiters bound to a paused/deleted bot. */
export function cancelExecutionApprovalsForBot(botId: string, note = 'Employee became unavailable before approval.'): string[] {
  return cancelProposalSubscribersWhere(waitersByProposalId.values(), (sub) => sub.botId === botId, note)
}

/** Cancels all pending execution approval waiters bound to a canceled delegation. */
export function cancelExecutionApprovalsForDelegation(delegationId: string, note = 'Delegation was canceled before approval.'): string[] {
  return cancelProposalSubscribersWhere(
    waitersByProposalId.values(),
    (sub, proposal) => sub.delegationId === delegationId || proposal.delegationId === delegationId,
    note
  )
}

/** Test-only cleanup helper. */
export function clearExecutionApprovalWaitersForTests(): void {
  for (const proposalId of Array.from(waitersByProposalId.keys())) {
    resolveExecutionApprovalWaiter(proposalId, { approved: false, interrupted: true, note: 'Test reset.' })
  }
  waitersByProposalId.clear()
}

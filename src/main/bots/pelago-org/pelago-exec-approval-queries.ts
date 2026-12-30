// Types and matching/query helpers for live execution approval waiters.
import { isSameVaultCall } from '../../../shared/ztc-bots/pelago-credential-vault-calls'
import {
  PELAGO_SINGLE_ASK_BOUNDARIES,
  type PelagoApprovalBoundary
} from '../../../shared/ztc-bots/pelago-approval-boundary'
import type { PelagoGovernanceAction } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { StandingOfferGrant } from '../../pelago-direct/pelago-direct-standing-approval'
import { hasTurnReadExternalContent } from '../../pelago-direct/pelago-direct-turn-external-reads'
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

export type PendingExecutionReady =
  | { ok: true; approverBotId: string | null }
  | { ok: false; error: unknown }

export type ExecutionApprovalWaiterHandle = {
  proposalId: string
  promise: Promise<ExecutionApprovalDecision>
  cancel: () => void
  /** True only when this caller's abort/cancel left the proposal with zero remaining waiters. */
  wasLastWaiter: () => boolean
}

export type WaiterSubscriber = {
  id: symbol
  sessionId: string
  botId: string
  delegationId: string | null
  finish: (decision: ExecutionApprovalDecision) => void
  cleanup: () => void
}

export type PendingExecutionProposal = {
  proposalId: string
  sessionId: string
  botId: string
  delegationId: string | null
  action: PelagoGovernanceAction
  fingerprint: string
  callKey?: string
  createdAt: number
  /** Set when one approval may cover the whole matter this request belongs to. */
  matter?: ApprovalMatter
  /** Host-inferred boundary kind; enables coalescing same-matter same-boundary waits in balanced mode. */
  boundary?: PelagoApprovalBoundary
  /** Set when the owner may allow this call of a saved service for good. */
  vaultCall?: VaultStandingCallRequest
  /** Set when the owner may allow this work or host tool operation for good. */
  standingOffer?: StandingOfferGrant
  ready?: Promise<PendingExecutionReady>
  subscribers: Map<symbol, WaiterSubscriber>
}

export function matchesJoinableProposal(
  proposal: PendingExecutionProposal,
  input: {
    botId: string
    action: PelagoGovernanceAction
    matter: ApprovalMatter
    callKey?: string
    boundary?: PelagoApprovalBoundary
  }
): boolean {
  if (
    proposal.subscribers.size === 0 ||
    proposal.botId !== input.botId ||
    proposal.matter === undefined ||
    !isSameApprovalMatter(proposal.matter, input.matter) ||
    (proposal.matter.taskKey ?? '') !== (input.matter.taskKey ?? '')
  ) {
    return false
  }
  const mergeByBoundary =
    input.matter.governancePolicy === 'balanced' &&
    input.boundary !== undefined &&
    proposal.boundary === input.boundary &&
    !PELAGO_SINGLE_ASK_BOUNDARIES.has(input.boundary)
  if (mergeByBoundary) {
    return true
  }
  return (
    input.callKey !== undefined &&
    proposal.action === input.action &&
    proposal.callKey === input.callKey
  )
}

export function findPendingProposalIdsForMatter(
  proposals: Iterable<PendingExecutionProposal>,
  matter: ApprovalMatter
): string[] {
  return Array.from(proposals)
    .filter((w) =>
      [w.matter, w.matter && ownTaskOf(w.matter)].some(
        (waiting) => waiting && isSameApprovalMatter(waiting, matter)
      )
    )
    .map((w) => w.proposalId)
}

export function findPendingProposalIdsForVaultCall(
  proposals: Iterable<PendingExecutionProposal>,
  request: VaultStandingCallRequest
): string[] {
  return Array.from(proposals)
    .filter(
      ({ vaultCall }) =>
        vaultCall?.entryId === request.entryId &&
        vaultCall.entryUpdatedAt === request.entryUpdatedAt &&
        isSameVaultCall(vaultCall.call, request.call)
    )
    .map((w) => w.proposalId)
}

export function findPendingProposalIdsForStandingOffer(
  proposals: Iterable<PendingExecutionProposal>,
  grant: StandingOfferGrant
): string[] {
  return Array.from(proposals)
    .filter((w) => {
      const offer = w.standingOffer
      if (!offer || w.matter?.governancePolicy === 'approval') {
        return false
      }
      if (grant.what.kind === 'work') {
        return (
          offer.what.kind === 'work' &&
          (grant.botId === null || offer.botId === grant.botId) &&
          !hasTurnReadExternalContent(w.sessionId)
        )
      }
      return (
        offer.what.kind === 'tool' &&
        Boolean(grant.serverDigest) &&
        offer.what.serverId === grant.what.serverId &&
        offer.serverDigest === grant.serverDigest &&
        (grant.what.tool === null || offer.what.tool === grant.what.tool) &&
        (grant.botId === null || offer.botId === grant.botId)
      )
    })
    .map((w) => w.proposalId)
}

export function cancelProposalSubscribersWhere(
  proposals: Iterable<PendingExecutionProposal>,
  predicate: (sub: WaiterSubscriber, proposal: PendingExecutionProposal) => boolean,
  note: string
): string[] {
  const canceled = new Set<string>()
  for (const proposal of Array.from(proposals)) {
    for (const sub of Array.from(proposal.subscribers.values())) {
      if (predicate(sub, proposal)) {
        canceled.add(proposal.proposalId)
        sub.finish({ approved: false, interrupted: true, note })
      }
    }
  }
  return [...canceled]
}

export function hasPendingSubscriberForSessions(
  proposals: Iterable<PendingExecutionProposal>,
  sessionIdOrIds: string | readonly string[]
): boolean {
  const set = typeof sessionIdOrIds === 'string' ? new Set([sessionIdOrIds]) : new Set(sessionIdOrIds)
  for (const proposal of proposals) {
    for (const sub of proposal.subscribers.values()) {
      if (set.has(sub.sessionId)) {
        return true
      }
    }
  }
  return false
}

export function hasPendingSubscriberForDelegation(
  proposals: Iterable<PendingExecutionProposal>,
  delegationId: string
): boolean {
  for (const proposal of proposals) {
    if (
      proposal.delegationId === delegationId ||
      Array.from(proposal.subscribers.values()).some((s) => s.delegationId === delegationId)
    ) {
      return true
    }
  }
  return false
}

// Types and matching/query helpers for live execution approval waiters.
import { isSameVaultCall } from '../../../shared/ztc-bots/pelago-credential-vault-calls'
import type { PelagoExecutionGovernanceAction } from '../../../shared/ztc-bots/pelago-governance-contract'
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
  action: PelagoExecutionGovernanceAction
  fingerprint: string
  callKey?: string
  createdAt: number
  /** Set when one approval may cover the whole matter this request belongs to. */
  matter?: ApprovalMatter
  /** Set when the owner may allow this call of a saved service for good. */
  vaultCall?: VaultStandingCallRequest
  ready?: Promise<PendingExecutionReady>
  subscribers: Map<symbol, WaiterSubscriber>
}

export function matchesJoinableProposal(
  proposal: PendingExecutionProposal,
  input: {
    botId: string
    action: PelagoExecutionGovernanceAction
    matter: ApprovalMatter
    callKey: string
  }
): boolean {
  return (
    proposal.subscribers.size > 0 &&
    proposal.botId === input.botId &&
    proposal.action === input.action &&
    proposal.callKey === input.callKey &&
    proposal.matter !== undefined &&
    isSameApprovalMatter(proposal.matter, input.matter) &&
    (proposal.matter.taskKey ?? '') === (input.matter.taskKey ?? '')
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

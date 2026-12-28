// Resumes a paused Pelago Direct execution tool call once the Founder approves its governance proposal.
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import {
  getPendingExecutionApprovalWaiter,
  resolveExecutionApprovalWaiter
} from './pelago-exec-approval-registry'

export function resumeApprovedExecutionProposal(
  runtime: OrcaRuntimeService,
  proposal: PelagoGovernanceProposalRecord,
  payload: Record<string, unknown>
): null {
  const waiter = getPendingExecutionApprovalWaiter(proposal.proposalId)
  if (!waiter) {
    throw new InvalidArgumentError(
      `Execution session for proposal ${proposal.proposalId} is no longer waiting (session ended or restarted).`
    )
  }
  const actorBot = runtime.bots.enabled()
    ? (runtime.bots.list().find((entry) => entry.id === proposal.actorBotId) ?? null)
    : null
  if (!actorBot || actorBot.paused) {
    resolveExecutionApprovalWaiter(proposal.proposalId, {
      approved: false,
      note: 'Employee is paused or deleted; refusing to execute.'
    })
    throw new InvalidArgumentError(
      `Employee "${proposal.actorBotName}" is paused or no longer exists; cannot resume execution.`
    )
  }
  const payloadFp = typeof payload.fingerprint === 'string' ? payload.fingerprint : ''
  const payloadSessionId = typeof payload.sessionId === 'string' ? payload.sessionId : ''
  if (
    !payloadFp ||
    waiter.fingerprint !== payloadFp ||
    waiter.action !== proposal.action ||
    waiter.botId !== proposal.actorBotId ||
    (payloadSessionId && waiter.sessionId !== payloadSessionId)
  ) {
    throw new InvalidArgumentError(
      `Execution approval integrity mismatch for ${proposal.proposalId}; refusing to resume.`
    )
  }
  const resolved = resolveExecutionApprovalWaiter(proposal.proposalId, {
    approved: true,
    note: proposal.decisionNote,
    ...(proposal.approverBotId ? { managerBotId: proposal.approverBotId } : {})
  })
  if (!resolved) {
    throw new InvalidArgumentError(
      `Execution session for proposal ${proposal.proposalId} ended right before approval could resume it.`
    )
  }
  // The resumed execution tool records the complete audit row (including pre/post snapshot or git commit hash).
  return null
}

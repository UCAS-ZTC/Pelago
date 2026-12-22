// Shared atomic governance proposal decision & apply/rollback flow used by Desktop RPC and IM Bridge.
import {
  isPelagoExecutionGovernanceAction,
  type PelagoGovernanceAction,
  type PelagoGovernanceAuditRecord,
  type PelagoGovernanceProposalRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import {
  hasPendingExecutionApprovalWaiter,
  resolveExecutionApprovalWaiter
} from './pelago-exec-approval-registry'
import { applyApprovedPelagoProposal } from './pelago-governance-executor'

const DESKTOP_ONLY_PROPOSAL_ACTIONS: ReadonlySet<PelagoGovernanceAction> = new Set([
  'pipeline.upsert',
  'pipeline.toggle',
  'pipeline.delete',
  'event_rule.upsert',
  'event_rule.toggle',
  'event_rule.delete',
  'shared_defaults.set'
])

export type ProposalDecisionOrigin = 'desktop' | 'paired-device' | 'im-bridge'

export type DecidePelagoProposalResult =
  | {
      ok: true
      proposal: PelagoGovernanceProposalRecord
      audit: PelagoGovernanceAuditRecord | null
    }
  | { ok: false; code: 'not_found' | 'already_decided'; message: string; existingStatus?: string }

/** Atomically decides a pending proposal, applies approved changes, and cleanly settles stale execution waiters. */
export async function decideAndApplyPelagoProposal(
  runtime: OrcaRuntimeService,
  input: {
    proposalId: string
    decision: 'approved' | 'rejected'
    note?: string | null
    origin?: ProposalDecisionOrigin
  }
): Promise<DecidePelagoProposalResult> {
  const existing = await runtime.pelagoOrg.getProposal(input.proposalId)
  if (!existing) {
    return {
      ok: false,
      code: 'not_found',
      message: `Governance proposal not found: ${input.proposalId}`
    }
  }
  if (existing.status !== 'pending') {
    return {
      ok: false,
      code: 'already_decided',
      existingStatus: existing.status,
      message: `Proposal ${input.proposalId} was already ${existing.status}.`
    }
  }
  const origin = input.origin ?? 'desktop'
  if (origin !== 'desktop' && DESKTOP_ONLY_PROPOSAL_ACTIONS.has(existing.action)) {
    throw new InvalidArgumentError(
      `Proposal "${existing.action}" must be decided directly on the desktop host.`
    )
  }
  if (
    origin === 'paired-device' &&
    (existing.action === 'exec.shell' || existing.action === 'exec.mcp_tool')
  ) {
    throw new InvalidArgumentError(
      'Irreversible terminal or external MCP execution requests must be approved on the desktop host or verified IM bridge.'
    )
  }

  // If approving an execution proposal whose live session already ended, close it cleanly instead of looping as pending.
  if (
    input.decision === 'approved' &&
    isPelagoExecutionGovernanceAction(existing.action) &&
    !hasPendingExecutionApprovalWaiter(existing.proposalId)
  ) {
    const expired = await runtime.pelagoOrg.decideProposal(
      existing.proposalId,
      'rejected',
      'Session ended before approval.',
      { silent: true }
    )
    if (expired) {
      runtime.pelagoOrg.notifyProposalDecided(expired)
    }
    return {
      ok: false,
      code: 'already_decided',
      existingStatus: 'rejected',
      message: `Execution session for ${existing.proposalId} is no longer waiting; stale request closed.`
    }
  }

  const decided = await runtime.pelagoOrg.decideProposal(
    input.proposalId,
    input.decision,
    input.note ?? null,
    { silent: true }
  )
  if (!decided) {
    return {
      ok: false,
      code: 'already_decided',
      message: `Proposal ${input.proposalId} is no longer pending.`
    }
  }
  if (input.decision === 'approved') {
    try {
      const audit = await applyApprovedPelagoProposal(runtime, decided)
      runtime.pelagoOrg.notifyProposalDecided(decided)
      return { ok: true, proposal: decided, audit }
    } catch (error) {
      await runtime.pelagoOrg.revertProposalToPending(input.proposalId)
      if (
        isPelagoExecutionGovernanceAction(decided.action) &&
        !hasPendingExecutionApprovalWaiter(decided.proposalId)
      ) {
        const closed = await runtime.pelagoOrg
          .decideProposal(decided.proposalId, 'rejected', 'Session ended before approval.', {
            silent: true
          })
          .catch(() => null)
        if (closed) {
          runtime.pelagoOrg.notifyProposalDecided(closed)
        }
      }
      throw error
    }
  }
  if (input.decision === 'rejected' && isPelagoExecutionGovernanceAction(decided.action)) {
    resolveExecutionApprovalWaiter(decided.proposalId, {
      approved: false,
      note: input.note ?? null
    })
  }
  if (input.decision === 'rejected' && decided.action === 'pipeline.gate_approval') {
    try {
      const parsed: unknown = JSON.parse(decided.payloadJson)
      const runId =
        parsed && typeof parsed === 'object' && 'runId' in parsed && typeof parsed.runId === 'string'
          ? parsed.runId
          : ''
      if (runId) {
        await runtime.pelagoPipelines.engine.decideGate(
          runId,
          'rejected',
          input.note ?? undefined
        )
      }
    } catch {
      // Best-effort gate rejection propagation.
    }
  }
  runtime.pelagoOrg.notifyProposalDecided(decided)
  return { ok: true, proposal: decided, audit: null }
}

// Shared atomic governance proposal decision & apply/rollback flow used by Desktop RPC and IM Bridge.
import type {
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { applyApprovedPelagoProposal } from './pelago-governance-executor'

export type DecidePelagoProposalResult =
  | {
      ok: true
      proposal: PelagoGovernanceProposalRecord
      audit: PelagoGovernanceAuditRecord | null
    }
  | { ok: false; code: 'not_found' | 'already_decided'; message: string; existingStatus?: string }

/** Atomically decides a pending proposal, applies approved changes, and reverts to pending if apply fails. */
export async function decideAndApplyPelagoProposal(
  runtime: OrcaRuntimeService,
  input: { proposalId: string; decision: 'approved' | 'rejected'; note?: string | null }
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
      throw error
    }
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

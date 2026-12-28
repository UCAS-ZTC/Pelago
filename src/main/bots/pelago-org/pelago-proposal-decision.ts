// Shared atomic governance proposal decision & apply/rollback flow used by Desktop RPC and IM Bridge.
import {
  isPelagoExecutionGovernanceAction,
  type PelagoGovernanceAction,
  type PelagoGovernanceAuditRecord,
  type PelagoGovernanceProposalRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import {
  computeScreenAskIdForProposal,
  SCREEN_ASK_CONFLICT_STATUS
} from '../../../shared/approvals/screen-ask-id'
import { runKeyedSerializedOperation } from '../../../shared/concurrency/keyed-serialized-operations'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import {
  hasPendingExecutionApprovalWaiter,
  resolveExecutionApprovalWaiter
} from './pelago-exec-approval-registry'
import { applyApprovedPelagoProposal } from './pelago-governance-executor'
import { decideWithMatterScope } from './pelago-matter-approval-decision'

const proposalDecisionQueues = new Map<string, Promise<void>>()

const DESKTOP_ONLY_PROPOSAL_ACTIONS: ReadonlySet<PelagoGovernanceAction> = new Set([
  'pipeline.upsert',
  'pipeline.toggle',
  'pipeline.delete',
  'event_rule.upsert',
  'event_rule.toggle',
  'event_rule.delete',
  'shared_defaults.set'
])

export function isDesktopOnlyGovernanceProposalAction(action: PelagoGovernanceAction): boolean {
  return DESKTOP_ONLY_PROPOSAL_ACTIONS.has(action)
}

export type ProposalDecisionOrigin = 'desktop' | 'paired-device' | 'im-bridge'

export type DecidePelagoProposalResult =
  | {
      ok: true
      proposal: PelagoGovernanceProposalRecord
      audit: PelagoGovernanceAuditRecord | null
    }
  | {
      ok: false
      code: 'not_found' | 'already_decided' | 'screen_ask_conflict'
      statusCode?: 409
      expectedScreenAskId?: string
      actualScreenAskId?: string | null
      message: string
      existingStatus?: string
    }

/** Atomically decides a pending proposal, applies approved changes, and cleanly settles stale execution waiters. */
function extractGateRunId(payloadJson: string): { runId: string; expectedStepExecId: string } {
  try {
    const raw: unknown = JSON.parse(payloadJson)
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const rec = raw as Record<string, unknown>
      return {
        runId: typeof rec.runId === 'string' ? rec.runId.trim() : '',
        expectedStepExecId:
          typeof rec.expectedStepExecId === 'string' ? rec.expectedStepExecId.trim() : ''
      }
    }
  } catch {
    // Malformed payload JSON falls through cleanly.
  }
  return { runId: '', expectedStepExecId: '' }
}

export function decideAndApplyPelagoProposal(
  runtime: OrcaRuntimeService,
  input: {
    proposalId: string
    decision: 'approved' | 'rejected'
    note?: string | null
    origin?: ProposalDecisionOrigin
    expectedScreenAskId?: string
    /** `matter` also approves later requests of the same kind for this matter. */
    scope?: 'once' | 'matter'
  }
): Promise<DecidePelagoProposalResult> {
  return runKeyedSerializedOperation(proposalDecisionQueues, input.proposalId, () =>
    decideWithMatterScope(
      runtime,
      input,
      () => decideAndApplyPelagoProposalLocked(runtime, input),
      decideAndApplyPelagoProposal
    )
  )
}

async function decideAndApplyPelagoProposalLocked(
  runtime: OrcaRuntimeService,
  input: {
    proposalId: string
    decision: 'approved' | 'rejected'
    note?: string | null
    origin?: ProposalDecisionOrigin
    expectedScreenAskId?: string
  }
): Promise<DecidePelagoProposalResult> {
  const existing = await runtime.pelagoOrg.getProposal(input.proposalId)
  if (!existing) {
    if (input.expectedScreenAskId) {
      return {
        ok: false,
        code: 'screen_ask_conflict',
        statusCode: SCREEN_ASK_CONFLICT_STATUS,
        expectedScreenAskId: input.expectedScreenAskId.trim(),
        actualScreenAskId: null,
        message: `Governance proposal ${input.proposalId} is no longer pending (409 conflict).`
      }
    }
    return {
      ok: false,
      code: 'not_found',
      message: `Governance proposal not found: ${input.proposalId}`
    }
  }
  if (existing.status !== 'pending') {
    if (input.expectedScreenAskId) {
      return {
        ok: false,
        code: 'screen_ask_conflict',
        statusCode: SCREEN_ASK_CONFLICT_STATUS,
        expectedScreenAskId: input.expectedScreenAskId.trim(),
        actualScreenAskId: null,
        existingStatus: existing.status,
        message: `Proposal ${input.proposalId} was already ${existing.status} (409 conflict).`
      }
    }
    return {
      ok: false,
      code: 'already_decided',
      existingStatus: existing.status,
      message: `Proposal ${input.proposalId} was already ${existing.status}.`
    }
  }
  if (input.expectedScreenAskId !== undefined) {
    const actualScreenAskId = computeScreenAskIdForProposal(existing)
    const expected = input.expectedScreenAskId.trim()
    if (expected !== actualScreenAskId) {
      return {
        ok: false,
        code: 'screen_ask_conflict',
        statusCode: SCREEN_ASK_CONFLICT_STATUS,
        expectedScreenAskId: expected,
        actualScreenAskId,
        message: `Proposal ${input.proposalId} content changed before decision (expected ${expected}, live ${actualScreenAskId}; 409 conflict).`
      }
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
    (existing.action === 'exec.shell' ||
      existing.action === 'exec.mcp_tool' ||
      existing.action === 'exec.web_access' ||
      existing.action === 'exec.vault_proxy' ||
      existing.action === 'exec.browser_action' ||
      existing.action === 'exec.a2a_invoke')
  ) {
    throw new InvalidArgumentError(
      'Irreversible terminal, MCP, outbound web, controlled browser, cross-team A2A, or vault proxy execution requests must be approved on the desktop host or verified IM bridge.'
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

  let decided: PelagoGovernanceProposalRecord | null = null
  if (typeof runtime.pelagoOrg.decideProposalWithScreenAskId === 'function') {
    const atomic = await runtime.pelagoOrg.decideProposalWithScreenAskId(
      input.proposalId,
      input.decision,
      input.note ?? null,
      input.expectedScreenAskId,
      { silent: true }
    )
    if (!atomic.ok) {
      if (atomic.code === 'screen_ask_conflict') {
        const expected = input.expectedScreenAskId?.trim() ?? ''
        return {
          ok: false,
          code: 'screen_ask_conflict',
          statusCode: SCREEN_ASK_CONFLICT_STATUS,
          expectedScreenAskId: expected,
          actualScreenAskId: atomic.actualScreenAskId ?? null,
          ...(atomic.existingStatus ? { existingStatus: atomic.existingStatus } : {}),
          message: `Proposal ${input.proposalId} changed or settled before commit (409 conflict).`
        }
      }
      return {
        ok: false,
        code: atomic.code,
        ...(atomic.existingStatus ? { existingStatus: atomic.existingStatus } : {}),
        message: `Proposal ${input.proposalId} is no longer pending.`
      }
    }
    decided = atomic.proposal
  } else {
    decided = await runtime.pelagoOrg.decideProposal(
      input.proposalId,
      input.decision,
      input.note ?? null,
      { silent: true }
    )
  }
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
      } else if (decided.action === 'pipeline.gate_approval') {
        const runId = extractGateRunId(decided.payloadJson).runId
        const latestRun = runId ? await runtime.pelagoPipelines.getRun(runId).catch(() => null) : null
        if (!latestRun || latestRun.status !== 'input-required') {
          const closed = await runtime.pelagoOrg
            .decideProposal(decided.proposalId, 'rejected', 'Pipeline gate expired or no longer awaiting approval.', {
              silent: true
            })
            .catch(() => null)
          if (closed) {
            runtime.pelagoOrg.notifyProposalDecided(closed)
          }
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
    const { runId, expectedStepExecId } = extractGateRunId(decided.payloadJson)
    if (runId) {
      try {
        const liveRun = await runtime.pelagoPipelines.getRun(runId)
        const matchingGate =
          liveRun &&
          liveRun.status === 'input-required' &&
          (liveRun.pausedReason === 'human_approval' || liveRun.pausedReason === 'gate_escalated') &&
          (!liveRun.cursor.pendingApprovalProposalId ||
            liveRun.cursor.pendingApprovalProposalId === decided.proposalId) &&
          (expectedStepExecId || null) === (liveRun.cursor.pendingGateStepExecId ?? null)
        if (matchingGate) {
          await runtime.pelagoPipelines.engine.decideGate(runId, 'rejected', input.note ?? undefined)
        }
      } catch (error) {
        const latestRun = await runtime.pelagoPipelines.getRun(runId).catch(() => null)
        if (!latestRun || latestRun.status !== 'input-required') {
          // Run already timed out or settled; keep proposal closed as rejected instead of zombie pending.
          runtime.pelagoOrg.notifyProposalDecided(decided)
          return { ok: true, proposal: decided, audit: null }
        }
        await runtime.pelagoOrg.revertProposalToPending(input.proposalId)
        throw error
      }
    }
  }
  runtime.pelagoOrg.notifyProposalDecided(decided)
  return { ok: true, proposal: decided, audit: null }
}

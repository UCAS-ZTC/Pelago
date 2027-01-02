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
import { withKeptMemoryNotes } from '../../../shared/ztc-bots/pelago-memory-notes'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import {
  hasPendingExecutionApprovalWaiter,
  resolveExecutionApprovalWaiter
} from './pelago-exec-approval-registry'
import { applyApprovedPelagoProposal } from './pelago-governance-executor'
import { decideWithMatterScope } from './pelago-matter-approval-decision'
import { closeExpiredPipelineGate, rejectPipelineGate } from './pelago-proposal-gate'
import type { ProposalDecisionExtra } from './pelago-proposal-queries'

const proposalDecisionQueues = new Map<string, Promise<void>>()

const DESKTOP_ONLY_PROPOSAL_ACTIONS: ReadonlySet<PelagoGovernanceAction> = new Set([
  'pipeline.upsert',
  'pipeline.toggle',
  'pipeline.delete',
  'event_rule.upsert',
  'event_rule.toggle',
  'event_rule.delete',
  'shared_defaults.set',
  // Its files can be compared in the window only.
  'shared_skill.edit',
  // It spends the owner's key.
  'company_tool.save'
])

export function isDesktopOnlyGovernanceProposalAction(action: PelagoGovernanceAction): boolean {
  return DESKTOP_ONLY_PROPOSAL_ACTIONS.has(action)
}

export type ProposalDecisionOrigin = 'desktop' | 'paired-device' | 'im-bridge' | 'manager'

export type DecidePelagoProposalInput = {
  proposalId: string
  decision: 'approved' | 'rejected'
  note?: string | null
  origin?: ProposalDecisionOrigin
  /** Who answers when `origin` is `manager`; the request must be waiting for them. */
  managerBotId?: string
  /** On a sheet of memory notes: the notes to write, counted from 0; absent means all. */
  keep?: readonly number[]
  expectedScreenAskId?: string
  /** `matter` also approves later requests of the same kind for this matter, `address` every later call of this
   *  address of the saved service, `for_good` this kind of work or host tool operation from now on. */
  scope?: 'once' | 'matter' | 'address' | 'for_good'
}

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
export function decideAndApplyPelagoProposal(
  runtime: OrcaRuntimeService,
  input: DecidePelagoProposalInput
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

/** Who answers and which notes stay, as the answer stores them. */
function decisionExtra(
  existing: PelagoGovernanceProposalRecord,
  input: DecidePelagoProposalInput
): ProposalDecisionExtra {
  if (
    input.origin === 'manager' &&
    (!input.managerBotId || existing.approverBotId !== input.managerBotId)
  ) {
    throw new InvalidArgumentError(`Request ${input.proposalId} does not wait for this manager.`)
  }
  const extra = { approverBotId: input.origin === 'manager' ? input.managerBotId : null }
  if (!input.keep || input.decision !== 'approved') {
    return extra
  }
  const payloadJson = withKeptMemoryNotes(existing.payloadJson, input.keep)
  if (payloadJson === null) {
    throw new InvalidArgumentError('Choose at least one of the notes on this request to keep.')
  }
  return { ...extra, payloadJson }
}

async function decideAndApplyPelagoProposalLocked(
  runtime: OrcaRuntimeService,
  input: DecidePelagoProposalInput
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
  const extra = decisionExtra(existing, input)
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
      existing.action === 'exec.server' ||
      existing.action === 'exec.browser_action' ||
      existing.action === 'exec.a2a_invoke')
  ) {
    throw new InvalidArgumentError(
      'Irreversible terminal, MCP, outbound web, controlled browser, cross-team A2A, vault proxy or server requests must be approved on the desktop host or verified IM bridge.'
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
      { silent: true, extra }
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
      { silent: true, extra }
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
      await runtime.pelagoOrg.revertProposalToPending(input.proposalId, existing)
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
        await closeExpiredPipelineGate(runtime, decided)
      }
      throw error
    }
  }
  if (
    input.decision === 'rejected' &&
    (isPelagoExecutionGovernanceAction(decided.action) ||
      decided.action === 'company_tool.save' ||
      decided.action === 'approval.matter_request')
  ) {
    resolveExecutionApprovalWaiter(decided.proposalId, {
      approved: false,
      note: input.note ?? null,
      ...(input.managerBotId ? { managerBotId: input.managerBotId } : {})
    })
  }
  if (input.decision === 'rejected' && decided.action === 'pipeline.gate_approval') {
    try {
      await rejectPipelineGate(runtime, decided, input.note)
    } catch (error) {
      await runtime.pelagoOrg.revertProposalToPending(input.proposalId, existing)
      throw error
    }
  }
  runtime.pelagoOrg.notifyProposalDecided(decided)
  return { ok: true, proposal: decided, audit: null }
}

// Stuck-work detection (delegations, workflow runs) and safe auto-closure with audit for no-effect approvals.
import { createHash } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import {
  PELAGO_ACTIVE_DELEGATION_STATUSES,
  type PelagoDelegationRecord
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  isPelagoExecutionGovernanceAction,
  type PelagoGovernanceAuditRecord,
  type PelagoGovernanceProposalRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type {
  PelagoRestartCheckAutoAction,
  PelagoRestartCheckFinding
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { PelagoAuditAppendInput } from '../pelago-org/pelago-org-store'

const ACTIVE_DELEGATION_SET = new Set<string>(PELAGO_ACTIVE_DELEGATION_STATUSES)

function fingerprintOf(parts: readonly (string | number | null | undefined)[]): string {
  return createHash('sha256')
    .update(parts.map((part) => String(part ?? '')).join('\0'))
    .digest('hex')
    .slice(0, 16)
}

export type RestartCheckStuckDeps = {
  bots: readonly Bot[]
  delegations: readonly PelagoDelegationRecord[]
  pipelineRuns: readonly PelagoPipelineRun[]
  pendingProposals: readonly PelagoGovernanceProposalRecord[]
  startupAt: number
  now: number
  /** Returns true if session exists, false if confirmed absent, null if session store is unavailable. */
  sessionExists: (sessionId: string) => Promise<boolean | null>
  /** True when this process is actively driving `runId` after the current startup. */
  isPipelineRunActive: (runId: string) => boolean
  /** True when an in-memory execution tool waiter is currently paused on `proposalId`. */
  hasPendingExecutionWaiter: (proposalId: string) => boolean
  /** Reads a pipeline run by id to verify whether a gate approval is still awaited. */
  getPipelineRun: (runId: string) => Promise<PelagoPipelineRun | null>
  /** Closes a no-effect pending proposal safely; omitted during read-only live rechecks. */
  closeNoEffectProposal?: (
    proposalId: string,
    reason: string
  ) => Promise<PelagoGovernanceProposalRecord | null>
  /** Writes a governance audit entry whenever a no-effect proposal is closed automatically. */
  recordAudit?: (input: PelagoAuditAppendInput) => Promise<PelagoGovernanceAuditRecord | null>
}

function parseGatePayload(payloadJson: string): { runId: string; expectedStepExecId: string | null } {
  try {
    const raw: unknown = JSON.parse(payloadJson)
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const rec = raw as Record<string, unknown>
      return {
        runId: typeof rec.runId === 'string' ? rec.runId.trim() : '',
        expectedStepExecId:
          typeof rec.expectedStepExecId === 'string' && rec.expectedStepExecId.trim()
            ? rec.expectedStepExecId.trim()
            : null
      }
    }
  } catch {
    // Malformed JSON falls through to empty ids.
  }
  return { runId: '', expectedStepExecId: null }
}

/**
 * Classifies whether a still-pending proposal has zero effect if approved after restart.
 * Explicitly preserves valid post-restart approvals (`company_tool.save`, still-waiting
 * `pipeline.gate_approval`, and all declarative config/memory/rule/org/pipeline proposals).
 */
export async function findNoEffectApprovalReason(
  proposal: PelagoGovernanceProposalRecord,
  deps: Pick<RestartCheckStuckDeps, 'hasPendingExecutionWaiter' | 'getPipelineRun'>
): Promise<string | null> {
  if (proposal.status !== 'pending') {
    return null
  }
  // `company_tool.save` still saves and tests the tool after restart even when the original tool call ended.
  if (proposal.action === 'company_tool.save') {
    return null
  }
  if (isPelagoExecutionGovernanceAction(proposal.action)) {
    return deps.hasPendingExecutionWaiter(proposal.proposalId)
      ? null
      : 'Waiting tool call ended before restart; approving this request would have no effect.'
  }
  if (proposal.action === 'pipeline.gate_approval') {
    const { runId, expectedStepExecId } = parseGatePayload(proposal.payloadJson)
    const targetRunId = runId || proposal.targetId
    if (!targetRunId) {
      return 'Workflow run referenced by this approval gate is missing; approving would have no effect.'
    }
    const run = await deps.getPipelineRun(targetRunId).catch(() => null)
    if (!run) {
      return 'Workflow run no longer exists; approving this gate would have no effect.'
    }
    if (run.status !== 'input-required') {
      return `Workflow run is already ${run.status}; approving this gate would have no effect.`
    }
    if (
      run.cursor.pendingGateStepExecId &&
      expectedStepExecId &&
      run.cursor.pendingGateStepExecId !== expectedStepExecId
    ) {
      return 'Workflow run has moved past this approval gate; approving would have no effect.'
    }
    // Still paused at this exact gate: valid after restart.
    return null
  }
  if (proposal.action === 'im.outbound_file_blocked') {
    return 'Blocked IM file audit record cannot be applied via approval.'
  }
  // All declarative governance proposals (SOUL, defaults, memory, rules, bot, department, pipeline) stay valid.
  return null
}

export async function collectStuckWorkAndAutoClose(deps: RestartCheckStuckDeps): Promise<{
  findings: PelagoRestartCheckFinding[]
  autoActions: PelagoRestartCheckAutoAction[]
}> {
  const { bots, delegations, pipelineRuns, pendingProposals, startupAt, now } = deps
  const botById = new Map(bots.map((b) => [b.id, b]))
  const findings: PelagoRestartCheckFinding[] = []
  const autoActions: PelagoRestartCheckAutoAction[] = []

  // 1. Stuck delegations (only active in-flight statuses; settled/escalated/stalled are already handled).
  for (const del of delegations) {
    if (!ACTIVE_DELEGATION_SET.has(del.status)) {
      continue
    }
    const assignee = botById.get(del.assigneeBotId) ?? null
    if (!assignee) {
      findings.push({
        id: `stuck:delegation:${del.delegationId}`,
        fingerprint: fingerprintOf(['missing_employee', del.delegationId, del.assigneeBotId, del.status]),
        category: 'stuck_work',
        kind: 'stuck_delegation_missing_employee',
        subjectName: del.title,
        actionTarget: { kind: 'delegation', delegationId: del.delegationId },
        technicalDetail: `delegation=${del.delegationId} status=${del.status} assignee=${del.assigneeBotId}`,
        detectedAt: now
      })
      continue
    }
    if (assignee.paused) {
      findings.push({
        id: `stuck:delegation:${del.delegationId}`,
        fingerprint: fingerprintOf(['paused_employee', del.delegationId, assignee.id, del.status]),
        category: 'stuck_work',
        kind: 'stuck_delegation_paused_employee',
        subjectName: del.title,
        relatedName: assignee.name,
        actionTarget: { kind: 'delegation', delegationId: del.delegationId },
        technicalDetail: `delegation=${del.delegationId} status=${del.status} assignee=${assignee.id} (paused)`,
        detectedAt: now
      })
      continue
    }
    if (!del.assigneeSessionId) {
      // Only flag missing session IDs that predate the current startup so brand-new dispatches are never raced.
      if (del.createdAt <= startupAt) {
        findings.push({
          id: `stuck:delegation:${del.delegationId}`,
          fingerprint: fingerprintOf(['no_session_id', del.delegationId, del.status]),
          category: 'stuck_work',
          kind: 'stuck_delegation_missing_session',
          subjectName: del.title,
          relatedName: assignee.name,
          actionTarget: { kind: 'delegation', delegationId: del.delegationId },
          technicalDetail: `delegation=${del.delegationId} status=${del.status} session=none`,
          detectedAt: now
        })
      }
      continue
    }
    const exists = await deps.sessionExists(del.assigneeSessionId).catch(() => null)
    if (exists === false) {
      findings.push({
        id: `stuck:delegation:${del.delegationId}`,
        fingerprint: fingerprintOf(['missing_session', del.delegationId, del.assigneeSessionId, del.status]),
        category: 'stuck_work',
        kind: 'stuck_delegation_missing_session',
        subjectName: del.title,
        relatedName: assignee.name,
        actionTarget: { kind: 'delegation', delegationId: del.delegationId },
        technicalDetail: `delegation=${del.delegationId} status=${del.status} session=${del.assigneeSessionId}`,
        detectedAt: now
      })
    }
  }

  // 2. Stuck workflow runs: still marked running/submitted, yet nothing in this process is driving them.
  // Runs already paused to `input-required` by recoverInterruptedRuns() are naturally excluded.
  for (const run of pipelineRuns) {
    if (run.status !== 'working' && run.status !== 'submitted') {
      continue
    }
    if (deps.isPipelineRunActive(run.runId)) {
      continue
    }
    findings.push({
      id: `stuck:workflow_run:${run.runId}`,
      fingerprint: fingerprintOf(['workflow_run', run.runId, run.status, run.updatedAt]),
      category: 'stuck_work',
      kind: 'stuck_workflow_run',
      subjectName: run.pipelineName || run.pipelineId,
      actionTarget: { kind: 'workflow', pipelineId: run.pipelineId, runId: run.runId },
      technicalDetail: `run=${run.runId} pipeline=${run.pipelineId} status=${run.status}`,
      detectedAt: now
    })
  }

  // 3. Safe auto-close + audit for pending approvals whose waiting call is gone and approval has zero effect.
  if (deps.closeNoEffectProposal) {
    for (const proposal of pendingProposals) {
      const closeReason = await findNoEffectApprovalReason(proposal, deps)
      if (!closeReason) {
        continue
      }
      const closed = await deps.closeNoEffectProposal(proposal.proposalId, closeReason).catch(() => null)
      if (!closed) {
        continue
      }
      let auditId: string | null = null
      if (deps.recordAudit) {
        const audit = await deps
          .recordAudit({
            actorKind: 'owner',
            actorBotId: proposal.actorBotId,
            actorBotName: proposal.actorBotName,
            authorizedByBotId: null,
            delegationId: proposal.delegationId,
            action: proposal.action,
            targetId: proposal.proposalId,
            summary: `[Restart check auto-closed ${proposal.proposalId}] ${proposal.summary}`,
            reason: closeReason,
            beforeJson: JSON.stringify({
              proposalId: proposal.proposalId,
              status: 'pending',
              action: proposal.action
            }),
            afterJson: JSON.stringify({
              proposalId: proposal.proposalId,
              status: 'rejected',
              autoClosedBy: 'restart_check',
              reason: closeReason
            })
          })
          .catch(() => null)
        auditId = audit?.auditId ?? null
      }
      autoActions.push({
        id: `auto:approval:${proposal.proposalId}`,
        kind: 'orphaned_approval_closed',
        targetId: proposal.proposalId,
        summary: proposal.summary,
        reason: closeReason,
        auditId,
        appliedAt: now
      })
    }
  }

  return { findings, autoActions }
}

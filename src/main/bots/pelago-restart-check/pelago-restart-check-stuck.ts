// Strictly read-only stuck-work detector: delegations, undriven workflow runs, and stale workflow gate approvals.
// Never mutates proposals, delegations, or workflow runs; read failures are reported as unchecked parts, not missing records.
import { createHash } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import {
  PELAGO_ACTIVE_DELEGATION_STATUSES,
  type PelagoDelegationRecord
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type {
  PelagoRestartCheckFinding,
  PelagoRestartCheckUncheckedPart
} from '../../../shared/ztc-bots/pelago-restart-check-contract'

const ACTIVE_DELEGATION_SET = new Set<string>(PELAGO_ACTIVE_DELEGATION_STATUSES)

function fingerprintOf(parts: readonly (string | number | null | undefined)[]): string {
  return createHash('sha256')
    .update(parts.map((part) => String(part ?? '')).join('\0'))
    .digest('hex')
    .slice(0, 16)
}

export type RestartCheckStuckDeps = {
  bots: readonly Bot[] | null
  delegations: readonly PelagoDelegationRecord[] | null
  pipelineRuns: readonly PelagoPipelineRun[] | null
  pendingPipelineProposals: readonly PelagoGovernanceProposalRecord[] | null
  startupAt: number
  now: number
  /** Returns true if session exists, false if confirmed absent, null if session store is unavailable. */
  sessionExists: (sessionId: string) => Promise<boolean | null>
  /** True when this process is actively driving `runId` after the current startup. */
  isPipelineRunActive: (runId: string) => boolean
  /** Reads a pipeline run by id. Throws on read failure (never returns null for I/O errors). */
  getPipelineRun: (runId: string) => Promise<PelagoPipelineRun | null>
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

export async function collectStuckWorkFindings(deps: RestartCheckStuckDeps): Promise<{
  findings: PelagoRestartCheckFinding[]
  uncheckedParts: PelagoRestartCheckUncheckedPart[]
}> {
  const { bots, delegations, pipelineRuns, pendingPipelineProposals, startupAt, now } = deps
  const botById = bots !== null ? new Map(bots.map((b) => [b.id, b])) : null
  const findings: PelagoRestartCheckFinding[] = []
  const uncheckedParts: PelagoRestartCheckUncheckedPart[] = []
  let sessionCheckFailed = false
  let pipelineRunLookupFailed = false

  // 1. Stuck delegations (only active in-flight statuses; settled/escalated/stalled are already handled).
  for (const del of delegations ?? []) {
    if (!ACTIVE_DELEGATION_SET.has(del.status)) {
      continue
    }
    let assigneeName: string | undefined
    if (botById !== null) {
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
      assigneeName = assignee.name
    }
    if (!del.assigneeSessionId) {
      // Only flag missing session IDs created before this process started so fresh dispatches are never raced.
      if (del.createdAt <= startupAt) {
        findings.push({
          id: `stuck:delegation:${del.delegationId}`,
          fingerprint: fingerprintOf(['no_session_id', del.delegationId, del.status]),
          category: 'stuck_work',
          kind: 'stuck_delegation_missing_session',
          subjectName: del.title,
          ...(assigneeName ? { relatedName: assigneeName } : {}),
          actionTarget: { kind: 'delegation', delegationId: del.delegationId },
          technicalDetail: `delegation=${del.delegationId} status=${del.status} session=none`,
          detectedAt: now
        })
      }
      continue
    }
    let exists: boolean | null
    try {
      exists = await deps.sessionExists(del.assigneeSessionId)
    } catch {
      exists = null
    }
    if (exists === null) {
      if (!sessionCheckFailed) {
        sessionCheckFailed = true
        uncheckedParts.push({ source: 'delegations', reason: 'read_failed', detail: 'sessions' })
      }
      continue
    }
    if (exists === false) {
      findings.push({
        id: `stuck:delegation:${del.delegationId}`,
        fingerprint: fingerprintOf(['missing_session', del.delegationId, del.assigneeSessionId, del.status]),
        category: 'stuck_work',
        kind: 'stuck_delegation_missing_session',
        subjectName: del.title,
        ...(assigneeName ? { relatedName: assigneeName } : {}),
        actionTarget: { kind: 'delegation', delegationId: del.delegationId },
        technicalDetail: `delegation=${del.delegationId} status=${del.status} session=${del.assigneeSessionId}`,
        detectedAt: now
      })
    }
  }

  // 2. Stuck workflow runs: still marked working/submitted, yet nothing in this process is driving them.
  // Runs already paused to `input-required` by recoverInterruptedRuns() are naturally excluded.
  for (const run of pipelineRuns ?? []) {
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

  // 3. Stale workflow gate approvals: strictly read-only report for any pending gate approval left open
  // after its run ended, disappeared, or moved past that gate (e.g. crash between pipeline and org DBs).
  // Never reports on valid waiting gates, company_tool.save, exec.*, im.outbound_file_blocked, or read errors.
  for (const proposal of pendingPipelineProposals ?? []) {
    if (proposal.status !== 'pending' || proposal.action !== 'pipeline.gate_approval') {
      continue
    }
    const { runId, expectedStepExecId } = parseGatePayload(proposal.payloadJson)
    const targetRunId = runId || proposal.targetId
    let run: PelagoPipelineRun | null = null
    if (targetRunId) {
      try {
        run = await deps.getPipelineRun(targetRunId)
      } catch {
        if (!pipelineRunLookupFailed) {
          pipelineRunLookupFailed = true
          uncheckedParts.push({
            source: 'workflow_runs',
            reason: 'read_failed',
            detail: targetRunId
          })
        }
        continue
      }
    }
    const movedPastGate =
      Boolean(run?.cursor.pendingGateStepExecId) &&
      Boolean(expectedStepExecId) &&
      run?.cursor.pendingGateStepExecId !== expectedStepExecId
    if (!run || run.status !== 'input-required' || movedPastGate) {
      findings.push({
        id: `stuck:approval:${proposal.proposalId}`,
        fingerprint: fingerprintOf([
          'stale_gate',
          proposal.proposalId,
          targetRunId,
          run?.status ?? 'missing',
          run?.cursor.pendingGateStepExecId ?? ''
        ]),
        category: 'stuck_work',
        kind: 'stale_workflow_gate_approval',
        subjectName: proposal.summary || proposal.proposalId,
        actionTarget: { kind: 'approval', proposalId: proposal.proposalId },
        technicalDetail: `proposal=${proposal.proposalId} run=${targetRunId || 'none'} runStatus=${run?.status ?? 'missing'}`,
        detectedAt: now
      })
    }
  }

  return { findings, uncheckedParts }
}

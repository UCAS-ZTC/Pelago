import type SyncDatabase from '../../sqlite/sync-database'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { PelagoPipelinesRemote } from './pelago-pipelines-ops'

// Run inside the store's opening transaction. Keep the original evaluation and
// trajectory for canceled attempts. Only a recorded decision can change output.
export function repairPipelineHistory(db: SyncDatabase): void {
  const name = 'v0125-approval-consistency'
  if (db.prepare('SELECT 1 FROM pipeline_data_migrations WHERE name = ?').get(name)) {
    return
  }
  db.exec(`
    UPDATE pipeline_step_executions AS s
    SET status = 'canceled', error_message = coalesce(r.error_message, 'Canceled by owner.'),
        finished_at = coalesce(r.settled_at, r.updated_at), updated_at = coalesce(r.settled_at, r.updated_at)
    FROM pipeline_runs AS r
    WHERE r.run_id = s.run_id AND r.status = 'canceled'
      AND s.node_kind = 'gate_step' AND s.status = 'input-required';

    UPDATE pipeline_runs
    SET paused_reason = NULL, pause_requested = 0,
        cursor_json = json_set(cursor_json, '$.pendingGateStepExecId', NULL,
          '$.pendingGateNodeId', NULL, '$.pendingApprovalProposalId', NULL,
          '$.pendingApprovalTimeoutAt', NULL)
    WHERE status = 'canceled' AND CASE WHEN json_valid(cursor_json) THEN
      json_type(cursor_json) = 'object' AND (
        paused_reason IS NOT NULL OR pause_requested <> 0 OR
        coalesce(json_extract(cursor_json,'$.pendingGateStepExecId'),
          json_extract(cursor_json,'$.pendingGateNodeId'),
          json_extract(cursor_json,'$.pendingApprovalProposalId'),
          json_extract(cursor_json,'$.pendingApprovalTimeoutAt')) IS NOT NULL)
    END;

    UPDATE pipeline_step_executions
    SET gate_result_json = json_set(json_remove(gate_result_json, '$.reasonCode', '$.reasonParams'),
          '$.passed', json(CASE status WHEN 'completed' THEN 'true' ELSE 'false' END)),
        output_json = CASE
          WHEN json_type(gate_result_json, '$.capturedJson') = 'object' THEN output_json
          WHEN NOT json_valid(output_json) THEN output_json
          WHEN json_type(output_json) = 'object' AND json_type(output_json,'$.passed') IS NOT NULL
            THEN json_set(output_json,
              '$.passed', json(CASE status WHEN 'completed' THEN 'true' ELSE 'false' END),
              '$.reason', json_extract(gate_result_json, '$.reason'))
          ELSE output_json END
    WHERE node_kind = 'gate_step' AND CASE WHEN json_valid(gate_result_json) THEN
      json_type(gate_result_json, '$.reason') = 'text' AND
      ((status = 'completed' AND json_extract(gate_result_json, '$.decision') = 'approved') OR
       (status = 'failed' AND json_extract(gate_result_json, '$.decision') = 'rejected'))
    END;
  `)
  db.prepare('INSERT INTO pipeline_data_migrations(name) VALUES (?)').run(name)
}

// The governance database is separate. If the process stopped between the
// pipeline commit and its notification, finish only an evidenced decision.
export async function reconcilePipelineProposals(
  store: Pick<PelagoPipelinesRemote, 'getRun' | 'getStepExecution'>,
  org: Pick<OrcaRuntimeService['pelagoOrg'], 'listPendingPipelineProposals' | 'decideProposal'>
): Promise<void> {
  for (const proposal of await org.listPendingPipelineProposals()) {
    let payload: { runId?: unknown; expectedStepExecId?: unknown }
    try {
      payload = JSON.parse(proposal.payloadJson)
    } catch {
      continue
    }
    if (!payload || payload.runId !== proposal.targetId || typeof payload.expectedStepExecId !== 'string') {
      continue
    }
    const step = await store.getStepExecution(payload.expectedStepExecId)
    if (!step || step.runId !== proposal.targetId || step.nodeKind !== 'gate_step') {
      continue
    }
    const run = await store.getRun(step.runId)
    if (!run || run.cursor.pendingGateStepExecId === step.stepExecId) {
      continue
    }
    if (step.status === 'canceled') {
      await org.decideProposal(proposal.proposalId, 'rejected', step.errorMessage)
    } else if (
      (step.status === 'completed' && step.gateResult?.decision === 'approved') ||
      (step.status === 'failed' && step.gateResult?.decision === 'rejected')
    ) {
      await org.decideProposal(proposal.proposalId, step.gateResult.decision, step.gateResult.decisionNote)
    } else if (
      step.status === 'failed' &&
      (run.status === 'failed' || run.status === 'canceled')
    ) {
      await org.decideProposal(
        proposal.proposalId,
        'rejected',
        step.errorMessage ?? run.errorMessage
      )
    }
  }
}

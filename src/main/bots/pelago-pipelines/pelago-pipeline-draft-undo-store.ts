// Transactional SQLite rollback for the 10-second undo window right after a workflow plan is confirmed.
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoWorkflowDraft } from '../../../shared/ztc-bots/pelago-workflow-plan'
import type SyncDatabase from '../../sqlite/sync-database'
import type { WorkflowApproval, WorkflowToolGrant } from './pelago-pipeline-draft-store'
import { selectPipelineDraft } from './pelago-pipeline-draft-store'
import {
  selectPipelineDefinition,
  upsertPipelineDefinition
} from './pelago-pipelines-definition-store'

export type UndoConfirmPipelineDraftInput = {
  pipelineId: string
  revision: number
  confirmedVersion: number
  draft: PelagoWorkflowDraft
  toolGrants: readonly WorkflowToolGrant[]
  previous: PelagoPipelineDefinition | null
  previousConfirmation: { approval: WorkflowApproval; version: number } | null
}

export type UndoConfirmPipelineDraftOutcome =
  | { outcome: 'done'; draft: PelagoWorkflowDraft }
  | { outcome: 'changed' }

/** Restores the workflow definition, confirmation, and waiting draft if nothing mutated it meanwhile. */
export function undoConfirmPipelineDraft(
  db: SyncDatabase,
  input: UndoConfirmPipelineDraftInput,
  now: number
): UndoConfirmPipelineDraftOutcome {
  const current = selectPipelineDefinition(db, input.pipelineId)
  if (!current || current.version !== input.confirmedVersion) {
    return { outcome: 'changed' }
  }
  const existingDraft = db
    .prepare('SELECT revision, ended_as FROM pipeline_drafts WHERE pipeline_id = ?')
    .get(input.pipelineId)
  if (
    !existingDraft ||
    Number(existingDraft.revision) !== input.revision ||
    existingDraft.ended_as !== 'confirmed'
  ) {
    return { outcome: 'changed' }
  }

  if (input.previous === null) {
    db.prepare('DELETE FROM pipeline_definitions WHERE pipeline_id = ?').run(input.pipelineId)
    db.prepare('DELETE FROM pipeline_cron_slots WHERE pipeline_id = ?').run(input.pipelineId)
    db.prepare('DELETE FROM pipeline_confirmations WHERE pipeline_id = ?').run(input.pipelineId)
  } else {
    upsertPipelineDefinition(db, input.previous)
    if (input.previousConfirmation) {
      db.prepare(
        `INSERT INTO pipeline_confirmations (pipeline_id, version, approval_json) VALUES (?, ?, ?)
         ON CONFLICT(pipeline_id) DO UPDATE SET version = excluded.version, approval_json = excluded.approval_json`
      ).run(
        input.pipelineId,
        input.previousConfirmation.version,
        JSON.stringify(input.previousConfirmation.approval)
      )
    } else {
      db.prepare('DELETE FROM pipeline_confirmations WHERE pipeline_id = ?').run(input.pipelineId)
    }
  }

  db.prepare(
    `UPDATE pipeline_drafts
     SET ended_as = NULL,
         name = ?,
         plan_json = ?,
         definition_json = ?,
         replaces_version = ?,
         created_by_bot_id = ?,
         session_id = ?,
         trial_run_id = ?,
         tool_grants_json = ?,
         updated_at = ?
     WHERE pipeline_id = ? AND revision = ? AND ended_as = 'confirmed'`
  ).run(
    input.draft.name,
    JSON.stringify(input.draft.plan),
    JSON.stringify(input.draft.definition),
    input.draft.replacesVersion,
    input.draft.createdByBotId,
    input.draft.sessionId,
    input.draft.trialRunId,
    JSON.stringify(input.toolGrants),
    now,
    input.pipelineId,
    input.revision
  )
  const restored = selectPipelineDraft(db, input.pipelineId)
  return restored ? { outcome: 'done', draft: restored } : { outcome: 'changed' }
}

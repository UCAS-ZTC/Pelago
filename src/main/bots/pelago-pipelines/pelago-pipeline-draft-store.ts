// Plans that wait for their owner, and the definitions their trials run. Every step is one transaction of
// the bots worker; who may answer is decided before it gets here.
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type {
  PelagoWorkflowDraft,
  PelagoWorkflowPlan
} from '../../../shared/ztc-bots/pelago-workflow-plan'
import type SyncDatabase from '../../sqlite/sync-database'
import {
  selectPipelineDefinition,
  upsertPipelineDefinition
} from './pelago-pipelines-definition-store'

/** One operation of the owner's own tool that a step may call without asking again. `key` is the matter key
 *  of such a call, which holds the server's configuration as it was when the plan was made. */
export type WorkflowToolGrant = {
  nodeId: string
  key: string
  /** The server said it only reads; one that no longer says so asks again. */
  readOnly: boolean
}

/** What comes with the owner's yes, for one version or one trial. */
export type WorkflowApproval = {
  sessionId: string | null
  createdByBotId: string
  reportInChat: boolean
  toolGrants: WorkflowToolGrant[]
  /** The words the owner said yes to. */
  plan: PelagoWorkflowPlan
}

export type PipelineDraftInput = Pick<
  PelagoWorkflowDraft,
  'pipelineId' | 'name' | 'plan' | 'definition' | 'replacesVersion' | 'createdByBotId' | 'sessionId'
> & { toolGrants: readonly WorkflowToolGrant[] }

/** missing: confirmed, discarded or never there; changed: a newer revision waits instead. */
export type PipelineDraftOutcome =
  | { outcome: 'done'; draft: PelagoWorkflowDraft }
  | { outcome: 'missing' }
  | { outcome: 'changed'; draft: PelagoWorkflowDraft }

/** replaced: the saved workflow is no longer the one this plan was made from. */
export type ConfirmPipelineDraftOutcome =
  | Exclude<PipelineDraftOutcome, { outcome: 'done' }>
  | { outcome: 'replaced'; draft: PelagoWorkflowDraft }
  | {
      outcome: 'done'
      draft: PelagoWorkflowDraft
      pipeline: PelagoPipelineDefinition
      previous: PelagoPipelineDefinition | null
      toolGrants: WorkflowToolGrant[]
      previousConfirmation: { approval: WorkflowApproval; version: number } | null
    }

export const NOT_A_TRIAL_SQL = 'run_id NOT IN (SELECT run_id FROM pipeline_run_definitions)'

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)

function rowToDraft(row: Record<string, unknown>): PelagoWorkflowDraft {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: written by savePipelineDraft from the same types.
  const plan = JSON.parse(String(row.plan_json)) as PelagoWorkflowPlan
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: written by savePipelineDraft from the same types.
  const definition = JSON.parse(String(row.definition_json)) as PelagoPipelineDefinition
  return {
    pipelineId: String(row.pipeline_id),
    revision: Number(row.revision),
    name: String(row.name),
    plan,
    definition,
    replacesVersion: row.replaces_version === null ? null : Number(row.replaces_version),
    createdByBotId: String(row.created_by_bot_id),
    sessionId: text(row.session_id),
    trialRunId: text(row.trial_run_id),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at)
  }
}

export function selectPipelineDrafts(db: SyncDatabase): PelagoWorkflowDraft[] {
  return db
    .prepare('SELECT * FROM pipeline_drafts WHERE ended_as IS NULL ORDER BY updated_at DESC')
    .all()
    .map(rowToDraft)
}

export function selectPipelineDraft(
  db: SyncDatabase,
  pipelineId: string
): PelagoWorkflowDraft | null {
  const row = db
    .prepare('SELECT * FROM pipeline_drafts WHERE pipeline_id = ? AND ended_as IS NULL')
    .get(pipelineId)
  return row ? rowToDraft(row) : null
}

/** The next revision of this workflow's plan; one that waited until now is replaced by it. */
export function savePipelineDraft(
  db: SyncDatabase,
  input: PipelineDraftInput,
  now: number
): PelagoWorkflowDraft {
  const last = db
    .prepare('SELECT revision, ended_as, created_at FROM pipeline_drafts WHERE pipeline_id = ?')
    .get(input.pipelineId)
  const createdAt = last && last.ended_as === null ? Number(last.created_at) : now
  db.prepare(
    `INSERT INTO pipeline_drafts (pipeline_id, revision, ended_as, name, plan_json, definition_json,
       replaces_version, created_by_bot_id, session_id, trial_run_id, tool_grants_json, created_at, updated_at)
     VALUES (?, 1, NULL, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
     ON CONFLICT(pipeline_id) DO UPDATE SET
       revision = pipeline_drafts.revision + 1, ended_as = NULL, name = excluded.name,
       plan_json = excluded.plan_json, definition_json = excluded.definition_json,
       replaces_version = excluded.replaces_version, created_by_bot_id = excluded.created_by_bot_id,
       session_id = excluded.session_id, trial_run_id = NULL, tool_grants_json = excluded.tool_grants_json, created_at = excluded.created_at,
       updated_at = excluded.updated_at`
  ).run(
    input.pipelineId,
    input.name,
    JSON.stringify(input.plan),
    JSON.stringify(input.definition),
    input.replacesVersion,
    input.createdByBotId,
    input.sessionId,
    JSON.stringify(input.toolGrants),
    createdAt,
    now
  )
  return selectPipelineDraft(db, input.pipelineId)!
}

function setPipelineDraftTrialRun(
  db: SyncDatabase,
  pipelineId: string,
  revision: number,
  runId: string
): void {
  db.prepare(
    'UPDATE pipeline_drafts SET trial_run_id = ? WHERE pipeline_id = ? AND revision = ? AND ended_as IS NULL'
  ).run(runId, pipelineId, revision)
}

/** Only the revision stays: the plan's words are not kept once it has ended. */
export function endPipelineDraft(
  db: SyncDatabase,
  pipelineId: string,
  as: 'confirmed' | 'discarded' | 'deleted'
): boolean {
  const result = db
    .prepare(
      `UPDATE pipeline_drafts SET ended_as = ?, name = '', plan_json = '{}', definition_json = '{}',
         session_id = NULL, trial_run_id = NULL, tool_grants_json = '[]'
       WHERE pipeline_id = ? AND ended_as IS NULL`
    )
    .run(as, pipelineId)
  return Number(result.changes) > 0
}

export function endPipelineDraftsOfBot(db: SyncDatabase, botId: string): number {
  const mine = selectPipelineDrafts(db).filter((draft) => draft.createdByBotId === botId)
  return mine.filter((draft) => endPipelineDraft(db, draft.pipelineId, 'deleted')).length
}

function waitingRevision(
  db: SyncDatabase,
  pipelineId: string,
  revision: number
): PipelineDraftOutcome {
  const draft = selectPipelineDraft(db, pipelineId)
  return !draft
    ? { outcome: 'missing' }
    : { outcome: draft.revision === revision ? 'done' : 'changed', draft }
}

export function discardPipelineDraft(
  db: SyncDatabase,
  pipelineId: string,
  revision: number
): PipelineDraftOutcome {
  const waiting = waitingRevision(db, pipelineId, revision)
  if (waiting.outcome === 'done') {
    endPipelineDraft(db, pipelineId, 'discarded')
  }
  return waiting
}

function approvalOfDraft(db: SyncDatabase, draft: PelagoWorkflowDraft): WorkflowApproval {
  const row = db
    .prepare('SELECT tool_grants_json FROM pipeline_drafts WHERE pipeline_id = ?')
    .get(draft.pipelineId)
  return {
    sessionId: draft.sessionId,
    createdByBotId: draft.createdByBotId,
    reportInChat: draft.plan.reportInChat,
    plan: draft.plan,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: written by savePipelineDraft from the same type.
    toolGrants: JSON.parse(String(row?.tool_grants_json ?? '[]')) as WorkflowToolGrant[]
  }
}

export function confirmPipelineDraft(
  db: SyncDatabase,
  pipelineId: string,
  revision: number,
  now: number
): ConfirmPipelineDraftOutcome {
  const waiting = waitingRevision(db, pipelineId, revision)
  if (waiting.outcome !== 'done') {
    return waiting
  }
  const { draft } = waiting
  const previous = selectPipelineDefinition(db, pipelineId)
  if ((previous?.version ?? null) !== draft.replacesVersion) {
    return { outcome: 'replaced', draft }
  }
  const previousConfirmation = selectConfirmation(db, pipelineId)
  const approval = approvalOfDraft(db, draft)
  const pipeline = upsertPipelineDefinition(db, {
    ...draft.definition,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now
  })
  db.prepare(
    `INSERT INTO pipeline_confirmations (pipeline_id, version, approval_json) VALUES (?, ?, ?)
     ON CONFLICT(pipeline_id) DO UPDATE SET version = excluded.version, approval_json = excluded.approval_json`
  ).run(pipelineId, pipeline.version, JSON.stringify(approval))
  endPipelineDraft(db, pipelineId, 'confirmed')
  return {
    outcome: 'done',
    draft,
    pipeline,
    previous,
    toolGrants: approval.toolGrants,
    previousConfirmation
  }
}

/** A trial runs the waiting plan as it stands, with its own yes, for this run only. */
export function keepTrialOfDraft(
  db: SyncDatabase,
  runId: string,
  pipelineId: string,
  revision: number
): PelagoPipelineDefinition {
  const waiting = waitingRevision(db, pipelineId, revision)
  if (waiting.outcome !== 'done') {
    throw new Error('The plan changed before its trial started.')
  }
  db.prepare(
    'INSERT INTO pipeline_run_definitions (run_id, definition_json, approval_json) VALUES (?, ?, ?)'
  ).run(
    runId,
    JSON.stringify(waiting.draft.definition),
    JSON.stringify(approvalOfDraft(db, waiting.draft))
  )
  setPipelineDraftTrialRun(db, pipelineId, revision, runId)
  return waiting.draft.definition
}

/** The last plan of this workflow its owner confirmed, and the version that became of it. */
export function selectConfirmation(
  db: SyncDatabase,
  pipelineId: string
): { approval: WorkflowApproval; version: number } | null {
  const row = db
    .prepare('SELECT approval_json, version FROM pipeline_confirmations WHERE pipeline_id = ?')
    .get(pipelineId)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: written by confirmPipelineDraft from the same type.
  return row
    ? { approval: JSON.parse(String(row.approval_json)) as WorkflowApproval, version: Number(row.version) }
    : null
}

/** What this waiting plan would let its steps call unasked. */
export function selectDraftGrants(db: SyncDatabase, pipelineId: string): WorkflowToolGrant[] {
  const draft = selectPipelineDraft(db, pipelineId)
  return draft ? approvalOfDraft(db, draft).toolGrants : []
}

/** The yes this run stands on, and the version it was given for; null for a trial, which has its own. */
export function selectApprovalForRun(
  db: SyncDatabase,
  runId: string
): { approval: WorkflowApproval; version: number | null } | null {
  const row =
    db
      .prepare(
        'SELECT approval_json, NULL AS version FROM pipeline_run_definitions WHERE run_id = ?'
      )
      .get(runId) ??
    db
      .prepare(
        `SELECT c.approval_json, c.version FROM pipeline_confirmations c
           JOIN pipeline_runs r ON r.pipeline_id = c.pipeline_id WHERE r.run_id = ?`
      )
      .get(runId)
  return row
    ? {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: written above from the same type.
        approval: JSON.parse(String(row.approval_json)) as WorkflowApproval,
        version: row.version === null ? null : Number(row.version)
      }
    : null
}

/** A trial's own copy, never the saved version; every other run goes on with the saved one. */
export function selectDefinitionForRun(
  db: SyncDatabase,
  runId: string
): PelagoPipelineDefinition | null {
  const own = db
    .prepare('SELECT definition_json FROM pipeline_run_definitions WHERE run_id = ?')
    .get(runId)
  if (own) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: written by keepTrialOfDraft from the same type.
    return JSON.parse(String(own.definition_json)) as PelagoPipelineDefinition
  }
  const run = db.prepare('SELECT pipeline_id FROM pipeline_runs WHERE run_id = ?').get(runId)
  return run ? selectPipelineDefinition(db, String(run.pipeline_id)) : null
}

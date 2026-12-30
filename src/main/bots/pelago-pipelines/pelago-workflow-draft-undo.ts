// Short-lived in-memory undo receipts for owner workflow plan confirmations (10s UI window, 30s server grace).
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoWorkflowDraft } from '../../../shared/ztc-bots/pelago-workflow-plan'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { WorkflowApproval, WorkflowToolGrant } from './pelago-pipeline-draft-store'

export const WORKFLOW_CONFIRM_UNDO_UI_WINDOW_MS = 10_000
/** Small grace beyond the 10s UI window so clicks near the end of the countdown never fail due to IPC latency. */
export const WORKFLOW_CONFIRM_UNDO_SERVER_GRACE_MS = 30_000

export type DraftConfirmUndoSnapshot = {
  pipelineId: string
  revision: number
  confirmedVersion: number
  confirmedAt: number
  expiresAt: number
  draft: PelagoWorkflowDraft
  toolGrants: readonly WorkflowToolGrant[]
  previous: PelagoPipelineDefinition | null
  previousConfirmation: { approval: WorkflowApproval; version: number } | null
}

const undoSnapshots = new Map<string, DraftConfirmUndoSnapshot>()

const snapshotKey = (pipelineId: string, revision: number): string => `${pipelineId}\u0000${revision}`

function pruneExpiredSnapshots(now: number): void {
  for (const [key, entry] of undoSnapshots) {
    if (entry.expiresAt <= now) {
      undoSnapshots.delete(key)
    }
  }
}

export function rememberDraftConfirmUndo(
  entry: Omit<DraftConfirmUndoSnapshot, 'expiresAt'>,
  now = entry.confirmedAt
): void {
  pruneExpiredSnapshots(now)
  undoSnapshots.set(snapshotKey(entry.pipelineId, entry.revision), {
    ...entry,
    expiresAt: entry.confirmedAt + WORKFLOW_CONFIRM_UNDO_SERVER_GRACE_MS
  })
}

export function clearDraftConfirmUndoForTests(): void {
  undoSnapshots.clear()
}

export async function undoWorkflowDraftConfirm(
  runtime: OrcaRuntimeService,
  input: { pipelineId: string; revision: number },
  now = Date.now()
): Promise<PelagoWorkflowDraft> {
  pruneExpiredSnapshots(now)
  const key = snapshotKey(input.pipelineId, input.revision)
  const snap = undoSnapshots.get(key)
  if (!snap || snap.expiresAt <= now) {
    undoSnapshots.delete(key)
    throw new Error(
      '[undo_expired] The undo window for this confirmation has ended. You can still edit or switch off the workflow on the Workflows page.'
    )
  }
  const activeRuns = await runtime.pelagoPipelines
    .store()
    .listRuns({ pipelineId: input.pipelineId, limit: 5 })
  if (activeRuns.some((run) => run.createdAt >= snap.confirmedAt)) {
    undoSnapshots.delete(key)
    throw new Error(
      '[undo_conflict] This workflow has already started a run since confirmation and cannot be undone here.'
    )
  }
  const result = await runtime.pelagoPipelines.store().undoConfirmDraft(
    {
      pipelineId: snap.pipelineId,
      revision: snap.revision,
      confirmedVersion: snap.confirmedVersion,
      draft: snap.draft,
      toolGrants: snap.toolGrants,
      previous: snap.previous,
      previousConfirmation: snap.previousConfirmation
    },
    now
  )
  undoSnapshots.delete(key)
  if (result.outcome !== 'done') {
    throw new Error(
      '[undo_conflict] This workflow was changed after confirmation and can no longer be undone.'
    )
  }
  await runtime.pelagoPipelines.syncSchedule()
  await runtime.pelagoOrg.recordAudit({
    actorKind: 'owner',
    actorBotId: null,
    actorBotName: null,
    authorizedByBotId: null,
    delegationId: null,
    action: 'pipeline.upsert',
    targetId: snap.pipelineId,
    summary: `Undid confirmation of workflow "${snap.draft.name}" (plan revision ${snap.revision})`,
    reason: null,
    beforeJson: JSON.stringify({ pipeline: snap.draft.definition }),
    afterJson: JSON.stringify({ undoneConfirm: true, revision: snap.revision, pipeline: snap.previous })
  })
  runtime.notifyBotsChanged({ kinds: ['pipelines'] })
  return result.draft
}

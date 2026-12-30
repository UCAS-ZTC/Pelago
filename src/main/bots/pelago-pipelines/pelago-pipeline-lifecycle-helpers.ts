// Prior-step restoration, workspace cursor sync, and completion/failure settlement for pipeline runs.
import { randomUUID } from 'node:crypto'
import { PipelineStepFailureError } from './pelago-pipeline-step-failure'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerificationSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { revokeMatterRequestGrantsForPipelineRun } from '../pelago-org/pelago-matter-request-grants'
import type { PelagoPipelineEngineDeps } from './pelago-pipeline-engine'
import { inspectFolderSnapshotDiff } from './pelago-pipeline-folder-snapshot'
import type { PipelineNodeRuntimeState } from './pelago-pipeline-node-executor'
import type { PelagoPipelineWorkspaceContext } from './pelago-pipeline-workspace-binding'

export type PipelineLifecycleEmitFn = (
  type: string,
  payload: Record<string, unknown>,
  result: Record<string, unknown>
) => Promise<void>

type PipelineStore = ReturnType<PelagoPipelineEngineDeps['store']>

export async function restorePipelinePriorSteps(
  store: PipelineStore,
  claimed: PelagoPipelineRun
): Promise<{
  stepsById: Record<string, Record<string, unknown>>
  priorCompletedStepsByNodeId: Map<string, PelagoPipelineStepExecution>
  priorPausedStepsByNodeId: Map<string, PelagoPipelineStepExecution>
  lastOutput: Record<string, unknown> | null
  lastArtifactIds: string[]
  lastVerification: PelagoVerificationSummary | null
}> {
  const priorSteps = await store.listStepExecutions(claimed.runId)
  const stepsById: Record<string, Record<string, unknown>> = {}
  const priorCompletedStepsByNodeId = new Map<string, PelagoPipelineStepExecution>()
  const priorPausedStepsByNodeId = new Map<string, PelagoPipelineStepExecution>()
  let lastOutput = claimed.cursor.lastAgentOutput ?? claimed.output
  let lastArtifactIds = claimed.cursor.lastAgentArtifactIds ?? [...claimed.artifactIds]
  let lastVerification = claimed.cursor.lastAgentVerification ?? null
  for (const s of priorSteps) {
    if (s.status === 'input-required') {
      priorPausedStepsByNodeId.set(s.nodeId, s)
    }
    if (s.status !== 'completed') {
      continue
    }
    priorCompletedStepsByNodeId.set(s.nodeId, s)
    if (!s.output) {
      continue
    }
    stepsById[s.nodeId] = s.output
    if (s.nodeKind !== 'agent_step') {
      continue
    }
    lastOutput = claimed.cursor.lastAgentOutput ?? s.output
    lastArtifactIds = claimed.cursor.lastAgentArtifactIds ?? [...s.artifactIds]
    if (claimed.cursor.lastAgentVerification === undefined && s.verification) {
      lastVerification = s.verification
    }
  }
  return {
    stepsById,
    priorCompletedStepsByNodeId,
    priorPausedStepsByNodeId,
    lastOutput,
    lastArtifactIds,
    lastVerification
  }
}

export async function prepareAndSyncPipelineWorkspace(args: {
  deps: PelagoPipelineEngineDeps
  store: PipelineStore
  claimed: PelagoPipelineRun
  def: PelagoPipelineDefinition
  skipShellGates: boolean
  now: () => number
}): Promise<PelagoPipelineWorkspaceContext | null> {
  const { deps, store, claimed, def, skipShellGates, now } = args
  const hadPersistedFolderSnapshot = Boolean(claimed.cursor.folderSnapshot)
  const workspace = deps.prepareRunWorkspace
    ? await deps.prepareRunWorkspace(claimed, def, { skipShellGates })
    : null
  if (def.requiresWorkspace && !workspace && claimed.triggerKind !== 'eval_replay') {
    throw new Error(
      `Pipeline "${def.name}" requires an active live workspace, but the bound workspace is missing, archived, or unavailable.`
    )
  }
  let workspaceCursorDirty = false
  if (
    workspace?.isIsolatedBranch &&
    !workspace.isFolderSnapshot &&
    (workspace.effectiveWorktreeId !== claimed.cursor.isolatedWorktreeId ||
      (workspace.baseCommit && workspace.baseCommit !== claimed.cursor.isolatedWorktreeBaseCommit))
  ) {
    claimed.cursor.isolatedWorktreeId = workspace.effectiveWorktreeId
    if (workspace.baseCommit) {
      claimed.cursor.isolatedWorktreeBaseCommit = workspace.baseCommit
    }
    workspaceCursorDirty = true
  }
  if (workspace?.isFolderSnapshot && workspace.folderSnapshot) {
    const prevSnap = claimed.cursor.folderSnapshot
    if (!prevSnap || prevSnap.sandboxDir !== workspace.folderSnapshot.sandboxDir) {
      claimed.cursor.folderSnapshot = workspace.folderSnapshot
      workspaceCursorDirty = true
    }
  }
  if (workspaceCursorDirty) {
    const savedCursor = await store.updateRunState(claimed.runId, ['working'], {
      cursor: claimed.cursor,
      updatedAt: now()
    })
    if (
      !savedCursor &&
      !hadPersistedFolderSnapshot &&
      workspace?.isFolderSnapshot &&
      workspace.folderSnapshot &&
      workspace.folderSnapshot.runId === claimed.runId
    ) {
      const latest = await store.getRun(claimed.runId).catch(() => null)
      if (latest?.status === 'canceled') {
        const { discardFolderSnapshot } = await import('./pelago-pipeline-folder-snapshot')
        await discardFolderSnapshot({ snapshot: workspace.folderSnapshot }).catch(() => undefined)
      }
      throw new Error('Pipeline run state changed while initializing non-Git folder snapshot.')
    }
  }
  return workspace
}

export async function settleCompletedPipelineRun(args: {
  deps: PelagoPipelineEngineDeps
  store: PipelineStore
  claimed: PelagoPipelineRun
  ctx: PipelineNodeRuntimeState
  def: PelagoPipelineDefinition
  now: () => number
  emitIfLive: PipelineLifecycleEmitFn
}): Promise<PelagoPipelineRun> {
  const { deps, store, claimed, ctx, def, now, emitIfLive } = args
  if (ctx.run.cursor.folderSnapshot) {
    const snapStats = await inspectFolderSnapshotDiff({
      snapshot: ctx.run.cursor.folderSnapshot,
      vaultSecrets: []
    }).catch(() => null)
    if (snapStats) {
      ctx.run.cursor.folderSnapshot = {
        ...ctx.run.cursor.folderSnapshot,
        changedFileCount: snapStats.diff.changedFileCount
      }
    }
  }
  const finishedAt = now()
  const finalOutput = ctx.lastOutput ?? ctx.run.state
  const settled = (
    await store.commitRunTransition({
      from: ['working'],
      patch: {
        status: 'completed',
        state: ctx.run.state,
        cursor: ctx.run.cursor,
        artifactIds: ctx.run.artifactIds,
        output: finalOutput,
        totalCostUsd: ctx.run.totalCostUsd,
        settledAt: finishedAt,
        updatedAt: finishedAt
      },
      event: {
        eventId: `ptraj_${randomUUID().slice(0, 12)}`,
        runId: claimed.runId,
        stepExecId: null,
        nodeId: null,
        iteration: null,
        kind: 'run_settled',
        summary: `Completed "${def.name}" · $${ctx.run.totalCostUsd.toFixed(4)}`,
        data: {
          status: 'completed',
          costUsd: ctx.run.totalCostUsd,
          artifactCount: ctx.run.artifactIds.length
        },
        createdAt: finishedAt
      }
    })
  )?.run
  if (!settled) {
    return (await store.getRun(claimed.runId)) ?? ctx.run
  }
  revokeMatterRequestGrantsForPipelineRun(claimed.runId)
  deps.notifyChanged()
  await deps.onRunSettled?.(settled)
  await deps.onRunEnded?.(settled)
  await emitIfLive(
    'pipeline.run.completed',
    { artifactIds: settled.artifactIds, pipelineName: def.name },
    { ok: true, status: 'completed', costUsd: settled.totalCostUsd, output: finalOutput }
  )
  return settled
}

export async function settleFailedPipelineRun(args: {
  deps: PelagoPipelineEngineDeps
  store: PipelineStore
  claimed: PelagoPipelineRun
  def: PelagoPipelineDefinition
  error: unknown
  ts: number
  emitIfLive: PipelineLifecycleEmitFn
}): Promise<PelagoPipelineRun> {
  const { deps, store, claimed, def, error, ts, emitIfLive } = args
  const current = await store.getRun(claimed.runId)
  if (current?.status === 'canceled' || current?.status === 'input-required') {
    return current
  }
  const message = error instanceof Error ? error.message : String(error)
  const failedOutput =
    error instanceof PipelineStepFailureError && error.output ? error.output : undefined
  const failedTransition = await store.commitRunTransition({
    from: ['working'],
    patch: {
      status: 'failed',
      state: claimed.state,
      cursor: claimed.cursor,
      artifactIds: claimed.artifactIds,
      ...(failedOutput ? { output: failedOutput } : {}),
      errorMessage: message,
      totalCostUsd: claimed.totalCostUsd,
      settledAt: ts,
      updatedAt: ts
    },
    event: {
      eventId: `ptraj_${randomUUID().slice(0, 12)}`,
      runId: claimed.runId,
      stepExecId: null,
      nodeId: claimed.cursor.activeNodeId ?? null,
      iteration: null,
      kind: 'run_settled',
      summary: `Failed: ${message}`,
      data: { status: 'failed', error: message, ...(failedOutput ? { output: failedOutput } : {}) },
      createdAt: ts
    },
    closeSteps: { status: 'failed', reason: message, includeWaiting: true }
  })
  if (!failedTransition) {
    return (await store.getRun(claimed.runId)) ?? claimed
  }
  const { run: failed, previousCursor } = failedTransition
  revokeMatterRequestGrantsForPipelineRun(claimed.runId)
  if (previousCursor.pendingApprovalProposalId) {
    await deps
      .settleApprovalProposal?.(previousCursor.pendingApprovalProposalId, 'rejected', message)
      .catch(() => undefined)
  }
  deps.notifyChanged()
  await deps.onRunSettled?.(failed)
  await deps.onRunEnded?.(failed)
  await emitIfLive(
    'pipeline.run.failed',
    { error: message, pipelineName: def.name },
    { ok: false, status: 'failed', error: message, ...(failedOutput ? { output: failedOutput } : {}) }
  )
  return failed
}

// Run execution lifecycle (CAS claim, resume restoration, timeout, completion/pause/failure settlement).
import { randomUUID } from 'node:crypto'
import {
  PELAGO_PIPELINE_DEFAULT_TIMEOUT_MS,
  type PelagoPipelineDefinition,
  type PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { clearDryRunArtifacts } from './pelago-pipeline-dryrun-artifacts'
import type { PelagoPipelineEngineDeps } from './pelago-pipeline-engine'
import { inspectFolderSnapshotDiff } from './pelago-pipeline-folder-snapshot'
import { settlePausedPipelineRun } from './pelago-pipeline-pause-settlement'
import {
  PipelinePauseSignal,
  executePipelineNode,
  type PipelineNodeExecutorDeps,
  type PipelineNodeRuntimeState
} from './pelago-pipeline-node-executor'

export async function executePipelineRunLifecycle(args: {
  deps: PelagoPipelineEngineDeps
  activeControllers: Map<string, AbortController>
  initialRun: PelagoPipelineRun
  def: PelagoPipelineDefinition
  skipShellGates: boolean
  alreadyClaimed?: boolean
  executeSubpipeline?: PipelineNodeExecutorDeps['executeSubpipeline']
}): Promise<PelagoPipelineRun> {
  const { deps, activeControllers, initialRun, def, skipShellGates } = args
  const now = () => (deps.now ? deps.now() : Date.now())
  const store = deps.store()
  const startedAt = now()

  const claimed = args.alreadyClaimed
    ? initialRun
    : await store.updateRunState(initialRun.runId, ['submitted', 'input-required'], {
        status: 'working',
        pausedReason: null,
        pauseRequested: false,
        startedAt: initialRun.startedAt ?? startedAt,
        updatedAt: startedAt
      })
  if (!claimed) {
    return (await store.getRun(initialRun.runId)) ?? initialRun
  }

  const nextDepth = claimed.pipelineDepth + 1
  const ancestorPipelineIds = [
    ...new Set([...(claimed.cursor.ancestorPipelineIds ?? []), def.pipelineId])
  ]
  const emitIfLive = async (
    type: string,
    payload: Record<string, unknown>,
    result: Record<string, unknown>
  ): Promise<void> => {
    if (claimed.dryRunSinks) {
      return
    }
    await deps.emitEvent({
      type,
      source: `pipeline:${def.pipelineId}`,
      subject: claimed.runId,
      correlationId: claimed.correlationId,
      depth: nextDepth,
      payload: {
        runId: claimed.runId,
        pipelineId: def.pipelineId,
        ancestorPipelineIds,
        ...payload
      },
      result
    })
  }

  const controller = new AbortController()
  activeControllers.set(claimed.runId, controller)
  const isActiveOwner = (): boolean => activeControllers.get(claimed.runId) === controller
  const runTimeoutMs = def.maxDurationMs ?? PELAGO_PIPELINE_DEFAULT_TIMEOUT_MS
  const runTimer = setTimeout(
    () => controller.abort(new Error(`Pipeline run exceeded maxDurationMs (${runTimeoutMs}ms).`)),
    runTimeoutMs
  )
  runTimer.unref?.()

  try {
    deps.notifyChanged()
    await emitIfLive(
      'pipeline.run.started',
      { dryRunSinks: claimed.dryRunSinks },
      { ok: true, status: 'working' }
    )

    const priorSteps = await store.listStepExecutions(claimed.runId)
    const stepsById: Record<string, Record<string, unknown>> = {}
    const priorCompletedStepsByNodeId = new Map<string, (typeof priorSteps)[number]>()
    const priorPausedStepsByNodeId = new Map<string, (typeof priorSteps)[number]>()
    let restoredOutput = claimed.cursor.lastAgentOutput ?? claimed.output
    let restoredArtifactIds = claimed.cursor.lastAgentArtifactIds ?? [...claimed.artifactIds]
    let restoredVerification = claimed.cursor.lastAgentVerification ?? null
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
      restoredOutput = claimed.cursor.lastAgentOutput ?? s.output
      restoredArtifactIds = claimed.cursor.lastAgentArtifactIds ?? [...s.artifactIds]
      if (claimed.cursor.lastAgentVerification === undefined && s.verification) {
        restoredVerification = s.verification
      }
    }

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

    const ctx: PipelineNodeRuntimeState = {
      run: claimed,
      definition: def,
      stepsById,
      priorCompletedStepsByNodeId,
      priorPausedStepsByNodeId,
      lastOutput: restoredOutput,
      lastArtifactIds: restoredArtifactIds,
      lastVerification: restoredVerification,
      loopContext: null,
      skipShellGates,
      workspace,
      signal: controller.signal
    }

    const nodeDeps: PipelineNodeExecutorDeps = {
      executeAgentStep: deps.executeAgentStep,
      executeRemoteAgentStep: deps.executeRemoteAgentStep,
      evaluateGate: deps.evaluateGate,
      executeSubpipeline: args.executeSubpipeline,
      applySinks: (...params) => {
        controller.signal.throwIfAborted()
        return deps.applySinks(...params)
      },
      saveStep: async (step) => {
        if (!isActiveOwner()) {
          throw controller.signal.reason ?? new Error('Pipeline execution superseded.')
        }
        await store.saveStepExecution(step, true)
        deps.notifyChanged()
      },
      persistRunProgress: async (runState) => {
        if (!isActiveOwner()) {
          return
        }
        const patch = {
          state: runState.state,
          cursor: runState.cursor,
          artifactIds: runState.artifactIds,
          totalCostUsd: runState.totalCostUsd,
          updatedAt: now()
        }
        const updated = await store.updateRunState(runState.runId, ['working'], patch)
        if (!updated && isActiveOwner()) {
          const latest = await store.getRun(runState.runId)
          if (latest?.status === 'input-required' && latest.pausedReason === 'owner_paused') {
            await store.updateRunState(runState.runId, ['input-required'], patch)
          }
        }
        deps.notifyChanged()
      },
      appendTrajectory: async (ev) => {
        if (!isActiveOwner()) {
          return
        }
        await store.appendTrajectory({
          eventId: `ptraj_${randomUUID().slice(0, 12)}`,
          runId: ev.runId,
          stepExecId: ev.stepExecId ?? null,
          nodeId: ev.nodeId ?? null,
          iteration: ev.iteration ?? null,
          kind: ev.kind,
          summary: ev.summary,
          data: ev.data ?? null,
          createdAt: now()
        })
      },
      emitStepEvent: async (type, _runState, data) => {
        controller.signal.throwIfAborted()
        await emitIfLive(type, data, { ok: type !== 'pipeline.gate.failed', ...data })
      },
      isPauseRequested: async (runId) => (await store.getRun(runId))?.pauseRequested === true,
      now: deps.now
    }

    await executePipelineNode(nodeDeps, ctx, def.rootNode, false)
    if (!isActiveOwner()) {
      return (await store.getRun(claimed.runId)) ?? ctx.run
    }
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
    deps.notifyChanged()
    await deps.onRunSettled?.(settled)
    await emitIfLive(
      'pipeline.run.completed',
      { artifactIds: settled.artifactIds, pipelineName: def.name },
      { ok: true, status: 'completed', costUsd: settled.totalCostUsd, output: finalOutput }
    )
    return settled
  } catch (error) {
    if (!isActiveOwner()) {
      return (await store.getRun(claimed.runId)) ?? claimed
    }
    const ts = now()
    if (error instanceof PipelinePauseSignal) {
      return settlePausedPipelineRun({ deps, claimed, def, error, ts, emitIfLive })
    }

    const current = await store.getRun(claimed.runId)
    if (current?.status === 'canceled' || current?.status === 'input-required') {
      return current
    }
    const message = error instanceof Error ? error.message : String(error)
    const failedTransition = await store.commitRunTransition({
      from: ['working'],
      patch: {
        status: 'failed', state: claimed.state, cursor: claimed.cursor,
        artifactIds: claimed.artifactIds, errorMessage: message,
        totalCostUsd: claimed.totalCostUsd, settledAt: ts, updatedAt: ts
      },
      event: {
        eventId: `ptraj_${randomUUID().slice(0, 12)}`, runId: claimed.runId,
        stepExecId: null, nodeId: claimed.cursor.activeNodeId ?? null, iteration: null,
        kind: 'run_settled', summary: `Failed: ${message}`,
        data: { status: 'failed', error: message }, createdAt: ts
      },
      closeSteps: { status: 'failed', reason: message, includeWaiting: true }
    })
    if (!failedTransition) {
      return (await store.getRun(claimed.runId)) ?? claimed
    }
    const { run: failed, previousCursor } = failedTransition
    if (previousCursor.pendingApprovalProposalId) {
      await deps.settleApprovalProposal?.(previousCursor.pendingApprovalProposalId, 'rejected', message).catch(() => undefined)
    }
    deps.notifyChanged()
    await deps.onRunSettled?.(failed)
    await emitIfLive('pipeline.run.failed', { error: message, pipelineName: def.name }, { ok: false, status: 'failed', error: message })
    return failed
  } finally {
    clearTimeout(runTimer)
    if (claimed.dryRunSinks) { clearDryRunArtifacts(claimed.runId) }
    if (activeControllers.get(claimed.runId) === controller) { activeControllers.delete(claimed.runId) }
  }
}

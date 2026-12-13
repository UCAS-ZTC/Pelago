// Run execution lifecycle (CAS claim, resume restoration, timeout, completion/pause/failure settlement).
import { randomUUID } from 'node:crypto'
import {
  PELAGO_PIPELINE_DEFAULT_TIMEOUT_MS,
  type PelagoPipelineDefinition,
  type PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoPipelineEngineDeps } from './pelago-pipeline-engine'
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
    let restoredOutput = claimed.cursor.lastAgentOutput ?? claimed.output
    let restoredArtifactIds = claimed.cursor.lastAgentArtifactIds ?? [...claimed.artifactIds]
    let restoredVerification = claimed.cursor.lastAgentVerification ?? null
    for (const s of priorSteps) {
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

    const ctx: PipelineNodeRuntimeState = {
      run: claimed,
      definition: def,
      stepsById,
      priorCompletedStepsByNodeId,
      lastOutput: restoredOutput,
      lastArtifactIds: restoredArtifactIds,
      lastVerification: restoredVerification,
      loopContext: null,
      skipShellGates,
      signal: controller.signal
    }

    const nodeDeps: PipelineNodeExecutorDeps = {
      executeAgentStep: deps.executeAgentStep,
      executeRemoteAgentStep: deps.executeRemoteAgentStep,
      evaluateGate: deps.evaluateGate,
      executeSubpipeline: args.executeSubpipeline,
      applySinks: deps.applySinks,
      saveStep: async (step) => {
        if (!isActiveOwner()) {
          return
        }
        await store.saveStepExecution(step)
        deps.notifyChanged()
      },
      persistRunProgress: async (runState) => {
        if (!isActiveOwner()) {
          return
        }
        await store.updateRunState(runState.runId, ['working'], {
          state: runState.state,
          cursor: runState.cursor,
          artifactIds: runState.artifactIds,
          totalCostUsd: runState.totalCostUsd,
          updatedAt: now()
        })
        deps.notifyChanged()
      },
      appendTrajectory: async (ev) => {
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
        await emitIfLive(type, data, { ok: type !== 'pipeline.gate.failed', ...data })
      },
      isPauseRequested: async (runId) => (await store.getRun(runId))?.pauseRequested === true,
      now: deps.now
    }

    await executePipelineNode(nodeDeps, ctx, def.rootNode, false)
    if (!isActiveOwner()) {
      return (await store.getRun(claimed.runId)) ?? ctx.run
    }
    const finishedAt = now()
    const finalOutput = ctx.lastOutput ?? ctx.run.state
    const settled = await store.updateRunState(claimed.runId, ['working'], {
      status: 'completed',
      state: ctx.run.state,
      cursor: ctx.run.cursor,
      artifactIds: ctx.run.artifactIds,
      output: finalOutput,
      totalCostUsd: ctx.run.totalCostUsd,
      settledAt: finishedAt,
      updatedAt: finishedAt
    })
    if (!settled) {
      return (await store.getRun(claimed.runId)) ?? ctx.run
    }
    await store.appendTrajectory({
      eventId: `ptraj_${randomUUID().slice(0, 12)}`,
      runId: claimed.runId,
      stepExecId: null,
      nodeId: null,
      iteration: null,
      kind: 'run_settled',
      summary: `Completed "${def.name}" · $${settled.totalCostUsd.toFixed(4)}`,
      data: {
        status: 'completed',
        costUsd: settled.totalCostUsd,
        artifactCount: settled.artifactIds.length
      },
      createdAt: finishedAt
    })
    deps.notifyChanged()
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
      if (
        error.reason === 'human_approval' &&
        deps.createApprovalProposal &&
        !claimed.dryRunSinks
      ) {
        const proposalId = await deps
          .createApprovalProposal({
            run: claimed,
            title: error.approvalTitle ?? 'Pipeline approval required',
            prompt: error.approvalPrompt ?? 'Approve to continue pipeline.',
            stepExecId: error.stepExecId
          })
          .catch(() => null)
        if (proposalId) {
          claimed.cursor.pendingApprovalProposalId = proposalId
        }
      }
      const paused = await store.updateRunState(claimed.runId, ['working'], {
        status: 'input-required',
        pausedReason: error.reason,
        pauseRequested: false,
        state: claimed.state,
        cursor: claimed.cursor,
        artifactIds: claimed.artifactIds,
        totalCostUsd: claimed.totalCostUsd,
        updatedAt: ts
      })
      if (!paused) {
        return (await store.getRun(claimed.runId)) ?? claimed
      }
      await store.appendTrajectory({
        eventId: `ptraj_${randomUUID().slice(0, 12)}`,
        runId: claimed.runId,
        stepExecId: error.stepExecId ?? null,
        nodeId: claimed.cursor.activeNodeId ?? null,
        iteration: null,
        kind: 'run_paused',
        summary: `Paused (${error.reason}): ${error.approvalPrompt ?? error.message}`,
        data: { pausedReason: error.reason },
        createdAt: ts
      })
      deps.notifyChanged()
      await emitIfLive(
        'pipeline.run.paused',
        { pausedReason: error.reason },
        { ok: false, status: 'input-required', pausedReason: error.reason }
      )
      return paused
    }

    const current = await store.getRun(claimed.runId)
    if (current?.status === 'canceled' || current?.status === 'input-required') {
      return current
    }
    const message = error instanceof Error ? error.message : String(error)
    const failed = await store.updateRunState(claimed.runId, ['working'], {
      status: 'failed',
      state: claimed.state,
      cursor: claimed.cursor,
      artifactIds: claimed.artifactIds,
      errorMessage: message,
      totalCostUsd: claimed.totalCostUsd,
      settledAt: ts,
      updatedAt: ts
    })
    if (!failed) {
      return (await store.getRun(claimed.runId)) ?? claimed
    }
    await store.appendTrajectory({
      eventId: `ptraj_${randomUUID().slice(0, 12)}`,
      runId: claimed.runId,
      stepExecId: null,
      nodeId: claimed.cursor.activeNodeId ?? null,
      iteration: null,
      kind: 'run_settled',
      summary: `Failed: ${message}`,
      data: { status: 'failed', error: message },
      createdAt: ts
    })
    deps.notifyChanged()
    await emitIfLive(
      'pipeline.run.failed',
      { error: message, pipelineName: def.name },
      { ok: false, status: 'failed', error: message }
    )
    return failed
  } finally {
    clearTimeout(runTimer)
    if (activeControllers.get(claimed.runId) === controller) {
      activeControllers.delete(claimed.runId)
    }
  }
}

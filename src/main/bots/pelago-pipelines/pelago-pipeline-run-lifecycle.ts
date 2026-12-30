// Run execution lifecycle (CAS claim, resume restoration, timeout, completion/pause/failure settlement).
import { randomUUID } from 'node:crypto'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { fittingPipelineDurationMs } from '../../../shared/ztc-bots/pelago-pipeline-step-mode'
import { clearDryRunArtifacts } from './pelago-pipeline-dryrun-artifacts'
import type { PelagoPipelineEngineDeps } from './pelago-pipeline-engine'
import { evaluatePipelineGate } from './pelago-pipeline-gates'

export type EvalHumanApprovalContext = {
  simulateHumanApprovals: boolean
  baselineDecisionsByNodeId: Readonly<Record<string, 'approved' | 'rejected'>>
}

const evalHumanApprovalContexts = new BoundedMap<string, EvalHumanApprovalContext>({
  maxEntries: 64
})

export function registerEvalHumanApprovalContext(
  correlationId: string,
  context: EvalHumanApprovalContext
): void {
  if (correlationId) {
    evalHumanApprovalContexts.set(correlationId, context)
  }
}

export function readEvalHumanApprovalContext(
  correlationId: string | undefined
): EvalHumanApprovalContext | null {
  return correlationId ? (evalHumanApprovalContexts.get(correlationId) ?? null) : null
}

export function clearEvalHumanApprovalContext(correlationId: string | undefined): void {
  if (correlationId) {
    evalHumanApprovalContexts.delete(correlationId)
  }
}
import {
  prepareAndSyncPipelineWorkspace,
  restorePipelinePriorSteps,
  settleCompletedPipelineRun,
  settleFailedPipelineRun
} from './pelago-pipeline-lifecycle-helpers'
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
        pipelineName: def.name,
        ancestorPipelineIds,
        ...payload
      },
      result
    })
  }

  const controller = new AbortController()
  activeControllers.set(claimed.runId, controller)
  const isActiveOwner = (): boolean => activeControllers.get(claimed.runId) === controller
  const runTimeoutMs = def.maxDurationMs ?? fittingPipelineDurationMs(def.rootNode)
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

    const restored = await restorePipelinePriorSteps(store, claimed)
    const workspace = await prepareAndSyncPipelineWorkspace({
      deps,
      store,
      claimed,
      def,
      skipShellGates,
      now
    })

    const ctx: PipelineNodeRuntimeState = {
      run: claimed,
      definition: def,
      ...restored,
      loopContext: null,
      skipShellGates,
      workspace,
      signal: controller.signal
    }

    const evalApprovalCtx =
      claimed.dryRunSinks === true && claimed.triggerKind === 'eval_replay'
        ? readEvalHumanApprovalContext(claimed.correlationId)
        : null
    const canSimulateHumanApprovals =
      claimed.dryRunSinks === true &&
      claimed.triggerKind === 'eval_replay' &&
      evalApprovalCtx?.simulateHumanApprovals === true

    const nodeDeps: PipelineNodeExecutorDeps = {
      executeAgentStep: deps.executeAgentStep,
      executeRemoteAgentStep: deps.executeRemoteAgentStep,
      evaluateGate: async (nodeCtx, gateNode, evalRoot) => {
        if (
          gateNode.gate.kind === 'human_approval' &&
          canSimulateHumanApprovals &&
          nodeCtx.run.dryRunSinks === true &&
          nodeCtx.run.triggerKind === 'eval_replay'
        ) {
          const decision = evalApprovalCtx?.baselineDecisionsByNodeId[gateNode.id] ?? null
          return evaluatePipelineGate(
            {
              getArtifact: async () => null,
              getManyArtifactSummaries: async () => [],
              checkSourceFreshness: async () => [],
              now: deps.now
            },
            {
              gate: gateNode.gate,
              evalRoot,
              prevStepArtifactIds: nodeCtx.lastArtifactIds,
              runArtifactIds: nodeCtx.run.artifactIds,
              runId: nodeCtx.run.runId,
              dryRunSinks: true,
              simulateHumanApprovals: true,
              baselineApprovalDecision: decision
            }
          )
        }
        return deps.evaluateGate(nodeCtx, gateNode, evalRoot)
      },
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
      callsOfStep: deps.callsOfStep,
      now: deps.now
    }

    await executePipelineNode(nodeDeps, ctx, def.rootNode, false)
    if (!isActiveOwner()) {
      return (await store.getRun(claimed.runId)) ?? ctx.run
    }
    return await settleCompletedPipelineRun({ deps, store, claimed, ctx, def, now, emitIfLive })
  } catch (error) {
    if (!isActiveOwner()) {
      return (await store.getRun(claimed.runId)) ?? claimed
    }
    const ts = now()
    if (error instanceof PipelinePauseSignal) {
      return settlePausedPipelineRun({ deps, claimed, def, error, ts, emitIfLive })
    }
    return await settleFailedPipelineRun({ deps, store, claimed, def, error, ts, emitIfLive })
  } finally {
    clearTimeout(runTimer)
    if (claimed.dryRunSinks) { clearDryRunArtifacts(claimed.runId) }
    if (activeControllers.get(claimed.runId) === controller) { activeControllers.delete(claimed.runId) }
  }
}

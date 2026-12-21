// Typed renderer RPC client for Pelago SOP Pipelines (`pelago.pipelines.*`).
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineEvalReport,
  PelagoPipelineModelOverride,
  PelagoPipelineRun,
  PelagoPipelineSchedule,
  PelagoPipelineSequenceNode,
  PelagoPipelineStepExecution,
  PelagoPipelineTrajectoryEvent
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerifiedArtifactSummary } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'

export { usePelagoPipelineRunDetail, usePelagoPipelinesData } from './use-pelago-pipelines-data'

export type PelagoPipelinesRpcTarget = Parameters<typeof callRuntimeRpc>[0]
const defaultTarget = (): PelagoPipelinesRpcTarget => ownBotHost().target

export function isLegacyPipelinesRpcError(err: unknown): boolean {
  if (err instanceof RuntimeRpcCallError && err.code === 'method_not_found') {
    return true
  }
  const msg = err instanceof Error ? err.message : String(err)
  return /method_not_found|unknown method|not implemented/i.test(msg)
}

export function listPelagoPipelines(
  target: PelagoPipelinesRpcTarget = defaultTarget(),
  enabledOnly = false
): Promise<{ pipelines: PelagoPipelineDefinition[] }> {
  return callRuntimeRpc(target, 'pelago.pipelines.list', { enabledOnly })
}

export function upsertPelagoPipeline(
  params: {
    pipelineId?: string
    name: string
    description?: string | null
    enabled?: boolean
    rootNode: PelagoPipelineSequenceNode
    defaultState?: Record<string, unknown>
    defaultWorktreeId?: string | null
    maxTotalCostUsd?: number | null
    maxDurationMs?: number | null
    maxConcurrentRuns?: number
    cooldownMs?: number
    ownerBotId?: string | null
    schedule?: PelagoPipelineSchedule | null
  },
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ pipeline: PelagoPipelineDefinition | null; proposed: boolean }> {
  return callRuntimeRpc(target, 'pelago.pipelines.upsert', params)
}

export function setPelagoPipelineSchedule(
  pipelineId: string,
  schedule: PelagoPipelineSchedule | null,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{
  pipeline: PelagoPipelineDefinition | null
  nextRunAt: number | null
  proposed: boolean
}> {
  return callRuntimeRpc(target, 'pelago.pipelines.schedule.set', { pipelineId, schedule })
}

export function togglePelagoPipeline(
  pipelineId: string,
  enabled: boolean,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ pipeline: PelagoPipelineDefinition | null; proposed: boolean }> {
  return callRuntimeRpc(target, 'pelago.pipelines.toggle', { pipelineId, enabled })
}

export function deletePelagoPipeline(
  pipelineId: string,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ removed: boolean; proposed: boolean }> {
  return callRuntimeRpc(target, 'pelago.pipelines.delete', { pipelineId })
}

export function startPelagoPipelineRun(
  params: {
    pipelineId: string
    input?: Record<string, unknown>
    worktreeId?: string
    dryRunSinks?: boolean
    modelOverrides?: PelagoPipelineModelOverride[]
  },
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ run: PelagoPipelineRun }> {
  return callRuntimeRpc(target, 'pelago.pipelines.run', params)
}

export function listPelagoPipelineRuns(
  filter: { pipelineId?: string; limit?: number } = {},
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ runs: PelagoPipelineRun[]; total?: number }> {
  return callRuntimeRpc(target, 'pelago.pipelines.runs.list', filter)
}

export function getPelagoPipelineRun(
  runId: string,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{
  run: PelagoPipelineRun | null
  steps: PelagoPipelineStepExecution[]
  trajectory: PelagoPipelineTrajectoryEvent[]
  artifacts: PelagoVerifiedArtifactSummary[]
}> {
  return callRuntimeRpc(target, 'pelago.pipelines.runs.get', { runId, includeTrajectory: true })
}

export function pausePelagoPipelineRun(
  runId: string,
  interrupt = false,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ run: PelagoPipelineRun | null }> {
  return callRuntimeRpc(target, 'pelago.pipelines.runs.pause', { runId, interrupt })
}

export function resumePelagoPipelineRun(
  runId: string,
  note?: string,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ run: PelagoPipelineRun | null }> {
  return callRuntimeRpc(target, 'pelago.pipelines.runs.resume', {
    runId,
    ...(note?.trim() ? { note: note.trim() } : {})
  })
}

export function cancelPelagoPipelineRun(
  runId: string,
  reason?: string,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ run: PelagoPipelineRun | null }> {
  return callRuntimeRpc(target, 'pelago.pipelines.runs.cancel', {
    runId,
    ...(reason?.trim() ? { reason: reason.trim() } : {})
  })
}

export function decidePelagoPipelineGate(
  runId: string,
  decision: 'approved' | 'rejected',
  note?: string,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ run: PelagoPipelineRun | null }> {
  return callRuntimeRpc(target, 'pelago.pipelines.runs.decideGate', {
    runId,
    decision,
    ...(note?.trim() ? { note: note.trim() } : {})
  })
}

export function startPelagoPipelineEval(
  params: {
    pipelineId: string
    baselineRunIds: string[]
    overrides: PelagoPipelineModelOverride[]
    skipShellGates?: boolean
  },
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ report: PelagoPipelineEvalReport }> {
  return callRuntimeRpc(target, 'pelago.pipelines.eval.compare', params)
}

export function listPelagoPipelineEvals(
  pipelineId?: string,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ reports: PelagoPipelineEvalReport[] }> {
  return callRuntimeRpc(target, 'pelago.pipelines.eval.list', {
    ...(pipelineId ? { pipelineId } : {}),
    limit: 20
  })
}

export function applyPelagoPipelineEval(
  evalId: string,
  options?: { stepIds?: string[]; reason?: string },
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ pipeline: PelagoPipelineDefinition; updatedStepIds: string[] }> {
  return callRuntimeRpc(target, 'pelago.pipelines.eval.apply', {
    evalId,
    ...(options?.stepIds?.length ? { stepIds: options.stepIds } : {}),
    ...(options?.reason ? { reason: options.reason } : {})
  })
}

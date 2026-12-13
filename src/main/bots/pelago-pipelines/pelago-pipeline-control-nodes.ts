// Parallel fan-out/join AST executor for PelagoPipelineEngine (re-exports executeLoopNode).
import {
  PELAGO_PIPELINE_MAX_STATE_BYTES,
  type PelagoPipelineNode,
  type PelagoPipelineParallelNode
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerificationSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { markPipelineNodeCompleted } from './pelago-pipeline-branch-node'
import { aggregateVerificationSummaries } from './pelago-pipeline-gates'
import {
  PipelineLoopBounceSignal,
  PipelinePauseSignal,
  type PipelineNodeExecutorDeps,
  type PipelineNodeRuntimeState
} from './pelago-pipeline-signals'

export { executeLoopNode } from './pelago-pipeline-loop-node'

export type RunChildNodeFn = (
  deps: PipelineNodeExecutorDeps,
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineNode,
  inLoop: boolean
) => Promise<void>

function collectBranchNodeIds(node: PelagoPipelineNode, out: string[]): void {
  out.push(node.id)
  if (node.kind === 'sequence') {
    for (const child of node.steps) {
      collectBranchNodeIds(child, out)
    }
  } else if (node.kind === 'parallel') {
    for (const child of node.branches) {
      collectBranchNodeIds(child, out)
    }
  } else if (node.kind === 'loop') {
    for (const child of node.body) {
      collectBranchNodeIds(child, out)
    }
  } else if (node.kind === 'branch') {
    for (const child of [...node.thenSteps, ...(node.elseSteps ?? [])]) {
      collectBranchNodeIds(child, out)
    }
  }
}

function restoreSkippedBranchResult(
  ctx: PipelineNodeRuntimeState,
  branch: PelagoPipelineNode
): {
  output: Record<string, unknown> | undefined
  artifactIds: string[]
  verification: PelagoVerificationSummary | null
} {
  const ids: string[] = []
  collectBranchNodeIds(branch, ids)
  let output: Record<string, unknown> | undefined = Object.hasOwn(ctx.stepsById, branch.id)
    ? ctx.stepsById[branch.id]
    : undefined
  const artifactIds: string[] = []
  const verifications: PelagoVerificationSummary[] = []
  for (const id of ids) {
    if (Object.hasOwn(ctx.stepsById, id)) {
      output = ctx.stepsById[id]
    }
    const rec = ctx.priorCompletedStepsByNodeId?.get(id)
    if (!rec) {
      continue
    }
    for (const aid of rec.artifactIds) {
      if (!artifactIds.includes(aid)) {
        artifactIds.push(aid)
      }
    }
    if (rec.verification) {
      verifications.push(rec.verification)
    }
  }
  return { output, artifactIds, verification: aggregateVerificationSummaries(verifications) }
}

function mergeBranchStateDelta(
  ctx: PipelineNodeRuntimeState,
  baselineKeys: ReadonlySet<string>,
  baselineState: Record<string, unknown>,
  branchState: Record<string, unknown>
): void {
  const nextState: Record<string, unknown> = { ...ctx.run.state }
  let changed = false
  for (const [k, v] of Object.entries(branchState)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
      continue
    }
    if (!baselineKeys.has(k) || JSON.stringify(v) !== JSON.stringify(baselineState[k])) {
      nextState[k] = v
      changed = true
    }
  }
  if (!changed) {
    return
  }
  if (
    hasForbiddenJsonKey(nextState) ||
    Buffer.byteLength(JSON.stringify(nextState), 'utf8') > PELAGO_PIPELINE_MAX_STATE_BYTES
  ) {
    throw new Error('Merged parallel branch state exceeded safety or byte budget.')
  }
  ctx.run.state = nextState
}

export async function executeParallelNode(
  deps: PipelineNodeExecutorDeps,
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineParallelNode,
  inLoop: boolean,
  now: () => number,
  runChild: RunChildNodeFn
): Promise<void> {
  const maxConc = Math.max(1, Math.min(node.branches.length, node.maxConcurrency ?? 4))
  const joinPolicy = node.joinPolicy ?? 'all'
  const errors: Error[] = []
  const branchOutputs: Record<string, unknown> = {}
  const branchArtifactIds: string[] = []
  const branchVerifications: PelagoVerificationSummary[] = []
  let controlSignal: PipelinePauseSignal | PipelineLoopBounceSignal | null = null

  const groupController = new AbortController()
  const onParentAbort = () => groupController.abort(ctx.signal.reason)
  if (ctx.signal.aborted) {
    groupController.abort(ctx.signal.reason)
  } else {
    ctx.signal.addEventListener('abort', onParentAbort, { once: true })
  }

  let cursorIdx = 0
  const runWorker = async (): Promise<void> => {
    while (cursorIdx < node.branches.length && !groupController.signal.aborted) {
      const branch = node.branches[cursorIdx++]
      if (!branch) {
        continue
      }
      const baselineState = structuredClone(ctx.run.state)
      const baselineKeys = new Set(Object.keys(baselineState))
      const isolatedState = structuredClone(baselineState)
      const costBefore = ctx.run.totalCostUsd
      const branchCtx: PipelineNodeRuntimeState = {
        ...ctx,
        run: { ...ctx.run, state: isolatedState, totalCostUsd: costBefore },
        stepsById: { ...ctx.stepsById },
        lastOutput: null,
        lastArtifactIds: [],
        lastVerification: null,
        signal: groupController.signal
      }
      try {
        await runChild(deps, branchCtx, branch, inLoop)
        const restored =
          branchCtx.lastOutput === null && branchCtx.lastArtifactIds.length === 0
            ? restoreSkippedBranchResult(branchCtx, branch)
            : null
        const existingOut = Object.hasOwn(branchCtx.stepsById, branch.id)
          ? branchCtx.stepsById[branch.id]
          : undefined
        branchOutputs[branch.id] = branchCtx.lastOutput ?? existingOut ?? restored?.output ?? {}
        mergeBranchStateDelta(ctx, baselineKeys, baselineState, branchCtx.run.state)
        const mergedArtifacts =
          branchCtx.lastArtifactIds.length > 0
            ? branchCtx.lastArtifactIds
            : (restored?.artifactIds ?? [])
        for (const aid of mergedArtifacts) {
          if (!branchArtifactIds.includes(aid)) {
            branchArtifactIds.push(aid)
          }
        }
        const branchVerif = branchCtx.lastVerification ?? restored?.verification ?? null
        if (branchVerif) {
          branchVerifications.push(branchVerif)
        }
      } catch (err) {
        if (err instanceof PipelinePauseSignal || err instanceof PipelineLoopBounceSignal) {
          if (!controlSignal) {
            controlSignal = err
            groupController.abort(err)
          }
          return
        }
        const errorObj = err instanceof Error ? err : new Error(String(err))
        errors.push(errorObj)
        branchOutputs[branch.id] = { error: errorObj.message }
        if (joinPolicy === 'all') {
          groupController.abort(errorObj)
          return
        }
      } finally {
        const deltaCost = Math.max(0, branchCtx.run.totalCostUsd - costBefore)
        if (deltaCost > 0) {
          ctx.run.totalCostUsd = Number((ctx.run.totalCostUsd + deltaCost).toFixed(6))
        }
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: maxConc }, () => runWorker()))
  } finally {
    ctx.signal.removeEventListener('abort', onParentAbort)
  }

  if (controlSignal) {
    await deps.persistRunProgress(ctx.run)
    throw controlSignal
  }
  if (errors.length > 0 && joinPolicy === 'all') {
    await deps.persistRunProgress(ctx.run)
    throw errors[0]
  }

  const mergedOutput: Record<string, unknown> = {
    branches: branchOutputs,
    completedBranches: node.branches.length - errors.length,
    totalBranches: node.branches.length,
    failedBranches: errors.length,
    ok: errors.length === 0
  }
  ctx.stepsById[node.id] = mergedOutput
  ctx.lastOutput = mergedOutput
  ctx.lastArtifactIds = branchArtifactIds
  ctx.lastVerification = aggregateVerificationSummaries(branchVerifications)
  ctx.run.cursor.lastAgentOutput = mergedOutput
  ctx.run.cursor.lastAgentArtifactIds = [...branchArtifactIds]
  ctx.run.cursor.lastAgentVerification = ctx.lastVerification
  markPipelineNodeCompleted(ctx, node.id, inLoop)
  ctx.run.updatedAt = now()
  await deps.persistRunProgress(ctx.run)
}

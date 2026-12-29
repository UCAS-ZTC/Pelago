// Child subpipeline orchestration with transitive privilege guards, cost cap propagation, and abort cascading.
import {
  PELAGO_PIPELINE_DEFAULT_TIMEOUT_MS,
  type PelagoPipelineRun,
  type PelagoPipelineSubpipelineNode
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { fittingPipelineDurationMs } from '../../../shared/ztc-bots/pelago-pipeline-step-mode'
import type { PelagoPipelineEngineDeps, StartPipelineRunInput } from './pelago-pipeline-engine'
import { analyzePipelineSecurityScope } from './pelago-pipeline-security-scope'
import {
  PipelinePauseSignal,
  isUntrustedEventPipelineRun,
  type PipelineNodeRuntimeState,
  type SubpipelineExecOutcome
} from './pelago-pipeline-signals'

export type SubpipelineRunnerHost = {
  deps: PelagoPipelineEngineDeps
  startRun: (input: StartPipelineRunInput) => Promise<PelagoPipelineRun>
  waitForRun: (runId: string) => Promise<PelagoPipelineRun | null>
  cancelRun: (runId: string, reason?: string) => Promise<PelagoPipelineRun | null>
}

export async function executeSubpipelineChildRun(
  host: SubpipelineRunnerHost,
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineSubpipelineNode,
  renderedInput: Record<string, unknown>,
  existingChildRunId: string | null,
  onChildStarted?: (childRunId: string) => Promise<void>
): Promise<SubpipelineExecOutcome> {
  if (ctx.signal.aborted) {
    if (ctx.signal.reason instanceof PipelinePauseSignal) {
      throw ctx.signal.reason
    }
    throw new Error(
      ctx.signal.reason instanceof Error
        ? ctx.signal.reason.message
        : 'Parent pipeline run aborted.'
    )
  }

  const store = host.deps.store()
  const allDefs = await store.listDefinitions(false)
  const childDef = allDefs.find((d) => d.pipelineId === node.pipelineId) ?? null
  if (!childDef) {
    throw new Error(`Subpipeline not found: ${node.pipelineId}`)
  }

  const scope = analyzePipelineSecurityScope(allDefs, childDef.rootNode, childDef.pipelineId)
  const isPrivilegedChild =
    scope.hasShell ||
    scope.hasWriteFile ||
    scope.hasIm ||
    scope.hasSharedSink ||
    scope.hasRemote ||
    scope.unresolvedChildIds.length > 0

  if (!ctx.run.actsForOwner && isPrivilegedChild) {
    throw new Error(
      `External pipeline run cannot invoke privileged subpipeline "${childDef.name}".`
    )
  }

  // Prevent unprivileged bots (including multi-hop bot -> subpipeline -> subpipeline chains) from smuggling privileged pipelines.
  const isBotOriginated =
    Boolean(ctx.run.initiatedByBotId) &&
    !ctx.run.initiatedByBotId!.startsWith('event:') &&
    ctx.run.triggerKind !== 'owner' &&
    ctx.run.triggerKind !== 'schedule'
  if (isBotOriginated && isPrivilegedChild && host.deps.canBotInvokePrivilegedPipeline) {
    const allowed = await host.deps.canBotInvokePrivilegedPipeline(ctx.run.initiatedByBotId!, {
      hasShell: scope.hasShell,
      hasWriteFile: scope.hasWriteFile,
      hasRemote: scope.hasRemote
    })
    if (!allowed) {
      throw new Error(
        `Bot caller is not authorized to invoke privileged subpipeline "${childDef.name}".`
      )
    }
  }

  let childRun: PelagoPipelineRun | null = null
  if (existingChildRunId) {
    childRun = await store.getRun(existingChildRunId)
  }
  if (!childRun) {
    const inheritedOverrides = ctx.run.modelOverrides.filter(
      (o) => o.targetKind === 'all' || o.targetKind === 'bot'
    )
    const ancestors = [
      ...new Set([...(ctx.run.cursor.ancestorPipelineIds ?? []), ctx.definition.pipelineId])
    ]
    const parentMax = ctx.definition.maxTotalCostUsd
    const parentRemainingCostUsd =
      parentMax !== null
        ? Math.max(0.001, Number((parentMax - ctx.run.totalCostUsd).toFixed(6)))
        : null

    childRun = await host.startRun({
      pipelineId: node.pipelineId,
      input: renderedInput,
      worktreeId:
        node.inheritWorktree === false
          ? null
          : (ctx.workspace?.effectiveWorktreeId ?? ctx.run.worktreeId),
      ...(node.inheritWorktree !== false &&
      (ctx.workspace?.folderSnapshot ?? ctx.run.cursor.folderSnapshot)
        ? { inheritedFolderSnapshot: ctx.workspace?.folderSnapshot ?? ctx.run.cursor.folderSnapshot }
        : {}),
      triggerKind: ctx.run.triggerKind === 'eval_replay' ? 'eval_replay' : 'subpipeline',
      provenance: ctx.run.provenance,
      actsForOwner: ctx.run.actsForOwner,
      initiatedByBotId: ctx.run.initiatedByBotId,
      correlationId: ctx.run.correlationId,
      parentRunId: ctx.run.runId,
      pipelineDepth: ctx.run.pipelineDepth + 1,
      ancestorPipelineIds: ancestors,
      dryRunSinks: ctx.run.dryRunSinks,
      skipShellGates: ctx.skipShellGates,
      ...(isUntrustedEventPipelineRun(ctx.run) ? { untrustedEventSource: true } : {}),
      modelOverrides: inheritedOverrides,
      maxTotalCostUsdOverride: parentRemainingCostUsd
    })
    await onChildStarted?.(childRun.runId)
  }

  const childRunId = childRun.runId
  // The child ends by its own limit; this one only catches a child that never answers.
  const timeoutMs =
    node.timeoutMs ??
    Math.max(
      PELAGO_PIPELINE_DEFAULT_TIMEOUT_MS,
      childDef.maxDurationMs ?? fittingPipelineDurationMs(childDef.rootNode)
    )
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null
  const cancelChild = (reason: string) => {
    void host.cancelRun(childRunId, reason).catch(() => undefined)
  }
  let rejectOnPause: ((signal: PipelinePauseSignal) => void) | null = null
  const pausePromise = new Promise<never>((_resolve, reject) => {
    rejectOnPause = reject
  })
  pausePromise.catch(() => undefined)
  const onParentAbort = () => {
    if (ctx.signal.reason instanceof PipelinePauseSignal) {
      rejectOnPause?.(ctx.signal.reason)
      return
    }
    const msg =
      ctx.signal.reason instanceof Error
        ? ctx.signal.reason.message
        : 'Parent pipeline run aborted.'
    cancelChild(msg)
  }
  if (ctx.signal.aborted) {
    if (ctx.signal.reason instanceof PipelinePauseSignal) {
      throw ctx.signal.reason
    }
    onParentAbort()
  } else {
    ctx.signal.addEventListener('abort', onParentAbort, { once: true })
  }

  let settled: PelagoPipelineRun | null = childRun
  try {
    if (childRun.status === 'submitted' || childRun.status === 'working') {
      const waitPromise = host.waitForRun(childRunId)
      waitPromise.catch(() => undefined)
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          cancelChild(`Subpipeline "${node.title}" exceeded timeout (${timeoutMs}ms).`)
          reject(new Error(`Subpipeline "${node.title}" exceeded timeout (${timeoutMs}ms).`))
        }, timeoutMs)
      })
      settled = await Promise.race([waitPromise, timeoutPromise, pausePromise])
    }
  } finally {
    if (timeoutHandle !== null) {
      clearTimeout(timeoutHandle)
    }
    ctx.signal.removeEventListener('abort', onParentAbort)
  }

  const finalRun = settled ?? (await store.getRun(childRunId)) ?? childRun
  return {
    childRunId: finalRun.runId,
    status: finalRun.status,
    output: finalRun.output ?? finalRun.state ?? {},
    artifactIds: [...finalRun.artifactIds],
    verification: finalRun.cursor.lastAgentVerification ?? null,
    costUsd: finalRun.totalCostUsd,
    errorMessage: finalRun.errorMessage,
    pausedReason: finalRun.pausedReason,
    pendingApprovalProposalId: finalRun.cursor.pendingApprovalProposalId ?? null
  }
}

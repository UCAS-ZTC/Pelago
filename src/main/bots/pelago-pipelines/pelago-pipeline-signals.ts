// Control-flow signals and evaluation-root builder shared by pipeline AST node executors.
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineDefinition,
  PelagoPipelineGateResult,
  PelagoPipelineGateStepNode,
  PelagoPipelinePausedReason,
  PelagoPipelineRemoteAgentStepNode,
  PelagoPipelineRun,
  PelagoPipelineStepExecution,
  PelagoPipelineSubpipelineNode,
  PelagoPipelineTrajectoryKind
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type {
  PelagoTaskState,
  PelagoVerificationSummary
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { StepDriverOutcome } from './pelago-pipeline-step-driver'

export class PipelinePauseSignal extends Error {
  constructor(
    readonly reason: PelagoPipelinePausedReason,
    readonly stepExecId?: string,
    readonly approvalTitle?: string,
    readonly approvalPrompt?: string
  ) {
    super(`Pipeline paused (${reason})`)
    this.name = 'PipelinePauseSignal'
  }
}

export class PipelineLoopBounceSignal extends Error {
  constructor(
    readonly feedback: string,
    readonly ungroundedTexts: string[],
    readonly gateResult: PelagoPipelineGateResult
  ) {
    super('Loop gate triggered rework')
    this.name = 'PipelineLoopBounceSignal'
  }
}

export type PipelineNodeRuntimeState = {
  run: PelagoPipelineRun
  definition: PelagoPipelineDefinition
  stepsById: Record<string, Record<string, unknown>>
  priorCompletedStepsByNodeId?: ReadonlyMap<string, PelagoPipelineStepExecution>
  lastOutput: Record<string, unknown> | null
  lastArtifactIds: string[]
  lastVerification: PelagoVerificationSummary | null
  loopContext: {
    loopNodeId: string
    iteration: number
    maxIterations: number
    feedback: string
    ungroundedTexts: string[]
  } | null
  skipShellGates: boolean
  signal: AbortSignal
}

export type SubpipelineExecOutcome = {
  childRunId: string
  status: PelagoTaskState
  output: Record<string, unknown>
  artifactIds: string[]
  verification: PelagoVerificationSummary | null
  costUsd: number
  errorMessage?: string | null
  pausedReason?: string | null
}

export type RemoteStepExecOutcome = {
  remoteTaskId: string
  output: Record<string, unknown>
  artifactIds: string[]
  verification: PelagoVerificationSummary | null
  costUsd: number
}

export type PipelineNodeExecutorDeps = {
  executeAgentStep: (
    ctx: PipelineNodeRuntimeState,
    node: PelagoPipelineAgentStepNode,
    stepExecId: string,
    evalRoot: Record<string, unknown>
  ) => Promise<StepDriverOutcome>
  executeRemoteAgentStep?: (
    ctx: PipelineNodeRuntimeState,
    node: PelagoPipelineRemoteAgentStepNode,
    stepExecId: string,
    prompt: string,
    renderedInput: Record<string, unknown>,
    sourcePath: string | null
  ) => Promise<RemoteStepExecOutcome>
  evaluateGate: (
    ctx: PipelineNodeRuntimeState,
    node: PelagoPipelineGateStepNode,
    evalRoot: Record<string, unknown>
  ) => Promise<PelagoPipelineGateResult>
  executeSubpipeline?: (
    ctx: PipelineNodeRuntimeState,
    node: PelagoPipelineSubpipelineNode,
    stepExecId: string,
    renderedInput: Record<string, unknown>,
    existingChildRunId: string | null,
    onChildStarted?: (childRunId: string) => Promise<void>
  ) => Promise<SubpipelineExecOutcome>
  applySinks: (
    ctx: PipelineNodeRuntimeState,
    node: PelagoPipelineAgentStepNode | PelagoPipelineRemoteAgentStepNode,
    evalRoot: Record<string, unknown>,
    stepArtifactIds: readonly string[],
    stepVerification: PelagoVerificationSummary | null
  ) => Promise<string[]>
  saveStep: (step: PelagoPipelineStepExecution) => Promise<void>
  persistRunProgress: (run: PelagoPipelineRun) => Promise<void>
  appendTrajectory: (input: {
    runId: string
    stepExecId?: string | null
    nodeId?: string | null
    iteration?: number | null
    kind: PelagoPipelineTrajectoryKind
    summary: string
    data?: Record<string, unknown> | null
  }) => Promise<void>
  emitStepEvent: (
    type: string,
    run: PelagoPipelineRun,
    data: Record<string, unknown>
  ) => Promise<void>
  isPauseRequested: (runId: string) => Promise<boolean>
  now?: () => number
}

export function buildPipelineEvalRoot(ctx: PipelineNodeRuntimeState): Record<string, unknown> {
  return {
    input: ctx.run.input,
    state: ctx.run.state,
    steps: ctx.stepsById,
    prev: {
      ...ctx.lastOutput,
      artifactId: ctx.lastArtifactIds[0] ?? '',
      artifactIds: ctx.lastArtifactIds,
      verification: ctx.lastVerification
    },
    output: ctx.lastOutput ?? {},
    verification: ctx.lastVerification ?? {},
    loop: ctx.loopContext ?? { iteration: 1, maxIterations: 1, feedback: '', ungroundedTexts: [] }
  }
}

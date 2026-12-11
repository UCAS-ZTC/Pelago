// Control-flow signals and evaluation-root builder shared by pipeline AST node executors.
import type {
  PelagoPipelineDefinition,
  PelagoPipelineGateResult,
  PelagoPipelinePausedReason,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerificationSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'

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

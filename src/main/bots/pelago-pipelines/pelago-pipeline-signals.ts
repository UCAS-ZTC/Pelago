// Control-flow signals and evaluation-root builder shared by pipeline AST node executors.
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineDefinition,
  PelagoPipelineGateResult,
  PelagoPipelineGateStepNode,
  PelagoPipelineModelOverride,
  PelagoPipelinePausedReason,
  PelagoPipelineRemoteAgentStepNode,
  PelagoPipelineRun,
  PelagoPipelineStepExecution,
  PelagoPipelineSubpipelineNode,
  PelagoPipelineTrajectoryKind,
  PelagoPipelineTriggerKind
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type {
  PelagoTaskState,
  PelagoVerificationSummary
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { StepDriverOutcome } from './pelago-pipeline-step-driver'
import type { StepCalls } from './pelago-pipeline-tool-record'
import type { PelagoPipelinesRemote } from './pelago-pipelines-ops'
import {
  buildPipelineWorkspaceEvalObject,
  type PelagoPipelineWorkspaceContext
} from './pelago-pipeline-workspace-binding'

export type StartPipelineRunInput = {
  pipelineId: string
  input?: Record<string, unknown>
  worktreeId?: string | null
  triggerKind: PelagoPipelineTriggerKind
  provenance: 'owner' | 'external'
  actsForOwner: boolean
  initiatedByBotId?: string | null
  correlationId?: string
  parentRunId?: string | null
  pipelineDepth?: number
  ancestorPipelineIds?: readonly string[]
  dryRunSinks?: boolean
  skipShellGates?: boolean
  /** True only when `eval_replay` replays a pure interactive owner baseline run. */
  pureOwnerBaselineReplay?: boolean
  /** True when an `event`-triggered run originated from a non-owner source (webhook, bot, worker, automation). */
  untrustedEventSource?: boolean
  /** Originating ZTC Event Rule ID & Dispatch ID so async run settlement updates the rule circuit breaker. */
  sourceEventRuleId?: string | null
  sourceEventDispatchId?: string | null
  modelOverrides?: PelagoPipelineModelOverride[]
  maxTotalCostUsdOverride?: number | null
  inheritedFolderSnapshot?: PelagoPipelineRun['cursor']['folderSnapshot']
  a2aCallerTokenId?: string | null
  a2aMessageId?: string
  /** The employee's chat that starts it. */
  originSessionId?: string
  /** A plan that waits for its owner, run once as it stands: the saved version is neither read nor changed. */
  trial?: { definition: PelagoPipelineDefinition; revision: number }
}

export type PelagoPipelineEngineDeps = {
  store: () => PelagoPipelinesRemote
  executeAgentStep: PipelineNodeExecutorDeps['executeAgentStep']
  executeRemoteAgentStep?: PipelineNodeExecutorDeps['executeRemoteAgentStep']
  evaluateGate: PipelineNodeExecutorDeps['evaluateGate']
  applySinks: PipelineNodeExecutorDeps['applySinks']
  emitEvent: (input: {
    type: string
    source: string
    subject: string
    correlationId: string
    depth?: number
    payload: Record<string, unknown>
    result: Record<string, unknown>
  }) => Promise<unknown>
  canBotInvokePrivilegedPipeline?: (
    botId: string,
    scope?: { hasShell: boolean; hasWriteFile: boolean; hasRemote: boolean }
  ) => Promise<boolean>
  createApprovalProposal?: (input: {
    run: PelagoPipelineRun
    title: string
    prompt: string
    stepExecId?: string
  }) => Promise<string | null>
  settleApprovalProposal?: (
    proposalId: string,
    decision: 'approved' | 'rejected',
    note?: string
  ) => Promise<void>
  notifyEscalationBot?: (input: {
    run: PelagoPipelineRun
    botTarget: string
    loopNodeId: string
    loopTitle: string
    feedback: string
    maxIterations: number
  }) => Promise<string | null>
  onApprovalTimeoutScheduled?: (timeoutAt: number) => void
  onRunSettled?: (run: PelagoPipelineRun) => Promise<void> | void
  /** Completed, failed or canceled: once for every end. */
  onRunEnded?: (run: PelagoPipelineRun) => Promise<void> | void
  /** A run was stopped: what its steps still run and what they handed on stops with it. */
  stopWorkOfSteps?: (run: PelagoPipelineRun, reason: string) => Promise<void>
  callsOfStep?: PipelineNodeExecutorDeps['callsOfStep']
  prepareRunWorkspace?: (
    run: PelagoPipelineRun,
    def: PelagoPipelineDefinition,
    options?: { skipShellGates?: boolean }
  ) => Promise<PelagoPipelineWorkspaceContext | null>
  notifyChanged: () => void
  /** Fail-closed check for global automation emergency stop (blocks schedule/event/a2a admissions). */
  isEmergencyStopped?: () => Promise<boolean>
  now?: () => number
}

export type PipelinePauseSignalOptions = {
  escalateBotTarget?: string
  escalateLoopNodeId?: string
  escalateLoopTitle?: string
  escalateMaxIterations?: number
  approvalTimeoutAt?: number | null
  skipApprovalProposal?: boolean
}

export class PipelinePauseSignal extends Error {
  constructor(
    readonly reason: PelagoPipelinePausedReason,
    readonly stepExecId?: string,
    readonly approvalTitle?: string,
    readonly approvalPrompt?: string,
    readonly options?: PipelinePauseSignalOptions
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
  priorPausedStepsByNodeId?: ReadonlyMap<string, PelagoPipelineStepExecution>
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
  workspace?: PelagoPipelineWorkspaceContext | null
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
  pendingApprovalProposalId?: string | null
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
  /** What this step called and which sub-agents it started, so far. */
  callsOfStep?: (stepExecId: string) => StepCalls
  now?: () => number
}

/** Returns true when a pipeline run originated from an untrusted event source (webhook, bot, worker, automation). */
export function isUntrustedEventPipelineRun(run: PelagoPipelineRun): boolean {
  const cursorFlag: unknown = Reflect.get(run.cursor, 'untrustedEventSource')
  if (cursorFlag === true) {
    return true
  }
  if (run.initiatedByBotId?.startsWith('event:')) {
    return true
  }
  return run.triggerKind === 'event' && cursorFlag !== false
}

/** Whether a step of this run may work as the employee with their tools: for the owner, from a trusted
 *  trigger, and not a replay that must leave no trace. */
export function pipelineRunMayUseTools(run: PelagoPipelineRun): boolean {
  return run.actsForOwner && !run.dryRunSinks && !isUntrustedEventPipelineRun(run)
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
    loop: ctx.loopContext ?? { iteration: 1, maxIterations: 1, feedback: '', ungroundedTexts: [] },
    workspace: buildPipelineWorkspaceEvalObject(ctx.workspace)
  }
}

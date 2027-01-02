// Shared runtime execution, trajectory, and model-swap eval contracts for Pelago SOP Pipelines.
import type { ZtcEventPredicateOp } from '../ztc-events/ztc-event-types'
import type { PelagoWorkflowToolUse } from './pelago-workflow-plan'
import type { PelagoRoutableTier } from './pelago-model-registry-schema'
import type {
  PelagoPipelineGateSpec,
  PelagoPipelineNode,
  PelagoPipelinePausedReason,
  PelagoPipelineResolvedExecutionMode,
  PelagoPipelineTrajectoryKind,
  PelagoPipelineTriggerKind
} from './pelago-pipeline-contract'
import type {
  PelagoNumberMismatch,
  PelagoTaskState,
  PelagoVerificationSummary
} from './pelago-verified-artifact-contract'

export type PelagoPipelineModelOverride = {
  targetKind: 'all' | 'step' | 'bot'
  targetId?: string
  tier?: PelagoRoutableTier
  modelSpec?: string
}

/** A condition of a check that did not hold, with what was found instead. */
export type PelagoPipelineFailedCondition = {
  path: string
  op: ZtcEventPredicateOp
  value?: unknown
  /** Left out when it is long or not a single value. */
  actual?: string | number | boolean
  missing?: true
}

export type PelagoPipelineGateResult = {
  gateKind: PelagoPipelineGateSpec['kind']
  passed: boolean
  simulated?: boolean
  skipped?: boolean
  reason: string
  reasonCode?: string
  reasonParams?: Record<string, string | number>
  /** `json_path`: every entry had to hold; of several conditions in one entry, one was enough. */
  failedConditions?: PelagoPipelineFailedCondition[][]
  ungroundedTexts?: string[]
  /** Which of `ungroundedTexts` differ from the source only by a number, unit or negating word. */
  numberMismatches?: PelagoNumberMismatch[]
  staleSources?: string[]
  exitCode?: number | null
  stdoutPreview?: string
  executedCommand?: string
  detectedStack?: string
  capturedJson?: Record<string, unknown> | null
  decision?: 'approved' | 'rejected'
  decisionNote?: string
  evaluatedAt: number
}

export type PelagoPipelineStepUsage = {
  inputTokens: number
  outputTokens: number
  cachedTokens?: number
  estimated?: boolean
}

export type PelagoPipelineStepExecution = {
  stepExecId: string
  runId: string
  nodeId: string
  nodeTitle: string
  nodeKind: PelagoPipelineNode['kind']
  iteration: number
  attempt: number
  status: PelagoTaskState
  executionMode: PelagoPipelineResolvedExecutionMode
  botId: string | null
  /** The main model that did the step. */
  modelUsed: string | null
  /** `employee`: the program and model chosen for the employee; `step`: a model or tier the owner set on the step. */
  modelSource?: 'employee' | 'step' | null
  /** Models of sub-agents the employee started for the step. */
  subAgentModels?: string[] | null
  delegationId: string | null
  sessionId: string | null
  input: Record<string, unknown> | null
  /** Secret-scrubbed final rendered prompt (or gate command/prompt) sent to this step, for run-trace debugging. */
  renderedPrompt?: string | null
  output: Record<string, unknown> | null
  artifactIds: string[]
  verification: PelagoVerificationSummary | null
  gateResult: PelagoPipelineGateResult | null
  feedback: string | null
  errorMessage: string | null
  costUsd: number
  usage?: PelagoPipelineStepUsage | null
  /** What the step really called, counted by the host. Null: nobody could count (see the step's employee). */
  toolUses?: PelagoWorkflowToolUse[] | null
  startedAt: number | null
  finishedAt: number | null
  updatedAt: number
}

export type PelagoPipelineTrajectoryEvent = {
  seq: number
  eventId: string
  runId: string
  stepExecId: string | null
  nodeId: string | null
  iteration: number | null
  kind: PelagoPipelineTrajectoryKind
  summary: string
  data: Record<string, unknown> | null
  createdAt: number
}

export type PelagoPipelineFolderSnapshotStatus =
  | 'staged'
  | 'partial_apply'
  | 'applied'
  | 'discarded'
  | 'rolled_back'

export type PelagoPipelineFolderSnapshotMeta = {
  runId: string
  sourceDir: string
  baselineDir?: string
  sandboxDir: string
  manifestPath: string
  backupDir: string
  createdAt: number
  fileCount: number
  totalBytes: number
  status: PelagoPipelineFolderSnapshotStatus
  appliedAt?: number | null
  rolledBackAt?: number | null
  discardedAt?: number | null
  changedFileCount?: number
}

export type PelagoPipelineCursor = {
  activeNodeId?: string | null
  completedNodeIds: string[]
  /** Completed child node IDs within the active loop iteration (cleared on next iteration). */
  completedLoopChildIds?: Record<string, string[]>
  loopIterations: Record<string, number>
  /** Extra revision passes granted by owner Feedback & Retry on an escalated loop. */
  loopExtraIterations?: Record<string, number>
  pendingGateStepExecId?: string | null
  pendingGateNodeId?: string | null
  pendingApprovalProposalId?: string | null
  /** Epoch ms deadline for a pending human_approval gate with timeoutMs configured. */
  pendingApprovalTimeoutAt?: number | null
  escalatedLoopNodeId?: string | null
  lastFeedback?: string | null
  lastUngroundedTexts?: string[]
  lastAgentOutput?: Record<string, unknown> | null
  lastAgentArtifactIds?: string[]
  lastAgentVerification?: PelagoVerificationSummary | null
  /** Recorded branch decision (`then` | `else`) for deterministic pause/resume recovery. */
  branchChoices?: Record<string, 'then' | 'else'>
  /** Active child subpipeline runId per subpipeline node for pause/resume handoff. */
  pendingSubpipelineRunIds?: Record<string, string>
  /** Inbound A2A client tokenId owning this run (prevents cross-caller IDOR across restarts). */
  a2aCallerTokenId?: string | null
  /** SHA-256 digest of the canonical raw A2A request input (immune to later defaultState edits). */
  a2aRawInputDigest?: string | null
  /** Incremented on explicit resume from a terminal failed/canceled state so remote A2A retries get a fresh messageId. */
  resumeGeneration?: number
  /** Persisted effective cost cap (e.g. from A2A token or parent remaining budget) enforced across pause/resume. */
  effectiveMaxTotalCostUsd?: number | null
  /** Run-scoped isolated git worktree ID auto-provisioned when a coding pipeline targets a repo main worktree. */
  isolatedWorktreeId?: string | null
  /** Initial HEAD commit SHA captured when the run-scoped isolated branch was created (for committed diffs). */
  isolatedWorktreeBaseCommit?: string | null
  /** Run-scoped copy-on-write snapshot metadata when executing on a non-Git folder workspace. */
  folderSnapshot?: PelagoPipelineFolderSnapshotMeta | null
  /** Scoped rework feedback per loop node ID so nested inner loops never clobber outer loop feedback across pause/resume. */
  loopFeedbackById?: Record<string, { feedback: string; ungroundedTexts: string[] }>
  ancestorPipelineIds?: string[]
  /** A trial of a waiting plan: which revision. The run keeps that definition to its end. */
  trialOfRevision?: number
  /** The employee's chat that started the run: it ends when the task of that chat is stopped. */
  originSessionId?: string
  totalStepExecutions: number
}

export type PelagoPipelineRun = {
  runId: string
  pipelineId: string
  pipelineVersion: number
  pipelineName: string
  status: PelagoTaskState
  pausedReason: PelagoPipelinePausedReason | null
  pauseRequested: boolean
  triggerKind: PelagoPipelineTriggerKind
  provenance: 'owner' | 'external'
  actsForOwner: boolean
  initiatedByBotId: string | null
  correlationId: string
  parentRunId: string | null
  pipelineDepth: number
  dryRunSinks: boolean
  modelOverrides: PelagoPipelineModelOverride[]
  worktreeId: string | null
  input: Record<string, unknown>
  state: Record<string, unknown>
  cursor: PelagoPipelineCursor
  artifactIds: string[]
  output: Record<string, unknown> | null
  errorMessage: string | null
  totalCostUsd: number
  startedAt: number | null
  updatedAt: number
  settledAt: number | null
  createdAt: number
}

export type PelagoPipelineEvalCaseDiff = {
  baselineRunId: string
  candidateRunId: string | null
  candidateStatus: PelagoTaskState
  baselineGroundingRate: number | null
  candidateGroundingRate: number | null
  groundingDelta: number | null
  baselineGatesPassed: number
  baselineGatesTotal: number
  candidateGatesPassed: number
  candidateGatesTotal: number
  baselineIterations: number
  candidateIterations: number
  trajectoryMatchRate: number
  /** Semantic output consistency score in [0, 1] comparing baseline vs candidate outputs. */
  outputSimilarityScore?: number | null
  skippedShellGates?: number
  simulatedRemoteSteps?: number
  baselineDurationMs: number
  candidateDurationMs: number
  baselineCostUsd: number
  candidateCostUsd: number
  costSavingsPct: number | null
  errorMessage: string | null
}

export type PelagoPipelineEvalAggregate = {
  completedCases: number
  totalCases: number
  avgGroundingDelta: number | null
  baselineGatePassRate: number | null
  candidateGatePassRate: number | null
  avgIterationsDelta: number
  avgTrajectoryMatchRate: number
  avgOutputSimilarityScore?: number | null
  skippedShellGatesTotal?: number
  simulatedRemoteStepsTotal?: number
  totalBaselineCostUsd: number
  totalCandidateCostUsd: number
  totalCostSavingsPct: number | null
  avgLatencyDeltaMs: number
}

export type PelagoPipelineEvalReport = {
  evalId: string
  pipelineId: string
  pipelineName: string
  status: PelagoTaskState
  overrides: PelagoPipelineModelOverride[]
  cases: PelagoPipelineEvalCaseDiff[]
  aggregate: PelagoPipelineEvalAggregate
  createdAt: number
  updatedAt: number
  settledAt: number | null
}

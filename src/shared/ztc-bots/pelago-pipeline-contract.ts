// Shared domain contracts for Pelago Phase 2 Declarative SOP Pipelines, 0-Token Quality Gates, and Model-Swap Eval.
import type { ZtcEventCondition } from '../ztc-events/ztc-event-types'
import type { PelagoModelSpecialty, PelagoRoutableTier } from './pelago-model-registry-schema'
import type {
  PelagoGroundingPolicy,
  PelagoVerificationVerdict
} from './pelago-verified-artifact-contract'

export * from './pelago-pipeline-run-contract'

export const PELAGO_PIPELINE_ID_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,79}$/i
export const PELAGO_PIPELINE_RUN_ID_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,79}$/i
export const PELAGO_MAX_PIPELINE_DEPTH = 3
export const PELAGO_MAX_PARALLEL_BRANCHES = 8
export const PELAGO_MAX_LOOP_ITERATIONS = 10
export const PELAGO_MAX_STEPS_PER_RUN = 40
export const PELAGO_MAX_AST_NODES = 40
export const PELAGO_MAX_AST_NESTING = 5
export const PELAGO_PIPELINE_MAX_STATE_BYTES = 256 * 1024
export const PELAGO_PIPELINE_MAX_CONCURRENT_RUNS = 10
export const PELAGO_PIPELINE_DEFAULT_TIMEOUT_MS = 10 * 60_000
export const PELAGO_PIPELINE_DEFAULT_STEP_TIMEOUT_MS = 3 * 60_000

export const PELAGO_PIPELINE_STEP_MODES = ['auto', 'direct_http', 'delegation', 'headless'] as const
export type PelagoPipelineStepExecutionMode = (typeof PELAGO_PIPELINE_STEP_MODES)[number]

export const PELAGO_PIPELINE_PERSONA_MODES = ['inherit', 'stateless'] as const
export type PelagoPipelinePersonaMode = (typeof PELAGO_PIPELINE_PERSONA_MODES)[number]

export const PELAGO_PIPELINE_RESOLVED_MODES = [
  'delegation',
  'direct_http',
  'headless',
  'gate',
  'subpipeline',
  'a2a_remote'
] as const
export type PelagoPipelineResolvedExecutionMode = (typeof PELAGO_PIPELINE_RESOLVED_MODES)[number]

export const PELAGO_PIPELINE_OUTPUT_MODES = ['text', 'json', 'verified_artifact'] as const
export type PelagoPipelineOutputMode = (typeof PELAGO_PIPELINE_OUTPUT_MODES)[number]

export const PELAGO_PIPELINE_TRIGGER_KINDS = [
  'owner',
  'bot',
  'event',
  'schedule',
  'im',
  'a2a',
  'subpipeline',
  'eval_replay'
] as const
export type PelagoPipelineTriggerKind = (typeof PELAGO_PIPELINE_TRIGGER_KINDS)[number]

export const PELAGO_PIPELINE_PAUSED_REASONS = [
  'owner_paused',
  'human_approval',
  'gate_escalated',
  'budget_locked',
  'interrupted'
] as const
export type PelagoPipelinePausedReason = (typeof PELAGO_PIPELINE_PAUSED_REASONS)[number]

export const PELAGO_PIPELINE_TRAJECTORY_KINDS = [
  'run_started',
  'step_dispatched',
  'step_completed',
  'gate_evaluated',
  'branch_evaluated',
  'subpipeline_invoked',
  'loop_rework',
  'artifact_attached',
  'sink_applied',
  'run_paused',
  'run_resumed',
  'run_settled'
] as const
export type PelagoPipelineTrajectoryKind = (typeof PELAGO_PIPELINE_TRAJECTORY_KINDS)[number]

export type PelagoPipelineStepSink =
  | {
      kind: 'upsert_card'
      cardId: string
      ownerBotId?: string
      shared?: boolean
      titleTemplate: string
      subtitleTemplate?: string
      statusTemplate?: string
      markdownTemplate: string
      tags?: string[]
      attachEvidence?: boolean
    }
  | {
      kind: 'patch_card'
      cardId: string
      ownerBotId?: string
      shared?: boolean
      blockId?: string
      seriesId: string
      seriesName?: string
      xTemplate: string
      yPath: string
      statusTemplate?: string
      subtitleTemplate?: string
      attachEvidence?: boolean
      maxPoints?: number
    }
  | {
      kind: 'append_memory'
      scope: 'shared' | 'department' | 'bot'
      departmentId?: string
      botId?: string
      factTemplate: string
      linkArtifact?: boolean
    }
  | {
      kind: 'notify_im'
      channels?: ('feishu' | 'telegram')[]
      titleTemplate?: string
      messageTemplate: string
      severity?: 'info' | 'warning' | 'critical'
    }
  | {
      kind: 'write_file'
      pathTemplate: string
      contentTemplate: string
      mode?: 'overwrite' | 'append'
    }

export type PelagoPipelineGateSpec =
  | {
      kind: 'grounding'
      minGroundingRate?: number
      maxUngroundedCount?: number
      minTotalClaims?: number
      requireSchemaValid?: boolean
      requiredVerdict?: PelagoVerificationVerdict
      requireFreshSources?: boolean
      artifactSource?: 'prev_step' | 'run_all'
    }
  | {
      kind: 'json_path'
      condition: ZtcEventCondition
      requiredKeys?: string[]
    }
  | {
      kind: 'shell'
      command: string
      commandMode?: 'literal' | 'auto_test'
      commandOverrideInputKey?: string
      cwd?: string
      timeoutMs?: number
      expectedExitCode?: number
      captureJsonStdout?: boolean
    }
  | {
      kind: 'human_approval'
      title: string
      promptTemplate?: string
      timeoutMs?: number
    }

export type PelagoPipelineExtractConfig = {
  filePathTemplate?: string
  textTemplate?: string
  instructions?: string
  classes?: string[]
  groundingPolicy?: PelagoGroundingPolicy
  passes?: 1 | 2
}

export type PelagoPipelineAgentStepNode = {
  id: string
  kind: 'agent_step'
  title: string
  /** Concrete botId or dynamic org selector (`$chief`, `$manager`, `$dept_head`, `dept:<id>`). */
  botTarget: string
  executionMode?: PelagoPipelineStepExecutionMode
  /** `'inherit'` (default for owner runs) injects employee soul/charter/memory; `'stateless'` runs bare without private context. */
  personaMode?: PelagoPipelinePersonaMode
  tier?: PelagoRoutableTier
  specialty?: PelagoModelSpecialty
  modelSpec?: string
  promptTemplate: string
  outputMode?: PelagoPipelineOutputMode
  outputKey?: string
  extractConfig?: PelagoPipelineExtractConfig
  sinks?: PelagoPipelineStepSink[]
  timeoutMs?: number
  retryable?: boolean
  /** The step is not done unless each of these was really called with success; the host counts. */
  mustUseTools?: PelagoPipelineMustUseTool[]
  /** The step whose work this one judges: it is told what the host saw that step call. */
  checks?: string
}

/** `operations`: any one of them counts; none named: any of the tool's. */
export type PelagoPipelineMustUseTool = {
  kind: 'mcp' | 'skill' | 'program'
  name: string
  operations: string[]
}

export type PelagoPipelineGateStepNode = {
  id: string
  kind: 'gate_step'
  title: string
  gate: PelagoPipelineGateSpec
  /** `loop_continue` bounces inside an enclosing Loop node; outside a Loop it acts like `fail`. */
  onFail: 'fail' | 'pause' | 'loop_continue'
  feedbackTemplate?: string
}

export type PelagoPipelineParallelNode = {
  id: string
  kind: 'parallel'
  title: string
  branches: PelagoPipelineNode[]
  joinPolicy?: 'all' | 'best_effort'
  maxConcurrency?: number
}

export type PelagoPipelineLoopNode = {
  id: string
  kind: 'loop'
  title: string
  body: PelagoPipelineNode[]
  maxIterations: number
  exitWhen?: ZtcEventCondition
  onExhausted: 'fail' | 'escalate' | 'accept_last'
  escalateBotTarget?: string
  injectFeedback?: boolean
}

export type PelagoPipelineBranchNode = {
  id: string
  kind: 'branch'
  title: string
  when: ZtcEventCondition
  thenSteps: PelagoPipelineNode[]
  elseSteps?: PelagoPipelineNode[]
}

export type PelagoPipelineSubpipelineNode = {
  id: string
  kind: 'subpipeline'
  title: string
  pipelineId: string
  inputTemplate?: Record<string, unknown>
  outputKey?: string
  inheritWorktree?: boolean
  timeoutMs?: number
}

export type PelagoPipelineRemoteAgentStepNode = {
  id: string
  kind: 'remote_agent_step'
  title: string
  peerId: string
  skillId?: string
  promptTemplate: string
  inputTemplate?: Record<string, unknown>
  /** Optional workspace file path template for local 0-token deterministic grounding of remote claims. */
  verifyAgainstSourcePathTemplate?: string
  outputKey?: string
  sinks?: PelagoPipelineStepSink[]
  timeoutMs?: number
}

export type PelagoPipelineSequenceNode = {
  id: string
  kind: 'sequence'
  title?: string
  steps: PelagoPipelineNode[]
}

export type PelagoPipelineNode =
  | PelagoPipelineAgentStepNode
  | PelagoPipelineRemoteAgentStepNode
  | PelagoPipelineGateStepNode
  | PelagoPipelineParallelNode
  | PelagoPipelineLoopNode
  | PelagoPipelineBranchNode
  | PelagoPipelineSubpipelineNode
  | PelagoPipelineSequenceNode

export type PelagoPipelineSchedule = {
  enabled: boolean
  cron: string
  timezone?: string | null
  input?: Record<string, unknown>
  worktreeId?: string | null
  skipIfRunning?: boolean
  /** Optional wake/restart catch-up window in minutes (0 = skip missed slots; 1..1440 = run latest missed slot once). */
  catchUpWindowMinutes?: number
}

export type PelagoPipelineDefinition = {
  pipelineId: string
  name: string
  description: string | null
  version: number
  enabled: boolean
  rootNode: PelagoPipelineSequenceNode
  defaultState: Record<string, unknown>
  defaultWorktreeId?: string | null
  requiresWorkspace?: boolean
  schedule?: PelagoPipelineSchedule | null
  maxTotalCostUsd: number | null
  maxDurationMs: number | null
  maxConcurrentRuns: number
  cooldownMs: number
  ownerBotId: string | null
  createdAt: number
  updatedAt: number
}

/** Dry-run-only options for simulating human_approval gates from baseline decisions during eval replay. */
export type PelagoPipelineEvalHumanApprovalOptions = {
  simulateHumanApprovals?: boolean
  baselineApprovalDecisions?: Readonly<Record<string, 'approved' | 'rejected'>>
}

/** Optional simulated-approval counters attached to eval case diffs and aggregates. */
export type PelagoPipelineEvalSimulatedApprovalMetrics = {
  simulatedHumanApprovalCount?: number
  simulatedHumanApprovalsTotal?: number
}

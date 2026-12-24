// SQLite schema, filter/patch types, and row decoders for PelagoPipelinesStore.
import {
  PELAGO_PIPELINE_PAUSED_REASONS,
  PELAGO_PIPELINE_TRAJECTORY_KINDS,
  PELAGO_PIPELINE_TRIGGER_KINDS,
  type PelagoPipelineCursor,
  type PelagoPipelineDefinition,
  type PelagoPipelineEvalAggregate,
  type PelagoPipelineEvalCaseDiff,
  type PelagoPipelineEvalReport,
  type PelagoPipelineGateResult,
  type PelagoPipelineModelOverride,
  type PelagoPipelineNode,
  type PelagoPipelinePausedReason,
  type PelagoPipelineResolvedExecutionMode,
  type PelagoPipelineRun,
  type PelagoPipelineSchedule,
  type PelagoPipelineSequenceNode,
  type PelagoPipelineStepExecution,
  type PelagoPipelineStepUsage,
  type PelagoPipelineTrajectoryEvent,
  type PelagoPipelineTrajectoryKind,
  type PelagoPipelineTriggerKind
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  PELAGO_TASK_STATES,
  type PelagoTaskState,
  type PelagoVerificationSummary
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'

export type PelagoPipelineRunsListFilter = {
  pipelineId?: string
  status?: PelagoTaskState
  limit?: number
}

export type PelagoPipelineRunPatch = {
  status?: PelagoTaskState
  pausedReason?: PelagoPipelinePausedReason | null
  pauseRequested?: boolean
  state?: Record<string, unknown>
  cursor?: PelagoPipelineCursor
  artifactIds?: string[]
  output?: Record<string, unknown> | null
  errorMessage?: string | null
  totalCostUsd?: number
  startedAt?: number | null
  settledAt?: number | null
  updatedAt?: number
}

export type PelagoPipelineStepPatch = {
  status?: PelagoTaskState
  botId?: string | null
  modelUsed?: string | null
  delegationId?: string | null
  sessionId?: string | null
  renderedPrompt?: string | null
  output?: Record<string, unknown> | null
  artifactIds?: string[]
  verification?: PelagoVerificationSummary | null
  gateResult?: PelagoPipelineGateResult | null
  feedback?: string | null
  errorMessage?: string | null
  costUsd?: number
  usage?: PelagoPipelineStepUsage | null
  startedAt?: number | null
  finishedAt?: number | null
  updatedAt?: number
}

export { PELAGO_PIPELINES_SCHEMA } from './pelago-pipelines-ddl'

const PIPELINE_NODE_KINDS: readonly PelagoPipelineNode['kind'][] = [
  'sequence',
  'parallel',
  'loop',
  'branch',
  'subpipeline',
  'agent_step',
  'remote_agent_step',
  'gate_step'
]

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') {
    return fallback
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (hasForbiddenJsonKey(parsed)) {
      return fallback
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: validated DB payload written by store.
    return parsed as T
  } catch {
    return fallback
  }
}

function parseTaskState(raw: unknown): PelagoTaskState {
  const s = typeof raw === 'string' ? raw : ''
  return PELAGO_TASK_STATES.find((state) => state === s) ?? 'failed'
}

function parsePausedReason(raw: unknown): PelagoPipelinePausedReason | null {
  if (typeof raw !== 'string') {
    return null
  }
  return PELAGO_PIPELINE_PAUSED_REASONS.find((r) => r === raw) ?? null
}

function parseTriggerKind(raw: unknown): PelagoPipelineTriggerKind {
  const s = typeof raw === 'string' ? raw : ''
  return PELAGO_PIPELINE_TRIGGER_KINDS.find((k) => k === s) ?? 'owner'
}

function parseNodeKind(raw: unknown): PelagoPipelineNode['kind'] {
  const s = typeof raw === 'string' ? raw : ''
  return PIPELINE_NODE_KINDS.find((k) => k === s) ?? 'agent_step'
}

const PIPELINE_EXECUTION_MODES: readonly PelagoPipelineResolvedExecutionMode[] = [
  'direct_http',
  'delegation',
  'headless',
  'gate',
  'subpipeline',
  'a2a_remote'
]

function parseExecutionMode(raw: unknown): PelagoPipelineResolvedExecutionMode {
  const s = typeof raw === 'string' ? raw : ''
  return PIPELINE_EXECUTION_MODES.find((m) => m === s) ?? 'direct_http'
}

function parseTrajectoryKind(raw: unknown): PelagoPipelineTrajectoryKind {
  const s = typeof raw === 'string' ? raw : ''
  return PELAGO_PIPELINE_TRAJECTORY_KINDS.find((k) => k === s) ?? 'step_dispatched'
}

export function definitionRowToRecord(row: Record<string, unknown>): PelagoPipelineDefinition {
  const rootNode = parseJson<PelagoPipelineSequenceNode>(row.root_node_json, {
    id: 'root',
    kind: 'sequence',
    steps: []
  })
  return {
    pipelineId: String(row.pipeline_id ?? ''),
    name: String(row.name ?? ''),
    description: typeof row.description === 'string' ? row.description : null,
    version: Number(row.version ?? 1),
    enabled: Number(row.enabled ?? 1) === 1,
    rootNode,
    defaultState: parseJson<Record<string, unknown>>(row.default_state_json, {}),
    defaultWorktreeId: typeof row.default_worktree_id === 'string' ? row.default_worktree_id : null,
    requiresWorkspace: Number(row.requires_workspace ?? 0) === 1,
    schedule: parseJson<PelagoPipelineSchedule | null>(row.schedule_json, null),
    maxTotalCostUsd: typeof row.max_total_cost_usd === 'number' ? row.max_total_cost_usd : null,
    maxDurationMs: typeof row.max_duration_ms === 'number' ? row.max_duration_ms : null,
    maxConcurrentRuns: Number(row.max_concurrent_runs ?? 2),
    cooldownMs: Number(row.cooldown_ms ?? 0),
    ownerBotId: typeof row.owner_bot_id === 'string' ? row.owner_bot_id : null,
    createdAt: Number(row.created_at ?? 0),
    updatedAt: Number(row.updated_at ?? 0)
  }
}

const DEFAULT_CURSOR: PelagoPipelineCursor = {
  completedNodeIds: [],
  loopIterations: {},
  totalStepExecutions: 0
}

export function runRowToRecord(row: Record<string, unknown>): PelagoPipelineRun {
  const parsedCursor = parseJson<Partial<PelagoPipelineCursor>>(row.cursor_json, {})
  return {
    runId: String(row.run_id ?? ''),
    pipelineId: String(row.pipeline_id ?? ''),
    pipelineVersion: Number(row.pipeline_version ?? 1),
    pipelineName: String(row.pipeline_name ?? ''),
    status: parseTaskState(row.status),
    pausedReason: parsePausedReason(row.paused_reason),
    pauseRequested: Number(row.pause_requested ?? 0) === 1,
    triggerKind: parseTriggerKind(row.trigger_kind),
    provenance: row.provenance === 'owner' ? 'owner' : 'external',
    actsForOwner: Number(row.acts_for_owner ?? 0) === 1,
    initiatedByBotId: typeof row.initiated_by_bot_id === 'string' ? row.initiated_by_bot_id : null,
    correlationId: String(row.correlation_id ?? ''),
    parentRunId: typeof row.parent_run_id === 'string' ? row.parent_run_id : null,
    pipelineDepth: Number(row.pipeline_depth ?? 0),
    dryRunSinks: Number(row.dry_run_sinks ?? 0) === 1,
    modelOverrides: parseJson<PelagoPipelineModelOverride[]>(row.model_overrides_json, []),
    worktreeId: typeof row.worktree_id === 'string' ? row.worktree_id : null,
    input: parseJson<Record<string, unknown>>(row.input_json, {}),
    state: parseJson<Record<string, unknown>>(row.state_json, {}),
    cursor: {
      ...DEFAULT_CURSOR,
      ...parsedCursor,
      completedNodeIds: Array.isArray(parsedCursor.completedNodeIds)
        ? parsedCursor.completedNodeIds
        : [],
      completedLoopChildIds:
        parsedCursor.completedLoopChildIds && typeof parsedCursor.completedLoopChildIds === 'object'
          ? parsedCursor.completedLoopChildIds
          : undefined,
      loopIterations:
        parsedCursor.loopIterations && typeof parsedCursor.loopIterations === 'object'
          ? parsedCursor.loopIterations
          : {},
      branchChoices:
        parsedCursor.branchChoices && typeof parsedCursor.branchChoices === 'object'
          ? parsedCursor.branchChoices
          : undefined,
      pendingSubpipelineRunIds:
        parsedCursor.pendingSubpipelineRunIds &&
        typeof parsedCursor.pendingSubpipelineRunIds === 'object'
          ? parsedCursor.pendingSubpipelineRunIds
          : undefined,
      a2aCallerTokenId:
        typeof parsedCursor.a2aCallerTokenId === 'string' ? parsedCursor.a2aCallerTokenId : null,
      effectiveMaxTotalCostUsd:
        typeof parsedCursor.effectiveMaxTotalCostUsd === 'number' &&
        Number.isFinite(parsedCursor.effectiveMaxTotalCostUsd)
          ? parsedCursor.effectiveMaxTotalCostUsd
          : null,
      folderSnapshot:
        parsedCursor.folderSnapshot && typeof parsedCursor.folderSnapshot === 'object'
          ? parsedCursor.folderSnapshot
          : null,
      ancestorPipelineIds: Array.isArray(parsedCursor.ancestorPipelineIds)
        ? parsedCursor.ancestorPipelineIds
        : undefined,
      totalStepExecutions:
        typeof parsedCursor.totalStepExecutions === 'number' ? parsedCursor.totalStepExecutions : 0
    },
    artifactIds: parseJson<string[]>(row.artifact_ids_json, []),
    output: parseJson<Record<string, unknown> | null>(row.output_json, null),
    errorMessage: typeof row.error_message === 'string' ? row.error_message : null,
    totalCostUsd: Number(row.total_cost_usd ?? 0),
    startedAt: typeof row.started_at === 'number' ? row.started_at : null,
    updatedAt: Number(row.updated_at ?? 0),
    settledAt: typeof row.settled_at === 'number' ? row.settled_at : null,
    createdAt: Number(row.created_at ?? 0)
  }
}

export function stepRowToRecord(row: Record<string, unknown>): PelagoPipelineStepExecution {
  return {
    stepExecId: String(row.step_exec_id ?? ''),
    runId: String(row.run_id ?? ''),
    nodeId: String(row.node_id ?? ''),
    nodeTitle: String(row.node_title ?? ''),
    nodeKind: parseNodeKind(row.node_kind),
    iteration: Number(row.iteration ?? 1),
    attempt: Number(row.attempt ?? 1),
    status: parseTaskState(row.status),
    executionMode: parseExecutionMode(row.execution_mode),
    botId: typeof row.bot_id === 'string' ? row.bot_id : null,
    modelUsed: typeof row.model_used === 'string' ? row.model_used : null,
    delegationId: typeof row.delegation_id === 'string' ? row.delegation_id : null,
    sessionId: typeof row.session_id === 'string' ? row.session_id : null,
    input: parseJson<Record<string, unknown> | null>(row.input_json, null),
    renderedPrompt: typeof row.rendered_prompt === 'string' ? row.rendered_prompt : null,
    output: parseJson<Record<string, unknown> | null>(row.output_json, null),
    artifactIds: parseJson<string[]>(row.artifact_ids_json, []),
    verification: parseJson<PelagoVerificationSummary | null>(row.verification_json, null),
    gateResult: parseJson<PelagoPipelineGateResult | null>(row.gate_result_json, null),
    feedback: typeof row.feedback === 'string' ? row.feedback : null,
    errorMessage: typeof row.error_message === 'string' ? row.error_message : null,
    costUsd: Number(row.cost_usd ?? 0),
    usage: parseJson<PelagoPipelineStepUsage | null>(row.usage_json, null),
    startedAt: typeof row.started_at === 'number' ? row.started_at : null,
    finishedAt: typeof row.finished_at === 'number' ? row.finished_at : null,
    updatedAt: Number(row.updated_at ?? 0)
  }
}

export function trajectoryRowToRecord(row: Record<string, unknown>): PelagoPipelineTrajectoryEvent {
  return {
    seq: Number(row.seq ?? 0),
    eventId: String(row.event_id ?? ''),
    runId: String(row.run_id ?? ''),
    stepExecId: typeof row.step_exec_id === 'string' ? row.step_exec_id : null,
    nodeId: typeof row.node_id === 'string' ? row.node_id : null,
    iteration: typeof row.iteration === 'number' ? row.iteration : null,
    kind: parseTrajectoryKind(row.kind),
    summary: String(row.summary ?? ''),
    data: parseJson<Record<string, unknown> | null>(row.data_json, null),
    createdAt: Number(row.created_at ?? 0)
  }
}

const DEFAULT_AGGREGATE: PelagoPipelineEvalAggregate = {
  completedCases: 0,
  totalCases: 0,
  avgGroundingDelta: null,
  baselineGatePassRate: null,
  candidateGatePassRate: null,
  avgIterationsDelta: 0,
  avgTrajectoryMatchRate: 0,
  totalBaselineCostUsd: 0,
  totalCandidateCostUsd: 0,
  totalCostSavingsPct: null,
  avgLatencyDeltaMs: 0
}

export function evalRowToRecord(row: Record<string, unknown>): PelagoPipelineEvalReport {
  return {
    evalId: String(row.eval_id ?? ''),
    pipelineId: String(row.pipeline_id ?? ''),
    pipelineName: String(row.pipeline_name ?? ''),
    status: parseTaskState(row.status),
    overrides: parseJson<PelagoPipelineModelOverride[]>(row.overrides_json, []),
    cases: parseJson<PelagoPipelineEvalCaseDiff[]>(row.cases_json, []),
    aggregate: {
      ...DEFAULT_AGGREGATE,
      ...parseJson<Partial<PelagoPipelineEvalAggregate>>(row.aggregate_json, {})
    },
    createdAt: Number(row.created_at ?? 0),
    updatedAt: Number(row.updated_at ?? 0),
    settledAt: typeof row.settled_at === 'number' ? row.settled_at : null
  }
}

// Admission validation & initial run creation helper extracted from PelagoPipelineEngine.
import { randomUUID } from 'node:crypto'
import {
  PELAGO_MAX_PIPELINE_DEPTH,
  PELAGO_PIPELINE_MAX_CONCURRENT_RUNS,
  type PelagoPipelineDefinition,
  type PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { isStoppedTaskChat } from '../pelago-org/pelago-stopped-task-chats'
import { markPureOwnerEvalReplayRun } from './pelago-pipeline-dryrun-artifacts'
import { a2aReceiptId, buildInitialPipelineRun, checkA2aReplay } from './pelago-pipeline-run-builder'
import type { PelagoPipelineEngineDeps, StartPipelineRunInput } from './pelago-pipeline-signals'

export async function admitPelagoPipelineRun(params: {
  deps: PelagoPipelineEngineDeps
  lastRunByPipeline: Map<string, number>
  now: () => number
  input: StartPipelineRunInput
  slot?: number
  trackExecution: (
    run: PelagoPipelineRun,
    def: PelagoPipelineDefinition,
    skipShellGates: boolean
  ) => void
}): Promise<PelagoPipelineRun | null> {
  const { deps, lastRunByPipeline, input, slot, trackExecution } = params
  const store = deps.store()
  const def = input.trial?.definition ?? (await store.getDefinition(input.pipelineId))
  if (!def) {
    throw new Error(`Pipeline not found: ${input.pipelineId}`)
  }
  const receipt = a2aReceiptId(input)
  if (receipt) {
    const prior = await store.getRun(receipt)
    if (prior) {
      return checkA2aReplay(prior, input, def)
    }
  }
  if (!def.enabled && input.triggerKind !== 'eval_replay' && input.triggerKind !== 'owner') {
    throw new Error(`Pipeline "${def.name}" is disabled.`)
  }
  if (
    input.triggerKind === 'schedule' ||
    input.triggerKind === 'event' ||
    input.triggerKind === 'a2a'
  ) {
    const emergencyStopped = await deps.isEmergencyStopped?.().catch(() => true)
    if (emergencyStopped) {
      throw new Error('All automatic runs are currently stopped.')
    }
  }
  const canInheritDefaultWs =
    input.provenance === 'owner' && input.actsForOwner && input.triggerKind !== 'a2a'
  const effectiveWorktreeId =
    input.worktreeId?.trim() || (canInheritDefaultWs ? def.defaultWorktreeId?.trim() : '') || ''
  if (def.requiresWorkspace && !effectiveWorktreeId && input.triggerKind !== 'eval_replay') {
    throw new Error(
      `Pipeline "${def.name}" requires an active project workspace (Git repository or local folder). Select a workspace before running.`
    )
  }
  const depth = input.pipelineDepth ?? 0
  if (depth > PELAGO_MAX_PIPELINE_DEPTH) {
    throw new Error(`Pipeline nesting depth ${depth} exceeds limit (${PELAGO_MAX_PIPELINE_DEPTH}).`)
  }
  if (input.ancestorPipelineIds?.includes(def.pipelineId)) {
    throw new Error(`Circular pipeline invocation detected for "${def.pipelineId}".`)
  }
  const now = params.now()
  if (def.cooldownMs > 0 && input.triggerKind !== 'eval_replay' && !input.trial) {
    const prev = lastRunByPipeline.get(def.pipelineId) ?? 0
    if (now - prev < def.cooldownMs) {
      throw new Error(`Pipeline "${def.name}" is in cooldown (${def.cooldownMs}ms).`)
    }
  }
  const [activeForPipe, activeGlobal] = await Promise.all([
    store.countActiveRuns(def.pipelineId),
    store.countActiveRuns()
  ])
  if (input.triggerKind === 'schedule' && def.schedule?.skipIfRunning !== false && activeForPipe > 0) {
    if (slot !== undefined) {
      await store.claimCronSlot(def.pipelineId, slot).catch(() => false)
    }
    return null
  }
  if (activeForPipe >= def.maxConcurrentRuns && !input.trial) {
    throw new Error(
      `Pipeline "${def.name}" reached maxConcurrentRuns (${def.maxConcurrentRuns}).`
    )
  }
  if (activeGlobal >= PELAGO_PIPELINE_MAX_CONCURRENT_RUNS) {
    throw new Error(
      `Host reached global concurrent pipeline limit (${PELAGO_PIPELINE_MAX_CONCURRENT_RUNS}).`
    )
  }
  const { run, effectiveDef } = buildInitialPipelineRun({ def, input, depth, now })
  if (
    input.triggerKind === 'eval_replay' &&
    input.pureOwnerBaselineReplay === true &&
    run.provenance === 'owner' &&
    run.actsForOwner &&
    run.initiatedByBotId === null &&
    run.parentRunId === null
  ) {
    markPureOwnerEvalReplayRun(run.runId)
  }
  const event = {
    eventId: `ptraj_${randomUUID().slice(0, 12)}`,
    runId: run.runId,
    stepExecId: null,
    nodeId: null,
    iteration: null,
    kind: 'run_started' as const,
    summary: `Started "${def.name}" v${def.version}${run.dryRunSinks ? ' [dry-run eval]' : ''}${input.trial ? ' [trial]' : ''}`,
    data: {
      triggerKind: run.triggerKind,
      provenance: run.provenance,
      ...(slot ? { dueMinute: slot } : {})
    },
    createdAt: now
  }
  if (isStoppedTaskChat(input.originSessionId)) {
    throw new Error('The task of this chat was stopped; no workflow was started.')
  }
  if (slot === undefined) {
    await store.createRun(run, event, input.trial?.revision)
  } else if (!(await store.createScheduledRun(run, event, slot))) {
    // The worker may have committed before the previous process exited.
    return null
  }
  if (!input.trial) {
    lastRunByPipeline.set(def.pipelineId, now)
  }
  deps.notifyChanged()
  trackExecution(run, effectiveDef, input.skipShellGates === true)
  return run
}

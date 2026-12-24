// Governance proposal execution and audit rollback helpers for Pelago SOP Pipelines.
import type {
  PelagoGovernanceAction,
  PelagoGovernanceAuditRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { validatePipelineAstStructure } from '../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import {
  PELAGO_PIPELINE_ID_PATTERN,
  PELAGO_PIPELINE_MAX_CONCURRENT_RUNS,
  type PelagoPipelineDefinition,
  type PelagoPipelineSchedule
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  PelagoPipelineScheduleSchema,
  PelagoPipelineSequenceNodeSchema,
  isSafeBoundedRecord
} from '../../../shared/ztc-bots/pelago-pipeline-node-schema'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'

const MAX_DEFAULT_STATE_CHARS = 65_536

function toPlainRecord(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  return Object.fromEntries(Object.entries(raw))
}

function readBoundedNum(
  val: unknown,
  min: number,
  max: number,
  fallback: number | null,
  integer = false
): number | null {
  if (val === null || val === undefined) {
    return fallback
  }
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new InvalidArgumentError('Pipeline proposal contains non-finite numeric parameter.')
  }
  if ((integer && !Number.isInteger(val)) || val < min || val > max) {
    throw new InvalidArgumentError(`Pipeline proposal parameter out of bounds [${min}, ${max}].`)
  }
  return val
}

function parseProposedDefinition(
  raw: unknown,
  expectedTargetId?: string
): PelagoPipelineDefinition {
  const obj = toPlainRecord(raw)
  if (!obj) {
    throw new InvalidArgumentError('Pipeline proposal payload missing valid definition object.')
  }
  const pipelineId = typeof obj.pipelineId === 'string' ? obj.pipelineId.trim() : ''
  const name = typeof obj.name === 'string' ? obj.name.trim() : ''
  if (!PELAGO_PIPELINE_ID_PATTERN.test(pipelineId) || !name || name.length > 120) {
    throw new InvalidArgumentError('Pipeline proposal id or name failed validation.')
  }
  if (expectedTargetId && pipelineId !== expectedTargetId) {
    throw new InvalidArgumentError('Pipeline proposal id does not match targetId.')
  }
  const rootCheck = PelagoPipelineSequenceNodeSchema.safeParse(obj.rootNode)
  if (!rootCheck.success) {
    throw new InvalidArgumentError('Pipeline proposal definition failed AST schema validation.')
  }
  const defaultState = toPlainRecord(obj.defaultState) ?? {}
  if (!isSafeBoundedRecord(MAX_DEFAULT_STATE_CHARS)(defaultState)) {
    throw new InvalidArgumentError('Pipeline proposal defaultState is invalid or exceeds size cap.')
  }
  const astErr = validatePipelineAstStructure(rootCheck.data, defaultState, pipelineId)
  if (astErr) {
    throw new InvalidArgumentError(astErr)
  }
  let schedule: PelagoPipelineSchedule | null = null
  if (obj.schedule !== undefined && obj.schedule !== null) {
    const schedCheck = PelagoPipelineScheduleSchema.safeParse(obj.schedule)
    if (!schedCheck.success) {
      throw new InvalidArgumentError('Pipeline proposal schedule failed validation.')
    }
    schedule = schedCheck.data
  }
  const now = Date.now()
  return {
    pipelineId,
    name,
    description: typeof obj.description === 'string' ? obj.description.slice(0, 500) : null,
    version: typeof obj.version === 'number' && Number.isFinite(obj.version) ? obj.version : 1,
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
    rootNode: rootCheck.data,
    defaultState,
    defaultWorktreeId:
      typeof obj.defaultWorktreeId === 'string' && obj.defaultWorktreeId.trim()
        ? obj.defaultWorktreeId.trim().slice(0, 200)
        : null,
    requiresWorkspace: obj.requiresWorkspace === true,
    schedule,
    maxTotalCostUsd: readBoundedNum(obj.maxTotalCostUsd, 0.001, 500, null),
    maxDurationMs: readBoundedNum(obj.maxDurationMs, 5_000, 24 * 60 * 60_000, null, true),
    maxConcurrentRuns: readBoundedNum(
      obj.maxConcurrentRuns,
      1,
      PELAGO_PIPELINE_MAX_CONCURRENT_RUNS,
      2,
      true
    )!,
    cooldownMs: readBoundedNum(obj.cooldownMs, 0, 24 * 60 * 60_000, 0, true)!,
    ownerBotId: typeof obj.ownerBotId === 'string' ? obj.ownerBotId.slice(0, 120) : null,
    createdAt:
      typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : now,
    updatedAt: now
  }
}

export async function applyApprovedPipelineProposal(
  runtime: OrcaRuntimeService,
  action: 'pipeline.upsert' | 'pipeline.toggle' | 'pipeline.delete' | 'pipeline.gate_approval',
  targetId: string,
  payload: Record<string, unknown>,
  decisionNote?: string | null
): Promise<{ beforeJson: string | null; afterJson: string | null; auditTargetId: string }> {
  const store = runtime.pelagoPipelines.store()
  if (action === 'pipeline.gate_approval') {
    const runId = String(payload.runId ?? targetId)
    const expectedStepExecId =
      typeof payload.expectedStepExecId === 'string' ? payload.expectedStepExecId : null
    const liveRun = await runtime.pelagoPipelines.getRun(runId)
    if (!liveRun || liveRun.status !== 'input-required') {
      throw new InvalidArgumentError(
        `Pipeline run "${runId}" is no longer awaiting approval (status: ${liveRun?.status ?? 'missing'}).`
      )
    }
    if (
      liveRun.cursor.pendingGateStepExecId &&
      liveRun.cursor.pendingGateStepExecId !== expectedStepExecId
    ) {
      throw new InvalidArgumentError(
        'This approval proposal is stale; the pipeline run has already moved past that gate.'
      )
    }
    const updated = await runtime.pelagoPipelines.engine.decideGate(
      runId,
      'approved',
      decisionNote ?? undefined
    )
    return {
      beforeJson: null,
      afterJson: JSON.stringify({ runId, decision: 'approved', status: updated?.status ?? null }),
      auditTargetId: runId
    }
  }
  if (action === 'pipeline.upsert') {
    // Schedule-only proposal patch avoids clobbering concurrent AST edits (TOCTOU safe).
    if (payload.schedulePatch === true) {
      const id = String(payload.pipelineId ?? targetId)
      const prev = await store.getDefinition(id)
      if (!prev) {
        throw new InvalidArgumentError(`Pipeline no longer exists: ${id}`)
      }
      if (typeof payload.expectedVersion === 'number' && prev.version !== payload.expectedVersion) {
        throw new InvalidArgumentError(
          `Pipeline "${prev.name}" changed since this schedule proposal was created (expected v${payload.expectedVersion}, found v${prev.version}).`
        )
      }
      const nextSchedule =
        payload.schedule === null || payload.schedule === undefined
          ? null
          : PelagoPipelineScheduleSchema.parse(payload.schedule)
      const saved = await store.setDefinitionSchedule(id, nextSchedule)
      await runtime.pelagoPipelines.syncSchedule()
      runtime.notifyBotsChanged({ kinds: ['pipelines'] })
      return {
        beforeJson: JSON.stringify({ pipeline: prev }),
        afterJson: JSON.stringify({ pipeline: saved }),
        auditTargetId: id
      }
    }
    const def = parseProposedDefinition(payload.definition, targetId)
    const prev = await store.getDefinition(def.pipelineId)
    if (
      typeof payload.expectedVersion === 'number' &&
      (prev?.version ?? 0) !== payload.expectedVersion
    ) {
      throw new InvalidArgumentError(
        `Pipeline "${def.name}" changed since this proposal was created (expected v${payload.expectedVersion}, found v${prev?.version ?? 0}).`
      )
    }
    const saved = await store.upsertDefinition(def)
    await runtime.pelagoPipelines.syncSchedule()
    runtime.notifyBotsChanged({ kinds: ['pipelines'] })
    return {
      beforeJson: JSON.stringify({ pipeline: prev }),
      afterJson: JSON.stringify({ pipeline: saved }),
      auditTargetId: saved.pipelineId
    }
  }
  if (action === 'pipeline.toggle') {
    const id = String(payload.pipelineId ?? targetId)
    const prev = await store.getDefinition(id)
    const saved = await store.toggleDefinition(id, Boolean(payload.enabled))
    await runtime.pelagoPipelines.syncSchedule()
    runtime.notifyBotsChanged({ kinds: ['pipelines'] })
    return {
      beforeJson: JSON.stringify({ pipeline: prev }),
      afterJson: JSON.stringify({ pipeline: saved }),
      auditTargetId: id
    }
  }
  const id = String(payload.pipelineId ?? targetId)
  const prev = await store.getDefinition(id)
  await store.deleteDefinition(id)
  await runtime.pelagoPipelines.syncSchedule()
  runtime.notifyBotsChanged({ kinds: ['pipelines'] })
  return {
    beforeJson: JSON.stringify({ pipeline: prev }),
    afterJson: JSON.stringify({ removed: true }),
    auditTargetId: id
  }
}

export async function rollbackPipelineAudit(
  runtime: OrcaRuntimeService,
  audit: PelagoGovernanceAuditRecord,
  before: Record<string, unknown>
): Promise<void> {
  if (audit.action === 'pipeline.gate_approval') {
    throw new InvalidArgumentError('Rollback is not supported for pipeline gate approvals.')
  }
  const store = runtime.pelagoPipelines.store()
  if (before.pipeline && typeof before.pipeline === 'object') {
    const prev = parseProposedDefinition(before.pipeline, audit.targetId)
    await store.upsertDefinition(prev)
  } else {
    const removed = await store.deleteDefinition(audit.targetId)
    if (!removed) {
      throw new InvalidArgumentError(`Pipeline no longer exists: ${audit.targetId}`)
    }
  }
  await runtime.pelagoPipelines.syncSchedule()
  runtime.notifyBotsChanged({ kinds: ['pipelines'] })
}

export function isPipelineGovernanceAction(
  action: PelagoGovernanceAction
): action is 'pipeline.upsert' | 'pipeline.toggle' | 'pipeline.delete' | 'pipeline.gate_approval' {
  return (
    action === 'pipeline.upsert' ||
    action === 'pipeline.toggle' ||
    action === 'pipeline.delete' ||
    action === 'pipeline.gate_approval'
  )
}

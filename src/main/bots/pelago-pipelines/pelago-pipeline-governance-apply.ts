// Governance proposal execution and audit rollback helpers for Pelago SOP Pipelines.
import type {
  PelagoGovernanceAction,
  PelagoGovernanceAuditRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { validatePipelineAstStructure } from '../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineSequenceNodeSchema } from '../../../shared/ztc-bots/pelago-pipeline-node-schema'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'

function toPlainRecord(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  return Object.fromEntries(Object.entries(raw))
}

function parseProposedDefinition(raw: unknown): PelagoPipelineDefinition {
  const obj = toPlainRecord(raw)
  if (!obj) {
    throw new InvalidArgumentError('Pipeline proposal payload missing valid definition object.')
  }
  const pipelineId = typeof obj.pipelineId === 'string' ? obj.pipelineId.trim() : ''
  const name = typeof obj.name === 'string' ? obj.name.trim() : ''
  const rootCheck = PelagoPipelineSequenceNodeSchema.safeParse(obj.rootNode)
  if (!pipelineId || !name || !rootCheck.success) {
    throw new InvalidArgumentError('Pipeline proposal definition failed AST schema validation.')
  }
  const defaultState = toPlainRecord(obj.defaultState) ?? {}
  const astErr = validatePipelineAstStructure(rootCheck.data, defaultState)
  if (astErr) {
    throw new InvalidArgumentError(astErr)
  }
  const now = Date.now()
  return {
    pipelineId,
    name,
    description: typeof obj.description === 'string' ? obj.description : null,
    version: typeof obj.version === 'number' && Number.isFinite(obj.version) ? obj.version : 1,
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
    rootNode: rootCheck.data,
    defaultState,
    maxTotalCostUsd: typeof obj.maxTotalCostUsd === 'number' ? obj.maxTotalCostUsd : null,
    maxDurationMs: typeof obj.maxDurationMs === 'number' ? obj.maxDurationMs : null,
    maxConcurrentRuns: typeof obj.maxConcurrentRuns === 'number' ? obj.maxConcurrentRuns : 2,
    cooldownMs: typeof obj.cooldownMs === 'number' ? obj.cooldownMs : 0,
    ownerBotId: typeof obj.ownerBotId === 'string' ? obj.ownerBotId : null,
    createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : now,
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
    if (expectedStepExecId && liveRun.cursor.pendingGateStepExecId !== expectedStepExecId) {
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
    const def = parseProposedDefinition(payload.definition)
    const prev = await store.getDefinition(def.pipelineId)
    const saved = await store.upsertDefinition(def)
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
    const prev = parseProposedDefinition(before.pipeline)
    await store.upsertDefinition(prev)
  } else {
    const removed = await store.deleteDefinition(audit.targetId)
    if (!removed) {
      throw new InvalidArgumentError(`Pipeline no longer exists: ${audit.targetId}`)
    }
  }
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

// Executes owner-approved Pelago governance proposals and performs 1-click audit rollbacks.
import type { Bot } from '../../../shared/bot-types'
import { BotCreate } from '../../../shared/rpc-contract/bots-params'
import {
  isPelagoExecutionGovernanceAction,
  type PelagoGovernanceAuditRecord,
  type PelagoGovernanceProposalRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { ZtcEventRuleUpsertParams } from '../../../shared/ztc-events/ztc-event-schema'
import type { ZtcEventRoute } from '../../../shared/ztc-events/ztc-event-types'
import type { ZtcSharedBotDefaults } from '../../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import {
  mergeZtcSharedDefaultsPatch,
  readZtcSharedDefaults,
  writeZtcSharedDefaults
} from '../ztc-shared/ztc-shared-defaults-and-skills'
import { readZtcSharedSnapshot, writeZtcSharedSoul } from '../ztc-shared/ztc-shared-bot-store'
import { applyDepartmentMemberAssign } from './pelago-department-mutations'
import { assertBotConfiguredModelAllowed } from './pelago-department-policy-guard'
import { applyApprovedDepartmentProposal } from './pelago-department-rollback'
import {
  applyApprovedBotConfigureProposal,
  applyApprovedBotOrgAssignProposal
} from './pelago-governance-bot-apply'
import { applyApprovedPipelineProposal } from '../pelago-pipelines/pelago-pipeline-governance-apply'
import { applyApprovedSharedMemoryProposal } from './pelago-shared-memory-governance'
import {
  getPendingExecutionApprovalWaiter,
  resolveExecutionApprovalWaiter
} from './pelago-exec-approval-registry'
export { rollbackPelagoAuditRecord } from './pelago-governance-rollback'

function parsePayload(raw: string | null): Record<string, unknown> {
  if (!raw) {
    throw new InvalidArgumentError('Proposal payload is empty.')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new InvalidArgumentError('Proposal payload contains invalid JSON.')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new InvalidArgumentError('Proposal payload must be a JSON object.')
  }
  return parsed as Record<string, unknown>
}

/** Applies an owner-approved governance proposal and records its audit entry for rollback. */
export async function applyApprovedPelagoProposal(
  runtime: OrcaRuntimeService,
  proposal: PelagoGovernanceProposalRecord
): Promise<PelagoGovernanceAuditRecord | null> {
  const payload = parsePayload(proposal.payloadJson)
  if (isPelagoExecutionGovernanceAction(proposal.action)) {
    const waiter = getPendingExecutionApprovalWaiter(proposal.proposalId)
    if (!waiter) {
      throw new InvalidArgumentError(
        `Execution session for proposal ${proposal.proposalId} is no longer waiting (session ended or restarted).`
      )
    }
    const actorBot = runtime.bots.enabled()
      ? runtime.bots.list().find((entry) => entry.id === proposal.actorBotId) ?? null
      : null
    if (!actorBot || actorBot.paused) {
      resolveExecutionApprovalWaiter(proposal.proposalId, {
        approved: false,
        note: 'Employee is paused or deleted; refusing to execute.'
      })
      throw new InvalidArgumentError(
        `Employee "${proposal.actorBotName}" is paused or no longer exists; cannot resume execution.`
      )
    }
    const payloadFp = typeof payload.fingerprint === 'string' ? payload.fingerprint : ''
    const payloadSessionId = typeof payload.sessionId === 'string' ? payload.sessionId : ''
    if (
      !payloadFp ||
      waiter.fingerprint !== payloadFp ||
      waiter.action !== proposal.action ||
      waiter.botId !== proposal.actorBotId ||
      (payloadSessionId && waiter.sessionId !== payloadSessionId)
    ) {
      throw new InvalidArgumentError(
        `Execution approval integrity mismatch for ${proposal.proposalId}; refusing to resume.`
      )
    }
    const resolved = resolveExecutionApprovalWaiter(proposal.proposalId, {
      approved: true,
      note: proposal.decisionNote
    })
    if (!resolved) {
      throw new InvalidArgumentError(
        `Execution session for proposal ${proposal.proposalId} ended right before approval could resume it.`
      )
    }
    // The resumed execution tool records the complete audit row (including real pre/post file snapshot or git commit hash).
    return null
  }
  let beforeJson: string | null = null
  let afterJson: string | null = null
  let auditTargetId = proposal.targetId

  switch (proposal.action) {
    case 'shared_soul.set': {
      const before = await readZtcSharedSnapshot()
      beforeJson = JSON.stringify({ text: before.soul })
      const text = typeof payload.text === 'string' ? payload.text : ''
      await writeZtcSharedSoul(text)
      afterJson = JSON.stringify({ text })
      break
    }
    case 'shared_defaults.set': {
      const before = await readZtcSharedDefaults()
      beforeJson = JSON.stringify({ defaults: before })
      const next = (payload.defaults ?? {}) as Partial<ZtcSharedBotDefaults>
      const saved = await writeZtcSharedDefaults(mergeZtcSharedDefaultsPatch(before, next))
      afterJson = JSON.stringify({ defaults: saved })
      break
    }
    case 'event_rule.upsert': {
      const parsed = ZtcEventRuleUpsertParams.safeParse(payload)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]?.message ?? 'invalid parameters'
        throw new InvalidArgumentError(`Invalid event_rule.upsert proposal payload: ${issue}`)
      }
      const hasTrustedRoute = (routes?: readonly ZtcEventRoute[]) =>
        routes?.some(
          (route) => route.action.kind === 'run_pipeline' && route.action.allowTrustedTools === true
        ) ?? false
      const id = parsed.data.id
      const prev = id ? (await runtime.ztcEvents.engine.listRules()).find((r) => r.id === id) : null
      if (hasTrustedRoute(parsed.data.routes) || hasTrustedRoute(prev?.routes)) {
        throw new InvalidArgumentError(
          'Event rules with allowTrustedTools can only be mutated directly by the desktop owner.'
        )
      }
      beforeJson = JSON.stringify({ rule: prev ?? null })
      const saved = await runtime.ztcEvents.engine.upsertRule(parsed.data)
      auditTargetId = saved.id
      afterJson = JSON.stringify({ rule: saved })
      break
    }
    case 'event_rule.toggle': {
      const id = String(payload.id ?? proposal.targetId)
      const prev = (await runtime.ztcEvents.engine.listRules()).find((r) => r.id === id) ?? null
      if (
        prev?.routes.some(
          (route) => route.action.kind === 'run_pipeline' && route.action.allowTrustedTools === true
        )
      ) {
        throw new InvalidArgumentError(
          'Event rules with allowTrustedTools can only be toggled directly by the desktop owner.'
        )
      }
      beforeJson = JSON.stringify({ rule: prev })
      const saved = await runtime.ztcEvents.engine.toggleRule(
        id,
        Boolean(payload.enabled),
        payload.resetCircuitBreaker !== false
      )
      afterJson = JSON.stringify({ rule: saved })
      break
    }
    case 'event_rule.delete': {
      const id = String(payload.id ?? proposal.targetId)
      const prev = (await runtime.ztcEvents.engine.listRules()).find((r) => r.id === id) ?? null
      if (
        prev?.routes.some(
          (route) => route.action.kind === 'run_pipeline' && route.action.allowTrustedTools === true
        )
      ) {
        throw new InvalidArgumentError(
          'Event rules with allowTrustedTools can only be deleted directly by the desktop owner.'
        )
      }
      beforeJson = JSON.stringify({ rule: prev })
      await runtime.ztcEvents.engine.deleteRule(id)
      afterJson = JSON.stringify({ removed: true })
      break
    }
    case 'bot.org.assign': {
      const applied = await applyApprovedBotOrgAssignProposal(runtime, proposal, payload)
      beforeJson = applied.beforeJson
      afterJson = applied.afterJson
      auditTargetId = applied.auditTargetId
      break
    }
    case 'bot.configure': {
      const applied = await applyApprovedBotConfigureProposal(runtime, proposal, payload)
      beforeJson = applied.beforeJson
      afterJson = applied.afterJson
      auditTargetId = applied.auditTargetId
      break
    }
    case 'bot.create': {
      const parsed = BotCreate.safeParse(payload)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]?.message ?? 'invalid parameters'
        throw new InvalidArgumentError(`Invalid bot.create proposal payload: ${issue}`)
      }
      if (
        parsed.data.fromShare ||
        parsed.data.fromOffer ||
        parsed.data.fromTemplate ||
        parsed.data.handOff ||
        parsed.data.takingOver ||
        parsed.data.importFrom
      ) {
        throw new InvalidArgumentError(
          'Governance bot.create proposals do not support share, offer, template, hand-off, or import payloads.'
        )
      }
      const { departmentId: rawDepartmentId, ...safeCreateInput } = parsed.data
      const departmentId = rawDepartmentId ?? safeCreateInput.org?.departmentId ?? undefined
      if (departmentId) {
        const departments = await runtime.pelagoOrg.listDepartments()
        if (!departments.some((entry) => entry.deptId === departmentId)) {
          throw new InvalidArgumentError(`Department not found: ${departmentId}`)
        }
      }
      const requestedAgent = safeCreateInput.agent ?? 'pelago-direct'
      const effectiveOrg = departmentId
        ? { ...(safeCreateInput.org ?? { role: 'member' as const }), departmentId }
        : safeCreateInput.org
      await assertBotConfiguredModelAllowed(
        runtime,
        {
          id: '__pending_subordinate__',
          name: safeCreateInput.name,
          agent: requestedAgent,
          org: effectiveOrg
        } as Bot,
        requestedAgent,
        safeCreateInput.launch?.model
      )
      let created = await runtime.bots.create(safeCreateInput)
      if (departmentId) {
        try {
          await applyDepartmentMemberAssign(runtime, departmentId, [created.id], true)
        } catch (assignErr) {
          await runtime.bots.delete({ botId: created.id, deleteFolder: true }).catch(() => {})
          throw assignErr
        }
        created = runtime.bots.list().find((entry) => entry.id === created.id) ?? created
      }
      auditTargetId = created.id
      beforeJson = JSON.stringify({ existed: false })
      afterJson = JSON.stringify({
        botId: created.id,
        name: created.name,
        ...(departmentId ? { departmentId } : {})
      })
      break
    }
    case 'department.assign':
    case 'department.delete':
    case 'department.memory.set':
    case 'department.upsert':
    case 'group_meta.set': {
      const applied = await applyApprovedDepartmentProposal(
        runtime,
        proposal.action,
        proposal.targetId,
        payload
      )
      beforeJson = applied.beforeJson
      afterJson = applied.afterJson
      auditTargetId = applied.auditTargetId
      break
    }
    case 'pipeline.upsert':
    case 'pipeline.toggle':
    case 'pipeline.delete':
    case 'pipeline.gate_approval': {
      const applied = await applyApprovedPipelineProposal(
        runtime,
        proposal.action,
        proposal.targetId,
        payload,
        proposal.decisionNote
      )
      beforeJson = applied.beforeJson
      afterJson = applied.afterJson
      auditTargetId = applied.auditTargetId
      break
    }
    case 'shared_memory.edit':
    case 'shared_memory.undo': {
      const applied = await applyApprovedSharedMemoryProposal(
        runtime,
        proposal.action,
        proposal.targetId,
        payload
      )
      beforeJson = applied.beforeJson
      afterJson = applied.afterJson
      auditTargetId = applied.auditTargetId
      break
    }
  }

  return runtime.pelagoOrg.recordAudit({
    actorKind: 'bot',
    actorBotId: proposal.actorBotId,
    actorBotName: proposal.actorBotName,
    authorizedByBotId: proposal.authorizedByBotId,
    delegationId: proposal.delegationId,
    action: proposal.action,
    targetId: auditTargetId,
    summary: `[Approved ${proposal.proposalId}] ${proposal.summary}`,
    reason: proposal.reason,
    beforeJson,
    afterJson
  })
}

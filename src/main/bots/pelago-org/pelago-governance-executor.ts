// Executes owner-approved Pelago governance proposals and performs 1-click audit rollbacks.
import {
  isPelagoExecutionGovernanceAction,
  type PelagoGovernanceAuditRecord,
  type PelagoGovernanceProposalRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { ZtcEventRuleUpsertParams } from '../../../shared/ztc-events/ztc-event-schema'
import type { ZtcEventRoute } from '../../../shared/ztc-events/ztc-event-types'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { applyApprovedDepartmentProposal } from './pelago-department-rollback'
import {
  applyApprovedBotConfigureProposal,
  applyApprovedBotOrgAssignProposal
} from './pelago-governance-bot-apply'
import { applyApprovedBotCreateProposal } from './pelago-governance-bot-create-apply'
import {
  assertValidEventRuleWakeTargets,
  routesWithEmployeeIds
} from './pelago-governance-route-scope'
import {
  applyApprovedSharedDefaultsProposal,
  applyApprovedSharedSoulProposal,
  scrubAuditJson,
  scrubAuditText
} from './pelago-shared-hub-governance'
import { applyApprovedSubordinateStagedWriteProposal } from './pelago-subordinate-staged-write'
import { applyApprovedCompanyTool } from '../pelago-company-tools/pelago-company-tool-approved'
import { applyApprovedAutomationLimitsProposal } from '../../runtime/rpc/methods/automations/automation-limit-governance'
import { applyApprovedMatterRequest } from './pelago-matter-request-ask'
import { applyApprovedPipelineProposal } from '../pelago-pipelines/pelago-pipeline-governance-apply'
import { applyApprovedSharedMemoryProposal } from './pelago-shared-memory-governance'
import { applyApprovedSharedSkillProposal } from './pelago-shared-skill-governance'
import { resumeApprovedExecutionProposal } from './pelago-governance-exec-resume'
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
    return resumeApprovedExecutionProposal(runtime, proposal, payload)
  }
  let beforeJson: string | null = null
  let afterJson: string | null = null
  let auditTargetId = proposal.targetId

  switch (proposal.action) {
    case 'shared_soul.set': {
      const applied = await applyApprovedSharedSoulProposal(runtime, payload)
      beforeJson = applied.beforeJson
      afterJson = applied.afterJson
      auditTargetId = applied.auditTargetId
      break
    }
    case 'shared_defaults.set': {
      const applied = await applyApprovedSharedDefaultsProposal(runtime, payload)
      beforeJson = applied.beforeJson
      afterJson = applied.afterJson
      auditTargetId = applied.auditTargetId
      break
    }
    case 'shared_skill.edit': {
      const applied = await applyApprovedSharedSkillProposal(runtime, payload)
      beforeJson = applied.beforeJson
      afterJson = applied.afterJson
      auditTargetId = applied.auditTargetId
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
      const routes = routesWithEmployeeIds(parsed.data.routes, runtime.bots?.list?.() ?? [])
      const warnings = await assertValidEventRuleWakeTargets(runtime, routes)
      beforeJson = JSON.stringify({ rule: prev ?? null })
      const saved = await runtime.ztcEvents.engine.upsertRule({
        ...parsed.data,
        routes,
        ...(!prev ? { createdByBotId: proposal.actorBotId } : {})
      })
      auditTargetId = saved.id
      afterJson = JSON.stringify({ rule: saved, ...(warnings.length > 0 ? { warnings } : {}) })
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
    case 'bot.private_memory.write':
    case 'bot.private_skill.write': {
      const applied = await applyApprovedSubordinateStagedWriteProposal(runtime, proposal, payload)
      beforeJson = applied.beforeJson
      afterJson = applied.afterJson
      auditTargetId = applied.auditTargetId
      break
    }
    case 'bot.create': {
      const applied = await applyApprovedBotCreateProposal(runtime, payload)
      beforeJson = applied.beforeJson
      afterJson = applied.afterJson
      auditTargetId = applied.auditTargetId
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
    case 'company_tool.save': {
      const applied = await applyApprovedCompanyTool(runtime, proposal)
      beforeJson = applied.beforeJson
      afterJson = applied.afterJson
      auditTargetId = applied.auditTargetId
      break
    }
    case 'automation.limits.update': {
      const applied = await applyApprovedAutomationLimitsProposal(runtime, proposal, payload)
      beforeJson = applied.beforeJson
      afterJson = applied.afterJson
      auditTargetId = applied.auditTargetId
      break
    }
    case 'automation.emergency_stop':
    case 'automation.emergency_resume': {
      const { executeAutomationEmergencyStop } = await import(
        '../../automations/emergency-stop/automation-emergency-stop-service'
      )
      const stopped = proposal.action === 'automation.emergency_stop'
      const resumeHeldMode =
        payload.resumeHeldMode === 'sequential' || payload.resumeHeldMode === 'discard'
          ? payload.resumeHeldMode
          : undefined
      const res = await executeAutomationEmergencyStop(
        runtime,
        {
          actorKind: 'bot',
          actorBotId: proposal.actorBotId,
          actorName: proposal.actorBotName,
          authorizedByBotId: proposal.approverBotId ?? null,
          delegationId: proposal.delegationId
        },
        {
          stopped,
          stopRunning: payload.stopRunning !== false,
          resumeHeldMode,
          reason: typeof payload.reason === 'string' ? payload.reason : (proposal.reason ?? undefined)
        }
      )
      if (!res.ok) {
        throw new InvalidArgumentError(res.message)
      }
      // `executeAutomationEmergencyStop` already recorded the audit row with before/after snapshots.
      return (await runtime.pelagoOrg.listAudits(1))[0] ?? null
    }
    case 'approval.matter_request': {
      const applied = await applyApprovedMatterRequest(runtime, proposal)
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
      beforeJson = await scrubAuditJson(applied.beforeJson)
      afterJson = await scrubAuditJson(applied.afterJson)
      auditTargetId = applied.auditTargetId
      break
    }
  }

  return runtime.pelagoOrg.recordAudit({
    actorKind: 'bot',
    actorBotId: proposal.actorBotId,
    actorBotName: proposal.actorBotName,
    // On an approved request this names the manager who approved it, and nobody when the owner did.
    authorizedByBotId: proposal.approverBotId,
    delegationId: proposal.delegationId,
    action: proposal.action,
    targetId: auditTargetId,
    summary: await scrubAuditText(`[Approved ${proposal.proposalId}] ${proposal.summary}`),
    reason: proposal.reason && (await scrubAuditText(proposal.reason)),
    beforeJson,
    afterJson
  })
}

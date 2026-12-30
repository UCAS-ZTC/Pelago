// Matter-based governance gate for employee mutations to automation safety limits.
// Employees may add or tighten limits freely; loosening/removing owner limits or disabling overlap
// protection creates an owner approval proposal (`automation.limits.update`).
import {
  evaluateAutomationLimitChange,
  type AutomationLimits
} from '../../../../../shared/automations/automation-limits'
import type {
  Automation,
  AutomationUpdateInput
} from '../../../../../shared/automations/automation-definition'
import type {
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord
} from '../../../../../shared/ztc-bots/pelago-governance-contract'
import { resolveCallerBotFromRpc } from '../../../../bots/pelago-org/pelago-governance-runtime-auth'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { InvalidArgumentError, type RpcContext } from '../../core'

type LimitProposalPayload =
  | {
      kind: 'create'
      automationName: string
      createInput: Record<string, unknown>
      loosenedFields: string[]
      changeSummary: string
    }
  | {
      kind: 'update'
      automationId: string
      automationName: string
      updates: AutomationUpdateInput
      loosenedFields: string[]
      changeSummary: string
    }

/**
 * Checks whether a bot caller is trying to loosen/remove limits or disable overlap protection.
 * Returns `{ pendingApproval: true, proposal }` when owner approval is required, or `null` to proceed.
 */
export async function maybeProposeAutomationLimitLoosening(
  context: RpcContext,
  input:
    | {
        kind: 'create'
        callerSessionId?: string
        automationName: string
        limits: AutomationLimits
        createInput: Record<string, unknown>
        reason?: string
      }
    | {
        kind: 'update'
        callerSessionId?: string
        current: Automation
        updates: AutomationUpdateInput
        reason?: string
      }
): Promise<{ pendingApproval: true; proposal: PelagoGovernanceProposalRecord } | null> {
  if (input.kind === 'create') {
    if (input.limits.preventOverlap !== false) {
      return null
    }
    const resolved = resolveCallerBotFromRpc(context, { callerSessionId: input.callerSessionId })
    if (!resolved.isAgent || !resolved.callerBot) {
      return null
    }
    const actorBot = resolved.callerBot
    const payload: LimitProposalPayload = {
      kind: 'create',
      automationName: input.automationName,
      createInput: input.createInput,
      loosenedFields: ['preventOverlap'],
      changeSummary: 'turn off overlap protection'
    }
    const proposal = await context.runtime.pelagoOrg.createProposal({
      actorBotId: actorBot.id,
      actorBotName: actorBot.name,
      action: 'automation.limits.update',
      targetId: 'new-automation',
      summary: `Create scheduled task "${input.automationName}" with overlap protection turned off`,
      reason: input.reason ?? null,
      payloadJson: JSON.stringify(payload)
    })
    return { pendingApproval: true, proposal }
  }

  const verdict = evaluateAutomationLimitChange(input.current, input.updates)
  if (verdict.kind !== 'loosen') {
    return null
  }
  const resolved = resolveCallerBotFromRpc(context, { callerSessionId: input.callerSessionId })
  if (!resolved.isAgent || !resolved.callerBot) {
    return null
  }
  const actorBot = resolved.callerBot
  const payload: LimitProposalPayload = {
    kind: 'update',
    automationId: input.current.id,
    automationName: input.current.name,
    updates: input.updates,
    loosenedFields: verdict.loosenedFields,
    changeSummary: verdict.summary
  }
  const proposal = await context.runtime.pelagoOrg.createProposal({
    actorBotId: actorBot.id,
    actorBotName: actorBot.name,
    action: 'automation.limits.update',
    targetId: input.current.id,
    summary: `Relax limits on "${input.current.name}": ${verdict.summary}`,
    reason: input.reason ?? null,
    payloadJson: JSON.stringify(payload)
  })
  return { pendingApproval: true, proposal }
}

function limitSnapshot(automation: Automation): AutomationLimits {
  return {
    maxRunCostUsd: automation.maxRunCostUsd ?? null,
    maxDailyCostUsd: automation.maxDailyCostUsd ?? null,
    maxRunDurationMinutes: automation.maxRunDurationMinutes ?? null,
    preventOverlap: automation.preventOverlap !== false
  }
}

/** Applies an owner-approved `automation.limits.update` proposal. */
export async function applyApprovedAutomationLimitsProposal(
  runtime: OrcaRuntimeService,
  proposal: PelagoGovernanceProposalRecord,
  payload: Record<string, unknown>
): Promise<{ beforeJson: string; afterJson: string; auditTargetId: string }> {
  if (payload.kind === 'create' && payload.createInput && typeof payload.createInput === 'object') {
    const created = await runtime.createAutomation(
      payload.createInput as Parameters<OrcaRuntimeService['createAutomation']>[0]
    )
    return {
      beforeJson: JSON.stringify({ existed: false }),
      afterJson: JSON.stringify({ automationId: created.id, limits: limitSnapshot(created) }),
      auditTargetId: created.id
    }
  }
  const automationId = String(payload.automationId ?? proposal.targetId)
  const updates = payload.updates as AutomationUpdateInput | undefined
  if (!automationId || !updates || typeof updates !== 'object') {
    throw new InvalidArgumentError('Invalid automation.limits.update proposal payload.')
  }
  const prev = runtime.showAutomation(automationId)
  const updated = await runtime.updateAutomation(automationId, updates)
  return {
    beforeJson: JSON.stringify({ automationId, limits: limitSnapshot(prev) }),
    afterJson: JSON.stringify({ automationId, limits: limitSnapshot(updated) }),
    auditTargetId: automationId
  }
}

/** Rolls back an applied `automation.limits.update` governance audit entry. */
export async function rollbackAutomationLimitsAudit(
  runtime: OrcaRuntimeService,
  audit: PelagoGovernanceAuditRecord,
  before: Record<string, unknown> | null
): Promise<void> {
  if (!before) {
    throw new InvalidArgumentError('Missing before-snapshot for automation.limits.update rollback.')
  }
  if (before.existed === false) {
    await runtime.deleteAutomation(audit.targetId)
    return
  }
  const automationId = String(before.automationId ?? audit.targetId)
  const limits = before.limits as AutomationLimits | undefined
  if (!automationId || !limits) {
    throw new InvalidArgumentError('Invalid before-snapshot for automation.limits.update rollback.')
  }
  await runtime.updateAutomation(automationId, {
    maxRunCostUsd: limits.maxRunCostUsd ?? null,
    maxDailyCostUsd: limits.maxDailyCostUsd ?? null,
    maxRunDurationMinutes: limits.maxRunDurationMinutes ?? null,
    preventOverlap: limits.preventOverlap !== false
  })
}

// Matter-based governance gate for employee mutations to automation safety limits.
// Employees may add or tighten limits freely; loosening/removing owner limits or disabling overlap
// protection creates a limits-only owner approval proposal (`automation.limits.update`).
import {
  assertValidAutomationLimits,
  isAutomationLimitField,
  isAutomationOverlapPrevented,
  splitAutomationLimitUpdates,
  type AutomationLimitFieldChange,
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
import { getContextBotCliAuth } from '../../server/bot-cli-auth-tokens'

const WORKSPACE_AGENT_LIMIT_REFUSAL =
  'Only the owner can loosen or remove scheduled task limits or turn off overlap protection.'

type LimitProposalPayload = {
  kind: 'automation_limits'
  operation: 'create' | 'update'
  automationId: string
  automationName: string
  limitUpdates: AutomationLimits
  expectedLimits: Required<AutomationLimits>
  changes: AutomationLimitFieldChange[]
  loosenedFields: string[]
  purpose?: string
}

export function limitSnapshot(automation: Pick<Automation, keyof AutomationLimits>): Required<AutomationLimits> {
  return {
    maxRunCostUsd: automation.maxRunCostUsd ?? null,
    maxDailyCostUsd: automation.maxDailyCostUsd ?? null,
    maxRunDurationMinutes: automation.maxRunDurationMinutes ?? null,
    preventOverlap: isAutomationOverlapPrevented(automation)
  }
}

function extractWhitelistedLimitUpdates(raw: unknown): AutomationLimits {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new InvalidArgumentError('Invalid automation.limits.update proposal payload.')
  }
  const out: AutomationLimits = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isAutomationLimitField(key) || value === undefined) {
      continue
    }
    if (key === 'preventOverlap') {
      out.preventOverlap = value as boolean
    } else {
      out[key] = value as number | null
    }
  }
  if (Object.keys(out).length === 0) {
    throw new InvalidArgumentError('Proposal contains no valid limit changes.')
  }
  try {
    assertValidAutomationLimits(out as Record<string, unknown>)
  } catch (error) {
    throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
  }
  return out
}

function assertExpectedLimitsUnchanged(
  current: Required<AutomationLimits>,
  expectedRaw: unknown
): void {
  if (!expectedRaw || typeof expectedRaw !== 'object' || Array.isArray(expectedRaw)) {
    return
  }
  const expected = expectedRaw as Record<string, unknown>
  const checks: (keyof AutomationLimits)[] = [
    'maxRunCostUsd',
    'maxDailyCostUsd',
    'maxRunDurationMinutes',
    'preventOverlap'
  ]
  for (const key of checks) {
    if (!Object.hasOwn(expected, key)) {
      continue
    }
    const recorded = key === 'preventOverlap' ? expected[key] !== false : (expected[key] ?? null)
    const live = current[key]
    if (recorded !== live) {
      throw new InvalidArgumentError(
        `Cannot apply this approval because "${key}" on this scheduled task has changed since the request was created (was ${String(recorded)}, now ${String(live)}). Reject this request and review the current limits.`
      )
    }
  }
}

/**
 * Checks whether an agent/employee caller is trying to loosen/remove limits or disable overlap.
 * - Workspace agent sessions without a company employee identity are refused outright.
 * - Company employees get a limits-only proposal (`limitUpdates` + `expectedLimits` + `changes`);
 *   non-limit and tightened-limit updates are returned in `directUpdates` so the caller applies them immediately.
 */
export async function maybeProposeAutomationLimitLoosening(
  context: RpcContext,
  input:
    | {
        kind: 'create'
        callerSessionId?: string
        automationId?: string
        automationName: string
        limits: AutomationLimits
        createInput?: Record<string, unknown>
        reason?: string
      }
    | {
        kind: 'update'
        callerSessionId?: string
        current: Automation
        updates: AutomationUpdateInput
        reason?: string
      }
): Promise<{
  pendingApproval: true
  proposal: PelagoGovernanceProposalRecord
  directUpdates?: AutomationUpdateInput
} | null> {
  const botCliAuth = getContextBotCliAuth(context)
  const resolved = resolveCallerBotFromRpc(context, { callerSessionId: input.callerSessionId })
  const isWorkspaceAgentSession =
    botCliAuth?.kind === 'session' && (!resolved.isAgent || !resolved.callerBot)

  if (input.kind === 'create') {
    if (input.limits.preventOverlap !== false) {
      return null
    }
    if (isWorkspaceAgentSession) {
      throw new InvalidArgumentError(WORKSPACE_AGENT_LIMIT_REFUSAL)
    }
    if (!resolved.isAgent || !resolved.callerBot) {
      return null
    }
    const actorBot = resolved.callerBot
    const expectedLimits = limitSnapshot({ ...input.limits, preventOverlap: true })
    const changes: AutomationLimitFieldChange[] = [
      { field: 'preventOverlap', before: true, after: false }
    ]
    const payload: LimitProposalPayload = {
      kind: 'automation_limits',
      operation: 'create',
      automationId: input.automationId ?? 'new-automation',
      automationName: input.automationName,
      limitUpdates: { preventOverlap: false },
      expectedLimits,
      changes,
      loosenedFields: ['preventOverlap'],
      ...(input.reason?.trim() ? { purpose: input.reason.trim() } : {})
    }
    const proposal = await context.runtime.pelagoOrg.createProposal({
      actorBotId: actorBot.id,
      actorBotName: actorBot.name,
      action: 'automation.limits.update',
      targetId: payload.automationId,
      summary: input.automationName,
      reason: input.reason?.trim() || null,
      payloadJson: JSON.stringify(payload)
    })
    return { pendingApproval: true, proposal }
  }

  const { directUpdates, loosenedLimitUpdates, changes } = splitAutomationLimitUpdates(
    input.current,
    input.updates
  )
  if (changes.length === 0) {
    return null
  }
  if (isWorkspaceAgentSession) {
    throw new InvalidArgumentError(WORKSPACE_AGENT_LIMIT_REFUSAL)
  }
  if (!resolved.isAgent || !resolved.callerBot) {
    return null
  }
  const actorBot = resolved.callerBot
  const payload: LimitProposalPayload = {
    kind: 'automation_limits',
    operation: 'update',
    automationId: input.current.id,
    automationName: input.current.name,
    limitUpdates: loosenedLimitUpdates,
    expectedLimits: limitSnapshot(input.current),
    changes,
    loosenedFields: changes.map((c) => c.field),
    ...(input.reason?.trim() ? { purpose: input.reason.trim() } : {})
  }
  const proposal = await context.runtime.pelagoOrg.createProposal({
    actorBotId: actorBot.id,
    actorBotName: actorBot.name,
    action: 'automation.limits.update',
    targetId: input.current.id,
    summary: input.current.name,
    reason: input.reason?.trim() || null,
    payloadJson: JSON.stringify(payload)
  })
  return { pendingApproval: true, proposal, directUpdates }
}

/** Applies an owner-approved `automation.limits.update` proposal (limits-only, fail-closed on stale state). */
export async function applyApprovedAutomationLimitsProposal(
  runtime: OrcaRuntimeService,
  proposal: PelagoGovernanceProposalRecord,
  payload: Record<string, unknown>
): Promise<{ beforeJson: string; afterJson: string; auditTargetId: string }> {
  const automationId = String(payload.automationId ?? proposal.targetId)
  if (!automationId || automationId === 'new-automation') {
    throw new InvalidArgumentError('Invalid automation.limits.update proposal target.')
  }
  const limitUpdates = extractWhitelistedLimitUpdates(payload.limitUpdates ?? payload.updates)
  const prev = runtime.showAutomation(automationId)
  const currentLimits = limitSnapshot(prev)
  assertExpectedLimitsUnchanged(currentLimits, payload.expectedLimits)

  const updated = await runtime.updateAutomation(automationId, limitUpdates)
  return {
    beforeJson: JSON.stringify({ automationId, limits: currentLimits }),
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

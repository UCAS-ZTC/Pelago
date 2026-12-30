// Splits employee automation create/update mutations so non-limit edits apply immediately
// while loosened limits open a separate limits-only owner approval proposal.
import type {
  Automation,
  AutomationUpdateInput
} from '../../../../../shared/automations/automation-definition'
import { splitAutomationLimitUpdates } from '../../../../../shared/automations/automation-limits'
import type {
  AutomationDestination,
  AutomationOwnerPrecondition
} from '../../../../../shared/automations/ownership/automation-owner-precondition'
import type { PelagoGovernanceProposalRecord } from '../../../../../shared/ztc-bots/pelago-governance-contract'
import { resolveCallerBotFromRpc } from '../../../../bots/pelago-org/pelago-governance-runtime-auth'
import { recordAutomationSavedCard } from '../../../automation-saved-card'
import type { RuntimeAutomationCreateInput } from '../../../integrations/automations/runtime-automation-run-context'
import type { RpcContext } from '../../core'
import { automationForClient } from '../../google-rules-for-client'
import { getContextBotCliAuth } from '../../server/bot-cli-auth-tokens'
import { maybeProposeAutomationLimitLoosening } from './automation-limit-governance'

export async function createAutomationWithLimitGovernance(input: {
  context: RpcContext
  caller: string | undefined
  createInput: RuntimeAutomationCreateInput
  reason?: string
}): Promise<{
  automation: Automation
  pendingApproval?: true
  proposal?: PelagoGovernanceProposalRecord
}> {
  const { context, caller, createInput, reason } = input
  const { plugin } = context
  const botCliAuth = getContextBotCliAuth(context)
  const resolvedCaller = !plugin
    ? resolveCallerBotFromRpc(context, { callerSessionId: caller })
    : null
  const wantsOverlapOffAsAgent =
    !plugin &&
    createInput.preventOverlap === false &&
    (Boolean(resolvedCaller?.isAgent && resolvedCaller.callerBot) ||
      botCliAuth?.kind === 'session')

  if (wantsOverlapOffAsAgent && !resolvedCaller?.callerBot) {
    await maybeProposeAutomationLimitLoosening(context, {
      kind: 'create',
      callerSessionId: caller,
      automationName: createInput.name,
      limits: {
        maxRunCostUsd: createInput.maxRunCostUsd,
        maxDailyCostUsd: createInput.maxDailyCostUsd,
        maxRunDurationMinutes: createInput.maxRunDurationMinutes,
        preventOverlap: createInput.preventOverlap
      },
      reason
    })
  }

  const effectiveInput = wantsOverlapOffAsAgent
    ? { ...createInput, preventOverlap: true }
    : createInput
  const automation = plugin
    ? await context.runtime.createAutomation(
        // Provenance comes from the in-process caller only; params cannot claim it.
        {
          ...effectiveInput,
          createdBy: { kind: 'plugin', pluginKey: plugin.key, name: plugin.name }
        },
        undefined,
        // A plugin disabled while the target resolved must not leave an automation it owns.
        plugin.assertActive
      )
    : await context.runtime.createAutomation(effectiveInput)
  recordAutomationSavedCard(caller, 'created', automation)

  if (wantsOverlapOffAsAgent) {
    const pending = await maybeProposeAutomationLimitLoosening(context, {
      kind: 'create',
      callerSessionId: caller,
      automationId: automation.id,
      automationName: automation.name,
      limits: {
        maxRunCostUsd: automation.maxRunCostUsd,
        maxDailyCostUsd: automation.maxDailyCostUsd,
        maxRunDurationMinutes: automation.maxRunDurationMinutes,
        preventOverlap: false
      },
      reason
    })
    if (pending) {
      return {
        automation: automationForClient(automation, context),
        pendingApproval: true,
        proposal: pending.proposal
      }
    }
  }
  return { automation: automationForClient(automation, context) }
}

export async function updateAutomationWithLimitGovernance(input: {
  context: RpcContext
  caller: string | undefined
  id: string
  updates: AutomationUpdateInput
  expectedOwner?: AutomationOwnerPrecondition
  destination?: AutomationDestination
  expectedWorkspaceMode?: 'new_per_run'
  reason?: string
}): Promise<{
  automation?: Automation
  pendingApproval?: true
  proposal?: PelagoGovernanceProposalRecord
}> {
  const {
    context,
    caller,
    id,
    updates,
    expectedOwner,
    destination,
    expectedWorkspaceMode,
    reason
  } = input
  if (!context.plugin) {
    const current = context.runtime.showAutomation(id, expectedOwner)
    const { directUpdates, loosenedLimitUpdates, changes } = splitAutomationLimitUpdates(
      current,
      updates
    )
    if (changes.length > 0) {
      const botCliAuth = getContextBotCliAuth(context)
      const resolvedCaller = resolveCallerBotFromRpc(context, { callerSessionId: caller })
      const isAgentMutation =
        Boolean(resolvedCaller.isAgent && resolvedCaller.callerBot) ||
        botCliAuth?.kind === 'session'
      if (isAgentMutation) {
        if (!resolvedCaller.callerBot) {
          await maybeProposeAutomationLimitLoosening(context, {
            kind: 'update',
            callerSessionId: caller,
            current,
            updates: loosenedLimitUpdates,
            reason
          })
        }
        const hasDirectChanges = Object.keys(directUpdates).length > 0
        const afterDirect = hasDirectChanges
          ? await context.runtime.updateAutomation(id, directUpdates, {
              expectedOwner,
              destination,
              expectedWorkspaceMode
            })
          : current
        if (hasDirectChanges) {
          recordAutomationSavedCard(caller, 'updated', afterDirect)
        }
        const pending = await maybeProposeAutomationLimitLoosening(context, {
          kind: 'update',
          callerSessionId: caller,
          current: afterDirect,
          updates: loosenedLimitUpdates,
          reason
        })
        if (pending) {
          return {
            ...(hasDirectChanges ? { automation: automationForClient(afterDirect, context) } : {}),
            pendingApproval: true,
            proposal: pending.proposal
          }
        }
      }
    }
  }
  const automation = await context.runtime.updateAutomation(id, updates, {
    expectedOwner,
    destination,
    expectedWorkspaceMode
  })
  recordAutomationSavedCard(caller, 'updated', automation)
  return { automation: automationForClient(automation, context) }
}

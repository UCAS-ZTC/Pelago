// Splits employee automation create/update mutations so non-limit edits apply immediately
// while loosened limits open a separate limits-only owner approval proposal.
import type {
  Automation,
  AutomationUpdateInput
} from '../../../../../shared/automations/automation-definition'
import type { AutomationMergeSuggestion } from '../../../../../shared/automations/automation-duplicates'
import { splitAutomationLimitUpdates } from '../../../../../shared/automations/automation-limits'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'
import type {
  AutomationDestination,
  AutomationOwnerPrecondition
} from '../../../../../shared/automations/ownership/automation-owner-precondition'
import type { PelagoGovernanceProposalRecord } from '../../../../../shared/ztc-bots/pelago-governance-contract'
import {
  assertTrialPreconditions,
  buildCreateMergeSuggestion,
  buildEditTrialState,
  buildNewTrialState,
  shouldClearTrialOnNormalUpdate
} from '../../../../automations/automation-employee-ops'
import { extractTrialPendingChanges } from '../../../../automations/automation-trial'
import { resolveCallerBotFromRpc } from '../../../../bots/pelago-org/pelago-governance-runtime-auth'
import { recordAutomationSavedCard } from '../../../automation-saved-card'
import type { RuntimeAutomationCreateInput } from '../../../integrations/automations/runtime-automation-run-context'
import { InvalidArgumentError, type RpcContext } from '../../core'
import { automationForClient } from '../../google-rules-for-client'
import { getContextBotCliAuth } from '../../server/bot-cli-auth-tokens'
import { maybeProposeAutomationLimitLoosening } from './automation-limit-governance'

export async function createAutomationWithLimitGovernance(input: {
  context: RpcContext
  caller: string | undefined
  createInput: RuntimeAutomationCreateInput
  trial?: boolean
  reason?: string
}): Promise<{
  automation: Automation
  trialRun?: AutomationRun
  mergeSuggestion?: AutomationMergeSuggestion
  pendingApproval?: true
  proposal?: PelagoGovernanceProposalRecord
}> {
  const { context, caller, createInput, trial, reason } = input
  const { plugin } = context
  const botCliAuth = getContextBotCliAuth(context)
  const resolvedCaller = !plugin
    ? resolveCallerBotFromRpc(context, { callerSessionId: caller })
    : null
  const wantsOverlapOffAsAgent =
    !plugin &&
    createInput.preventOverlap === false &&
    (Boolean(resolvedCaller?.isAgent && resolvedCaller.callerBot) || botCliAuth !== null)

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

  const baseInput = wantsOverlapOffAsAgent
    ? { ...createInput, preventOverlap: true }
    : createInput
  const effectiveInput: RuntimeAutomationCreateInput = trial
    ? {
        ...baseInput,
        enabled: false,
        trial: buildNewTrialState(caller)
      }
    : baseInput
  if (trial) {
    try {
      assertTrialPreconditions(context.runtime, effectiveInput)
    } catch (error) {
      throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
    }
  }
  const created = plugin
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
  recordAutomationSavedCard(caller, 'created', created)
  let automation = created
  let trialRun: AutomationRun | undefined
  if (trial) {
    trialRun = await context.runtime.runAutomationTrial(created.id, undefined, { trialKind: 'new' })
    automation = context.runtime.showAutomation(created.id)
  }
  const mergeSuggestion = buildCreateMergeSuggestion(context.runtime, automation)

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
        ...(trialRun ? { trialRun } : {}),
        ...(mergeSuggestion ? { mergeSuggestion } : {}),
        pendingApproval: true,
        proposal: pending.proposal
      }
    }
  }
  return {
    automation: automationForClient(automation, context),
    ...(trialRun ? { trialRun } : {}),
    ...(mergeSuggestion ? { mergeSuggestion } : {})
  }
}

export async function updateAutomationWithLimitGovernance(input: {
  context: RpcContext
  caller: string | undefined
  id: string
  updates: AutomationUpdateInput & { repo?: string; workspace?: string }
  expectedOwner?: AutomationOwnerPrecondition
  destination?: AutomationDestination
  expectedWorkspaceMode?: 'new_per_run'
  trial?: boolean
  reason?: string
}): Promise<{
  automation?: Automation
  trialRun?: AutomationRun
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
    trial,
    reason
  } = input
  const current = context.runtime.showAutomation(id, expectedOwner)
  let effectiveUpdates: AutomationUpdateInput & { repo?: string; workspace?: string } = updates
  let pendingProposal: PelagoGovernanceProposalRecord | undefined

  if (!context.plugin) {
    const { directUpdates, loosenedLimitUpdates, changes } = splitAutomationLimitUpdates(
      current,
      updates
    )
    if (changes.length > 0) {
      const botCliAuth = getContextBotCliAuth(context)
      const resolvedCaller = resolveCallerBotFromRpc(context, { callerSessionId: caller })
      const isAgentMutation =
        Boolean(resolvedCaller.isAgent && resolvedCaller.callerBot) || botCliAuth !== null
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
        effectiveUpdates = directUpdates
        const pending = await maybeProposeAutomationLimitLoosening(context, {
          kind: 'update',
          callerSessionId: caller,
          current,
          updates: loosenedLimitUpdates,
          reason
        })
        if (pending) {
          pendingProposal = pending.proposal
        }
      }
    }
  }

  if (trial) {
    const pendingChanges = extractTrialPendingChanges(effectiveUpdates)
    try {
      assertTrialPreconditions(context.runtime, { ...current, ...pendingChanges })
    } catch (error) {
      throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
    }
    if (current.enabled) {
      await context.runtime.updateAutomation(
        id,
        { trial: buildEditTrialState(pendingChanges, caller) },
        { expectedOwner, destination, expectedWorkspaceMode }
      )
      const trialRun = await context.runtime.runAutomationTrial(id, expectedOwner, {
        trialKind: 'edit'
      })
      const automation = context.runtime.showAutomation(id, expectedOwner)
      return {
        automation: automationForClient(automation, context),
        trialRun,
        ...(pendingProposal ? { pendingApproval: true, proposal: pendingProposal } : {})
      }
    }
    await context.runtime.updateAutomation(
      id,
      {
        ...effectiveUpdates,
        enabled: false,
        trial: buildNewTrialState(caller, current.trial?.createdAt)
      },
      { expectedOwner, destination, expectedWorkspaceMode }
    )
    const trialRun = await context.runtime.runAutomationTrial(id, expectedOwner, {
      trialKind: 'new'
    })
    const automation = context.runtime.showAutomation(id, expectedOwner)
    return {
      automation: automationForClient(automation, context),
      trialRun,
      ...(pendingProposal ? { pendingApproval: true, proposal: pendingProposal } : {})
    }
  }

  const finalUpdates: AutomationUpdateInput = {
    ...effectiveUpdates,
    ...(shouldClearTrialOnNormalUpdate(current, effectiveUpdates) ? { trial: null } : {})
  }
  const hasDirectChanges = Object.keys(finalUpdates).length > 0
  const automation = hasDirectChanges
    ? await context.runtime.updateAutomation(id, finalUpdates, {
        expectedOwner,
        destination,
        expectedWorkspaceMode
      })
    : current
  if (hasDirectChanges) {
    recordAutomationSavedCard(caller, 'updated', automation)
  }
  if (pendingProposal) {
    return {
      ...(hasDirectChanges ? { automation: automationForClient(automation, context) } : {}),
      pendingApproval: true,
      proposal: pendingProposal
    }
  }
  return { automation: automationForClient(automation, context) }
}

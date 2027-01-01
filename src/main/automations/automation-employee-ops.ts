// Shared host execution for employee automation create, edit, and trial activation across engines.
import type {
  Automation,
  AutomationUpdateInput
} from '../../shared/automations/automation-definition'
import type { AutomationBotTarget } from '../../shared/automation-bot-target'
import type { AutomationMergeSuggestion } from '../../shared/automations/automation-duplicates'
import { splitAutomationLimitUpdates } from '../../shared/automations/automation-limits'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { Bot } from '../../shared/bot-types'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import { isRunningScheduledTask } from '../bots/pelago-org/pelago-unattended-work'
import { recordAutomationSavedCard } from '../runtime/automation-saved-card'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { targetInCallerChat } from '../runtime/rpc/methods/automations/runs-in-caller-chat'
import {
  assertTrialPreconditions,
  buildCreateMergeSuggestion,
  buildEditTrialState,
  buildNewTrialState,
  parseEmployeeScheduleArgs,
  shouldClearTrialOnNormalUpdate,
  type EmployeeAutomationScheduleInput
} from './automation-employee-schedule'
import { acceptAutomationTrial, extractTrialPendingChanges } from './automation-trial'

export {
  assertTrialPreconditions,
  buildCreateMergeSuggestion,
  buildEditTrialState,
  buildNewTrialState,
  parseEmployeeScheduleArgs,
  shouldClearTrialOnNormalUpdate,
  type EmployeeAutomationScheduleInput
}

export type EmployeeAutomationCreateInput = EmployeeAutomationScheduleInput & {
  name: string
  prompt: string
  timezone?: string
  trial?: boolean
  runsIn?: 'new' | 'chat'
  resultsTo?: 'chat' | 'none'
  maxRunCostUsd?: number
  maxDailyCostUsd?: number
  maxRunDurationMinutes?: number
  preventOverlap?: boolean
  reason?: string
}

export type EmployeeAutomationEditInput = EmployeeAutomationScheduleInput & {
  id: string
  name?: string
  prompt?: string
  timezone?: string
  enabled?: boolean
  trial?: boolean
  maxRunCostUsd?: number | null
  maxDailyCostUsd?: number | null
  maxRunDurationMinutes?: number | null
  preventOverlap?: boolean
  reason?: string
}

export async function runEmployeeAutomationCreate(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  input: EmployeeAutomationCreateInput
): Promise<{
  automation: Automation
  trialRun?: AutomationRun
  mergeSuggestion?: AutomationMergeSuggestion
  pendingApproval?: true
  proposal?: PelagoGovernanceProposalRecord
}> {
  const schedule = parseEmployeeScheduleArgs(input, { required: true })!
  if (!schedule.once && isRunningScheduledTask(runtime, sessionId)) {
    throw new Error(
      'This chat is running a scheduled task now, so it cannot add another repeating one. Do what the task asks; if a further schedule is needed, say so in your answer.'
    )
  }
  const target: AutomationBotTarget = {
    botId: bot.id,
    runsIn: input.runsIn ?? 'new',
    resultsTo: input.resultsTo ?? 'chat'
  }
  // A reminder comes back to the chat that made it, as by the command, and so ends with the task of that chat.
  const createBase = {
    name: input.name,
    prompt: input.prompt,
    agentId: bot.agent,
    bot: schedule.once
      ? await targetInCallerChat(runtime, sessionId, target, true).catch(() => target)
      : target,
    workspaceMode: 'existing' as const,
    rrule: schedule.rrule,
    dtstart: schedule.dtstart,
    ...(schedule.once ? { once: schedule.once } : {}),
    ...(input.timezone ? { timezone: input.timezone, timezoneExplicit: true } : {}),
    ...(input.maxRunCostUsd !== undefined ? { maxRunCostUsd: input.maxRunCostUsd } : {}),
    ...(input.maxDailyCostUsd !== undefined ? { maxDailyCostUsd: input.maxDailyCostUsd } : {}),
    ...(input.maxRunDurationMinutes !== undefined
      ? { maxRunDurationMinutes: input.maxRunDurationMinutes }
      : {}),
    preventOverlap: input.preventOverlap === false ? true : input.preventOverlap,
    enabled: !input.trial,
    ...(input.trial ? { trial: buildNewTrialState(sessionId) } : {})
  }
  if (input.trial) {
    assertTrialPreconditions(runtime, createBase)
  }
  const created = await runtime.createAutomation(createBase)
  recordAutomationSavedCard(sessionId, 'created', created)
  let automation = created
  let trialRun: AutomationRun | undefined
  if (input.trial) {
    trialRun = await runtime.runAutomationTrial(created.id, undefined, { trialKind: 'new' })
    automation = runtime.showAutomation(created.id)
  }
  const mergeSuggestion = buildCreateMergeSuggestion(runtime, automation)
  if (input.preventOverlap === false) {
    const proposal = await runtime.pelagoOrg.createProposal({
      actorBotId: bot.id,
      actorBotName: bot.name,
      action: 'automation.limits.update',
      targetId: automation.id,
      summary: automation.name,
      reason: input.reason?.trim() || null,
      payloadJson: JSON.stringify({
        kind: 'automation_limits',
        operation: 'create',
        automationId: automation.id,
        automationName: automation.name,
        limitUpdates: { preventOverlap: false },
        expectedLimits: {
          maxRunCostUsd: automation.maxRunCostUsd ?? null,
          maxDailyCostUsd: automation.maxDailyCostUsd ?? null,
          maxRunDurationMinutes: automation.maxRunDurationMinutes ?? null,
          preventOverlap: true
        },
        changes: [{ field: 'preventOverlap', before: true, after: false }],
        loosenedFields: ['preventOverlap']
      })
    })
    return {
      automation,
      ...(trialRun ? { trialRun } : {}),
      ...(mergeSuggestion ? { mergeSuggestion } : {}),
      pendingApproval: true,
      proposal
    }
  }
  return {
    automation,
    ...(trialRun ? { trialRun } : {}),
    ...(mergeSuggestion ? { mergeSuggestion } : {})
  }
}

export async function runEmployeeAutomationEdit(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  input: EmployeeAutomationEditInput
): Promise<{
  automation: Automation
  trialRun?: AutomationRun
  pendingApproval?: true
  proposal?: PelagoGovernanceProposalRecord
}> {
  const current = runtime.showAutomation(input.id)
  if (current.bot?.botId !== bot.id) {
    throw new Error('An employee can only edit its own automations.')
  }
  const schedule = parseEmployeeScheduleArgs(input, { required: false })
  const rawUpdates: AutomationUpdateInput = {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.prompt !== undefined ? { prompt: input.prompt } : {}),
    ...(input.timezone !== undefined ? { timezone: input.timezone, timezoneExplicit: true } : {}),
    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
    ...(input.maxRunCostUsd !== undefined ? { maxRunCostUsd: input.maxRunCostUsd } : {}),
    ...(input.maxDailyCostUsd !== undefined ? { maxDailyCostUsd: input.maxDailyCostUsd } : {}),
    ...(input.maxRunDurationMinutes !== undefined
      ? { maxRunDurationMinutes: input.maxRunDurationMinutes }
      : {}),
    ...(input.preventOverlap !== undefined ? { preventOverlap: input.preventOverlap } : {}),
    ...(schedule ? { rrule: schedule.rrule, dtstart: schedule.dtstart } : {})
  }
  const { directUpdates, loosenedLimitUpdates, changes } = splitAutomationLimitUpdates(
    current,
    rawUpdates
  )
  let proposal: PelagoGovernanceProposalRecord | undefined
  if (changes.length > 0) {
    proposal = await runtime.pelagoOrg.createProposal({
      actorBotId: bot.id,
      actorBotName: bot.name,
      action: 'automation.limits.update',
      targetId: current.id,
      summary: current.name,
      reason: input.reason?.trim() || null,
      payloadJson: JSON.stringify({
        kind: 'automation_limits',
        operation: 'update',
        automationId: current.id,
        automationName: current.name,
        limitUpdates: loosenedLimitUpdates,
        expectedLimits: {
          maxRunCostUsd: current.maxRunCostUsd ?? null,
          maxDailyCostUsd: current.maxDailyCostUsd ?? null,
          maxRunDurationMinutes: current.maxRunDurationMinutes ?? null,
          preventOverlap: current.preventOverlap !== false
        },
        changes,
        loosenedFields: changes.map((c) => c.field)
      })
    })
  }
  if (input.trial) {
    const pendingChanges = extractTrialPendingChanges(directUpdates)
    assertTrialPreconditions(runtime, { ...current, ...pendingChanges })
    if (current.enabled) {
      await runtime.updateAutomation(current.id, {
        trial: buildEditTrialState(pendingChanges, sessionId)
      })
      const trialRun = await runtime.runAutomationTrial(current.id, undefined, { trialKind: 'edit' })
      const automation = runtime.showAutomation(current.id)
      return { automation, trialRun, ...(proposal ? { pendingApproval: true, proposal } : {}) }
    }
    await runtime.updateAutomation(current.id, {
      ...directUpdates,
      enabled: false,
      trial: buildNewTrialState(sessionId, current.trial?.createdAt)
    })
    const trialRun = await runtime.runAutomationTrial(current.id, undefined, { trialKind: 'new' })
    const automation = runtime.showAutomation(current.id)
    return { automation, trialRun, ...(proposal ? { pendingApproval: true, proposal } : {}) }
  }
  const finalUpdates: AutomationUpdateInput = {
    ...directUpdates,
    ...(shouldClearTrialOnNormalUpdate(current, directUpdates) ? { trial: null } : {})
  }
  const automation =
    Object.keys(finalUpdates).length > 0
      ? await runtime.updateAutomation(current.id, finalUpdates)
      : current
  if (Object.keys(finalUpdates).length > 0) {
    recordAutomationSavedCard(sessionId, 'updated', automation)
  }
  return { automation, ...(proposal ? { pendingApproval: true, proposal } : {}) }
}

export async function runEmployeeAutomationTrialAccept(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  id: string
): Promise<{ automation: Automation }> {
  const automation = await acceptAutomationTrial(runtime, {
    id,
    by: { kind: 'employee', bot, sessionId }
  })
  return { automation }
}

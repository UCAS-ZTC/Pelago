import { automationCanonicalLaunchSetup } from '../../../../../shared/automations/launch/automation-canonical-launch-setup'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import { hasAutomationSchedule } from '../../../../../shared/automation-event-triggers'
import { translate } from '@/i18n/i18n'
import { getAutomationRunRepoId } from '../../../../../shared/automations/history/automation-run-identity'
import {
  isMultiAutomationSchedule,
  splitAutomationScheduleRules
} from '../../../../../shared/automations/scheduling/automation-schedule-multi'
import {
  isRunnableAutomationSchedule,
  isValidAutomationSchedule,
  tryParseAutomationRrule
} from '../../../../../shared/automations/scheduling/automation-schedule-parsing'
import { describeAutomationSchedule } from '../../../../../shared/automations/scheduling/automation-schedules'
import type { AutomationDraft, AutomationScheduleEntryDraft } from './AutomationEditorDialog'
import { AUTOMATION_DEFAULT_TIME, formatTimeInput } from './automation-draft-model'
import { buildAutomationLimitsDraft } from './automation-limits-draft'
import { getAutomationSetupDecisionDraftValue } from './automation-setup-decision'

function scheduleRuleToEntryDraft(rule: string): AutomationScheduleEntryDraft {
  const parsed = tryParseAutomationRrule(rule)
  if (parsed) {
    return {
      preset: parsed.preset,
      time: formatTimeInput(parsed.hour, parsed.minute),
      dayOfWeek: String(parsed.dayOfWeek),
      customSchedule: ''
    }
  }
  const descriptor = describeAutomationSchedule(rule)
  if (descriptor.kind === 'daily' || descriptor.kind === 'weekdays') {
    return {
      preset: descriptor.kind,
      time: formatTimeInput(descriptor.hour, descriptor.minute),
      dayOfWeek: '1',
      customSchedule: ''
    }
  }
  if (descriptor.kind === 'weekly') {
    return {
      preset: 'weekly',
      time: formatTimeInput(descriptor.hour, descriptor.minute),
      dayOfWeek: String(descriptor.dayOfWeek),
      customSchedule: ''
    }
  }
  if (descriptor.kind === 'hourly') {
    return {
      preset: 'hourly',
      time: formatTimeInput(0, descriptor.minute),
      dayOfWeek: '1',
      customSchedule: ''
    }
  }
  return {
    preset: 'custom',
    time: AUTOMATION_DEFAULT_TIME,
    dayOfWeek: '1',
    customSchedule: rule
  }
}

export function buildAutomationEditDraft(rawAutomation: Automation): AutomationDraft {
  // When editing a task with a staged edit-trial, prefill the staged changes so "Edit" refines them.
  const automation: Automation =
    rawAutomation.trial?.kind === 'edit' && rawAutomation.trial.pendingChanges
      ? { ...rawAutomation, ...rawAutomation.trial.pendingChanges }
      : rawAutomation
  const setup = automationCanonicalLaunchSetup(automation)
  // An events-only automation's sentinel schedule is no cadence: picking one starts from a new one's.
  const scheduled = hasAutomationSchedule(automation)
  const isMulti = scheduled && isMultiAutomationSchedule(automation.rrule)
  const multiEntries = isMulti
    ? splitAutomationScheduleRules(automation.rrule).map(scheduleRuleToEntryDraft)
    : []
  const primaryMulti = multiEntries[0]
  const schedule = scheduled && !isMulti ? tryParseAutomationRrule(automation.rrule) : null
  const hasCustomSchedule =
    scheduled && !isMulti && !schedule && isRunnableAutomationSchedule(automation.rrule)
  return {
    name: automation.name,
    prompt: automation.prompt,
    agentId: automation.agentId,
    surface: automation.launchSetup?.surface ?? automation.surface ?? 'terminal',
    extraAgentArgs: setup.extraAgentArgs ?? '',
    ...(setup.launchPreferences !== undefined
      ? { launchPreferences: setup.launchPreferences }
      : {}),
    ...(setup.agentArgs !== undefined ? { agentArgs: setup.agentArgs } : {}),
    bot: automation.bot ?? null,
    projectId: getAutomationRunRepoId(automation),
    workspaceMode: automation.workspaceMode,
    workspaceId: automation.workspaceId ?? '',
    baseBranch: automation.baseBranch ?? '',
    setupDecision: getAutomationSetupDecisionDraftValue({
      workspaceMode: automation.workspaceMode,
      persistedSetupDecision: automation.setupDecision
    }),
    reuseSession: automation.workspaceMode === 'existing' && automation.reuseSession,
    precheckCommand: automation.precheck?.command ?? '',
    precheckTimeoutSeconds: String(automation.precheck?.timeoutSeconds ?? 60),
    preset: primaryMulti?.preset ?? schedule?.preset ?? (hasCustomSchedule ? 'custom' : 'weekdays'),
    time:
      primaryMulti?.time ??
      (schedule ? formatTimeInput(schedule.hour, schedule.minute) : AUTOMATION_DEFAULT_TIME),
    dayOfWeek: primaryMulti?.dayOfWeek ?? String(schedule?.dayOfWeek ?? 1),
    customSchedule: primaryMulti?.customSchedule ?? (hasCustomSchedule ? automation.rrule : ''),
    extraScheduleEntries: multiEntries.slice(1),
    savedSchedule: scheduled ? automation.rrule : null,
    missedRunGraceMinutes: String(automation.missedRunGraceMinutes),
    ...(automation.bot
      ? {
          savedBotAutomation: {
            name: automation.name,
            botId: automation.bot.botId,
            on: automation.on ?? []
          }
        }
      : {}),
    eventsOnly: !scheduled,
    ...buildAutomationLimitsDraft(automation),
    // Why: a preset with a dropped part (e.g. INTERVAL=2) opens as the cadence that runs, but still warns (#45519).
    scheduleWarning:
      !scheduled ||
      isMulti ||
      hasCustomSchedule ||
      (schedule && isValidAutomationSchedule(automation.rrule))
        ? null
        : translate(
            'auto.components.automations.editDraft.unsupportedSchedule',
            'This automation has an unsupported saved schedule. Pick a supported schedule before saving changes.'
          )
  }
}

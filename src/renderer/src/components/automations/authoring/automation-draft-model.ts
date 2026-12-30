import { buildAutomationRrule } from '../../../../../shared/automations/scheduling/automation-schedule-occurrences'
import { combineAutomationSchedules } from '../../../../../shared/automations/scheduling/automation-schedule-multi'
import { isValidAutomationSchedule } from '../../../../../shared/automations/scheduling/automation-schedule-parsing'
import { automationLaunchInputs } from '../../../../../shared/automations/launch/automation-launch-choices'
import { getAgentCatalog } from '@/lib/agent-catalog/agent-catalog'
import type { AutomationPrecheck } from '../../../../../shared/automations/automation-definition'
import type { Worktree } from '../../../../../shared/worktree/types'
import {
  hasExtraAgentArgs,
  parseExtraAgentArgs
} from '../../../../../shared/agent-launch/startup/automation-extra-agent-args'
import type { AutomationDraft, AutomationScheduleEntryDraft } from './AutomationEditorDialog'
import { extraAgentArgsErrorText } from './automation-extra-agent-args-error-copy'

export const AUTOMATION_DEFAULT_TIME = '09:00'

export function getDefaultWorktree(worktrees: readonly Worktree[]): Worktree | null {
  return worktrees.find((worktree) => worktree.isMainWorktree) ?? worktrees[0] ?? null
}

export function formatTimeInput(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

export function parseDraftTime(time: string): { hour: number; minute: number } {
  const [rawHour, rawMinute] = time.split(':').map((part) => Number(part))
  return {
    hour: Number.isInteger(rawHour) && rawHour >= 0 && rawHour <= 23 ? rawHour : 9,
    minute: Number.isInteger(rawMinute) && rawMinute >= 0 && rawMinute <= 59 ? rawMinute : 0
  }
}

export function buildDraftPrecheck(draft: AutomationDraft): AutomationPrecheck | null {
  const command = draft.precheckCommand.trim()
  if (!command) {
    return null
  }
  const rawTimeout = Number(draft.precheckTimeoutSeconds)
  return {
    command,
    timeoutSeconds: Number.isFinite(rawTimeout) ? rawTimeout : 60
  }
}

function buildScheduleEntryRule(entry: AutomationScheduleEntryDraft): string {
  if (entry.preset === 'custom') {
    return entry.customSchedule.trim()
  }
  const { hour, minute } = parseDraftTime(entry.time)
  return buildAutomationRrule({
    preset: entry.preset,
    hour,
    minute,
    dayOfWeek: Number(entry.dayOfWeek)
  })
}

export function hasInvalidExtraScheduleEntry(
  draft: Pick<AutomationDraft, 'extraScheduleEntries'>
): boolean {
  return (draft.extraScheduleEntries ?? []).some(
    (entry) =>
      entry.preset === 'custom' &&
      (!entry.customSchedule.trim() || !isValidAutomationSchedule(entry.customSchedule.trim()))
  )
}

/** The schedule fields every save sends, in this computer's time zone. */
export function buildDraftSchedule(
  draft: Pick<
    AutomationDraft,
    'preset' | 'customSchedule' | 'dayOfWeek' | 'missedRunGraceMinutes' | 'extraScheduleEntries'
  >,
  time: { hour: number; minute: number }
): { timezone: string; rrule: string; missedRunGraceMinutes: number } {
  const rawGrace = Number(draft.missedRunGraceMinutes)
  const primaryRule =
    draft.preset === 'custom'
      ? draft.customSchedule.trim()
      : buildAutomationRrule({
          preset: draft.preset,
          hour: time.hour,
          minute: time.minute,
          dayOfWeek: Number(draft.dayOfWeek)
        })
  const extras = draft.extraScheduleEntries ?? []
  const rrule =
    extras.length > 0
      ? combineAutomationSchedules([primaryRule, ...extras.map(buildScheduleEntryRule)])
      : primaryRule
  return {
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    rrule,
    missedRunGraceMinutes: Number.isFinite(rawGrace) ? Math.max(0, rawGrace) : 720
  }
}

export function getAgentLabel(agentId: string): string {
  return getAgentCatalog().find((agent) => agent.id === agentId)?.label ?? agentId
}

/** The field's error, or null when the draft's extras can be saved. */
export function getDraftExtraAgentArgsError(
  draft: Pick<AutomationDraft, 'agentId' | 'extraAgentArgs' | 'surface'>
): string | null {
  if (draft.surface === 'chat' || !hasExtraAgentArgs(draft.extraAgentArgs)) {
    return null
  }
  const parsed = parseExtraAgentArgs({
    agent: draft.agentId,
    extraAgentArgs: draft.extraAgentArgs
  })
  return parsed.ok ? null : extraAgentArgsErrorText(parsed)
}

/** Reuse can't carry extras; the field offers a switch instead of flipping it silently. */
export function draftExtraAgentArgsNeedFreshSession(
  draft: Pick<
    AutomationDraft,
    | 'agentId'
    | 'extraAgentArgs'
    | 'reuseSession'
    | 'workspaceMode'
    | 'surface'
    | 'launchPreferences'
    | 'agentArgs'
  >
): boolean {
  const views = automationLaunchInputs(draft.agentId, draft)
  const choices = draft.surface === 'chat' ? views.chatSessionOptions : views.sessionOptions
  const consumed =
    Object.keys(choices ?? {}).length > 0 ||
    (draft.surface !== 'chat' &&
      (draft.agentArgs !== undefined || hasExtraAgentArgs(draft.extraAgentArgs)))
  return consumed && draft.workspaceMode === 'existing' && draft.reuseSession
}

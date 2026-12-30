// Canonical comparison keys for duplicate merge compatibility and 30-day persisted merge-undo checks.
import {
  AUTOMATION_MERGE_UNDO_WINDOW_MS,
  type Automation,
  type AutomationBotResultsTo
} from './automation-definition'
import { canonicalAutomationSchedule } from './scheduling/automation-schedule-canonical-form'

export type AutomationPostMergeEditedField =
  | 'name'
  | 'prompt'
  | 'schedule'
  | 'limits'
  | 'timezone'
  | 'resultsTo'
  | 'enabled'
  | 'other'

function stableJson(value: unknown): string {
  if (value === null || value === undefined) {
    return 'null'
  }
  if (typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(',')}]`
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`
}

export function canonicalResultsToKey(resultsTo: AutomationBotResultsTo | undefined): string {
  const effective = resultsTo ?? 'chat'
  if (typeof effective === 'string') {
    return `kind:${effective}`
  }
  if ('channel' in effective) {
    return `channel:${effective.channel.trim()}`
  }
  return `linear:${effective.linearIssue.trim().toUpperCase()}`
}

export function canonicalCostLimitsKey(
  automation: Pick<
    Automation,
    'maxRunCostUsd' | 'maxDailyCostUsd' | 'maxRunDurationMinutes' | 'preventOverlap'
  >
): string {
  const runCap =
    typeof automation.maxRunCostUsd === 'number' && automation.maxRunCostUsd > 0
      ? automation.maxRunCostUsd
      : null
  const dailyCap =
    typeof automation.maxDailyCostUsd === 'number' && automation.maxDailyCostUsd > 0
      ? automation.maxDailyCostUsd
      : null
  const durCap =
    typeof automation.maxRunDurationMinutes === 'number' && automation.maxRunDurationMinutes > 0
      ? automation.maxRunDurationMinutes
      : null
  const overlap = automation.preventOverlap !== false
  return `${runCap ?? 'none'}:${dailyCap ?? 'none'}:${durCap ?? 'none'}:${overlap}`
}

export function canonicalTimezoneKey(automation: Pick<Automation, 'timezone'>): string {
  return (automation.timezone ?? '').trim()
}

export function canonicalChatTargetKey(
  automation: Pick<Automation, 'bot' | 'reuseSession'>
): string {
  const bot = automation.bot
  return [
    bot?.runsIn ?? 'new',
    bot?.chat?.sessionId?.trim() ?? '',
    bot?.chat?.homeIfGone ? '1' : '0',
    bot?.letBotReact ? '1' : '0',
    automation.reuseSession ? '1' : '0'
  ].join('\u0000')
}

export function canonicalAgentOrModelKey(
  automation: Pick<
    Automation,
    'agentId' | 'surface' | 'launchPreferences' | 'extraAgentArgs' | 'agentArgs' | 'bot'
  >
): string {
  return [
    automation.agentId,
    automation.surface ?? '',
    stableJson(automation.launchPreferences ?? null),
    stableJson(automation.bot?.agentSetup ?? null),
    (automation.extraAgentArgs ?? '').trim(),
    (automation.agentArgs ?? '').trim()
  ].join('\u0000')
}

export function canonicalProjectOrWorkspaceKey(
  automation: Pick<
    Automation,
    | 'projectId'
    | 'runContext'
    | 'workspaceMode'
    | 'workspaceId'
    | 'baseBranch'
    | 'setupDecision'
    | 'executionTargetType'
    | 'executionTargetId'
  >
): string {
  const ctx = automation.runContext
    ? [
        automation.runContext.projectId,
        automation.runContext.hostId,
        automation.runContext.projectHostSetupId,
        automation.runContext.repoId,
        automation.runContext.path
      ].join(':')
    : ''
  return [
    automation.projectId ?? '',
    ctx,
    automation.workspaceMode,
    automation.workspaceId ?? '',
    automation.baseBranch ?? '',
    automation.setupDecision ?? '',
    automation.executionTargetType,
    automation.executionTargetId
  ].join('\u0000')
}

export function canonicalPrecheckKey(automation: Pick<Automation, 'precheck'>): string {
  if (!automation.precheck) {
    return 'none'
  }
  return `${automation.precheck.command.trim()}\u0000${automation.precheck.timeoutSeconds}`
}

export function stripMergeHistory(automation: Automation): Omit<Automation, 'mergeHistory'> {
  const clone = structuredClone(automation)
  delete clone.mergeHistory
  return clone
}

export function isAutomationMergeUndoAvailable(
  automation: Pick<Automation, 'mergeHistory'> | null | undefined,
  now = Date.now()
): boolean {
  const history = automation?.mergeHistory
  return Boolean(history && now <= history.expiresAt)
}

const DAY_MS = 24 * 60 * 60 * 1000

export function automationMergeUndoDaysLeft(
  automation: Pick<Automation, 'mergeHistory'> | null | undefined,
  now = Date.now()
): number {
  const history = automation?.mergeHistory
  if (!history || now > history.expiresAt) {
    return 0
  }
  // The clock of a page ticks once a minute, so right after a merge it is a little behind: never more than the window.
  const left = Math.min(AUTOMATION_MERGE_UNDO_WINDOW_MS, history.expiresAt - now)
  return Math.max(1, Math.ceil(left / DAY_MS))
}

/**
 * Compares the current merged task against its post-merge baseline so undo can warn the owner
 * explicitly about every edit made after the merge that would be lost.
 */
export function describePostMergeEdits(automation: Automation): AutomationPostMergeEditedField[] {
  const history = automation.mergeHistory
  if (!history) {
    return []
  }
  const prev = history.previousPrimary
  const edits: AutomationPostMergeEditedField[] = []
  if (automation.name.trim() !== prev.name.trim()) {
    edits.push('name')
  }
  if (automation.prompt !== prev.prompt) {
    edits.push('prompt')
  }
  if (
    canonicalAutomationSchedule(automation.rrule) !==
    canonicalAutomationSchedule(history.mergedRrule)
  ) {
    edits.push('schedule')
  }
  if (canonicalCostLimitsKey(automation) !== canonicalCostLimitsKey(prev)) {
    edits.push('limits')
  }
  if (canonicalTimezoneKey(automation) !== canonicalTimezoneKey(prev)) {
    edits.push('timezone')
  }
  if (canonicalResultsToKey(automation.bot?.resultsTo) !== canonicalResultsToKey(prev.bot?.resultsTo)) {
    edits.push('resultsTo')
  }
  if (Boolean(automation.enabled) !== Boolean(prev.enabled)) {
    edits.push('enabled')
  }
  if (
    canonicalChatTargetKey(automation) !== canonicalChatTargetKey(prev) ||
    canonicalAgentOrModelKey(automation) !== canonicalAgentOrModelKey(prev) ||
    canonicalProjectOrWorkspaceKey(automation) !== canonicalProjectOrWorkspaceKey(prev) ||
    canonicalPrecheckKey(automation) !== canonicalPrecheckKey(prev) ||
    automation.missedRunGraceMinutes !== prev.missedRunGraceMinutes ||
    Boolean(automation.trial)
  ) {
    edits.push('other')
  }
  return edits
}

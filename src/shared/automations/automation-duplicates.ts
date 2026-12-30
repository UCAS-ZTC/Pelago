// Detects duplicate scheduled automations (same employee, same instructions, different times)
// for both create-time merge suggestions and list-level "Merge into one" grouping.
import type { Automation, AutomationBotResultsTo } from './automation-definition'
import { hasAutomationSchedule } from '../automation-event-triggers'
import { canonicalAutomationSchedule } from './scheduling/automation-schedule-canonical-form'
import {
  combineAutomationSchedules,
  MAX_AUTOMATION_SCHEDULE_RULES,
  normalizeRuleToCanonicalCron,
  splitAutomationScheduleRules
} from './scheduling/automation-schedule-multi'

export type AutomationMergeConflictReason =
  | 'cost_limits_differ'
  | 'results_to_differ'
  | 'enabled_differ'
  | 'too_many_times'
  | 'pending_trial'

export type AutomationDuplicateGroup = {
  key: string
  botId: string
  prompt: string
  /** Ordered oldest-first; automations[0] is the kept primary task when merged. */
  automations: readonly Automation[]
  combinedRrule: string | null
  combinedRuleCount: number
  canMerge: boolean
  conflictReasons: readonly AutomationMergeConflictReason[]
}

export type AutomationMergeSuggestion = {
  existingAutomationId: string
  existingAutomationName: string
  existingRrule: string
  combinedRrule: string | null
  message: string
}

/** Normalizes instructions so trivial whitespace/newline differences still match duplicate copies. */
export function normalizeAutomationPromptForDuplicate(prompt: string): string {
  return prompt.trim().replace(/\s+/g, ' ')
}

function canonicalResultsToKey(resultsTo: AutomationBotResultsTo | undefined): string {
  const effective = resultsTo ?? 'chat'
  if (typeof effective === 'string') {
    return `kind:${effective}`
  }
  if ('channel' in effective) {
    return `channel:${effective.channel.trim()}`
  }
  return `linear:${effective.linearIssue.trim().toUpperCase()}`
}

function canonicalCostLimitsKey(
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

function isMergeCandidateAutomation(automation: Automation): boolean {
  return (
    Boolean(automation.bot?.botId) &&
    !automation.once &&
    !(automation.on && automation.on.length > 0) &&
    hasAutomationSchedule(automation)
  )
}

function collectCombinedRules(automations: readonly Automation[]): {
  uniqueCount: number
  combinedRrule: string | null
  hasDistinctTimes: boolean
} {
  const perTaskCanonical = automations.map((a) => canonicalAutomationSchedule(a.rrule))
  const hasDistinctTimes = new Set(perTaskCanonical).size > 1
  const allParts = automations.flatMap((a) => splitAutomationScheduleRules(a.rrule))
  const normalized = allParts
    .map((part) => normalizeRuleToCanonicalCron(part))
    .filter((cron): cron is string => cron !== null)
  const uniqueCount = new Set(normalized).size
  if (normalized.length !== allParts.length || uniqueCount === 0 || uniqueCount > MAX_AUTOMATION_SCHEDULE_RULES) {
    return { uniqueCount, combinedRrule: null, hasDistinctTimes }
  }
  try {
    return {
      uniqueCount,
      combinedRrule: combineAutomationSchedules(allParts),
      hasDistinctTimes
    }
  } catch {
    return { uniqueCount, combinedRrule: null, hasDistinctTimes }
  }
}

/**
 * Evaluates whether a list of automations (for the same employee and instructions) can be merged
 * into one multi-time automation, returning exact incompatibility reasons when they cannot.
 */
export function evaluateAutomationMergeCompatibility(automations: readonly Automation[]): {
  canMerge: boolean
  conflictReasons: AutomationMergeConflictReason[]
  combinedRrule: string | null
  combinedRuleCount: number
} {
  const conflictReasons: AutomationMergeConflictReason[] = []
  const costKeys = new Set(automations.map(canonicalCostLimitsKey))
  if (costKeys.size > 1) {
    conflictReasons.push('cost_limits_differ')
  }
  const resultsKeys = new Set(automations.map((a) => canonicalResultsToKey(a.bot?.resultsTo)))
  if (resultsKeys.size > 1) {
    conflictReasons.push('results_to_differ')
  }
  const enabledKeys = new Set(automations.map((a) => Boolean(a.enabled)))
  if (enabledKeys.size > 1) {
    conflictReasons.push('enabled_differ')
  }
  if (automations.some((a) => Boolean(a.trial))) {
    conflictReasons.push('pending_trial')
  }
  const combined = collectCombinedRules(automations)
  if (combined.uniqueCount > MAX_AUTOMATION_SCHEDULE_RULES || combined.combinedRrule === null) {
    conflictReasons.push('too_many_times')
  }
  return {
    canMerge: conflictReasons.length === 0 && combined.combinedRrule !== null,
    conflictReasons,
    combinedRrule: combined.combinedRrule,
    combinedRuleCount: combined.uniqueCount
  }
}

/**
 * Finds groups of 2+ recurring scheduled automations belonging to the same employee with the same
 * instructions and differing times.
 */
export function findDuplicateAutomationGroups(
  automations: readonly Automation[]
): AutomationDuplicateGroup[] {
  const buckets = new Map<string, Automation[]>()
  for (const automation of automations) {
    if (!isMergeCandidateAutomation(automation)) {
      continue
    }
    const normPrompt = normalizeAutomationPromptForDuplicate(automation.prompt)
    if (!normPrompt) {
      continue
    }
    const key = `${automation.bot!.botId}\u0000${normPrompt}`
    const list = buckets.get(key)
    if (list) {
      list.push(automation)
    } else {
      buckets.set(key, [automation])
    }
  }
  const groups: AutomationDuplicateGroup[] = []
  for (const [key, list] of buckets) {
    if (list.length < 2) {
      continue
    }
    const ordered = [...list].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    const combined = collectCombinedRules(ordered)
    if (!combined.hasDistinctTimes) {
      continue
    }
    const compat = evaluateAutomationMergeCompatibility(ordered)
    groups.push({
      key,
      botId: ordered[0]!.bot!.botId,
      prompt: ordered[0]!.prompt,
      automations: ordered,
      combinedRrule: compat.combinedRrule,
      combinedRuleCount: compat.combinedRuleCount,
      canMerge: compat.canMerge,
      conflictReasons: compat.conflictReasons
    })
  }
  return groups
}

/**
 * Checks if `created` duplicates an existing scheduled task of the same employee (same instructions,
 * different time) and returns a non-blocking suggestion to merge into the existing task.
 */
export function findMatchingAutomationForMergeSuggestion(
  existingAutomations: readonly Automation[],
  created: Automation
): AutomationMergeSuggestion | null {
  if (!isMergeCandidateAutomation(created)) {
    return null
  }
  const createdPrompt = normalizeAutomationPromptForDuplicate(created.prompt)
  if (!createdPrompt) {
    return null
  }
  const createdSchedule = canonicalAutomationSchedule(created.rrule)
  const matches = existingAutomations
    .filter(
      (candidate) =>
        candidate.id !== created.id &&
        isMergeCandidateAutomation(candidate) &&
        candidate.bot?.botId === created.bot?.botId &&
        normalizeAutomationPromptForDuplicate(candidate.prompt) === createdPrompt &&
        canonicalAutomationSchedule(candidate.rrule) !== createdSchedule
    )
    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.createdAt - b.createdAt)
  const match = matches[0]
  if (!match) {
    return null
  }
  let combinedRrule: string | null = null
  try {
    combinedRrule = combineAutomationSchedules([match.rrule, created.rrule])
  } catch {
    combinedRrule = null
  }
  return {
    existingAutomationId: match.id,
    existingAutomationName: match.name,
    existingRrule: match.rrule,
    combinedRrule,
    message: `Suggestion: this employee already has a scheduled task with the same instructions ("${match.name}", id ${match.id}). Consider adding this time to that task instead of keeping separate copies.`
  }
}

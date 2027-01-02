// Merges employee-reported run outcome & deliverable fields onto persisted AutomationRun records.
import type {
  AutomationDispatchResult,
  AutomationRun
} from '../../../shared/automations/history/automation-run'
import {
  isAutomationRunOutcome,
  type AutomationRunDeliverable
} from '../../../shared/automations/history/automation-run-outcome'
import { parseClaimsMark } from '../../../shared/ztc-bots/pelago-claims-mark'

function normalizeDeliverables(
  list: readonly AutomationRunDeliverable[] | null | undefined
): AutomationRunDeliverable[] | undefined {
  if (!Array.isArray(list) || list.length === 0) {
    return undefined
  }
  const seen = new Set<string>()
  const out: AutomationRunDeliverable[] = []
  for (const item of list) {
    if (!item || typeof item.path !== 'string' || !item.path.trim()) {
      continue
    }
    const path = item.path.trim()
    if (seen.has(path)) {
      continue
    }
    seen.add(path)
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : path
    out.push({ name, path })
    if (out.length >= 20) {
      break
    }
  }
  return out.length > 0 ? out : undefined
}

type OutcomeFields = Pick<
  AutomationRun,
  | 'outcome'
  | 'outcomeSummary'
  | 'outcomeNeeds'
  | 'deliverables'
  | 'outcomeFollowupSent'
  | 'outcomeFromExternalTrigger'
  | 'claimsMark'
>

/** Returns a shallow copy of `current` without outcome fields so explicit `null` clears replace them. */
export function stripAutomationRunOutcomeFields<T extends Partial<OutcomeFields>>(
  current: T
): Omit<T, keyof OutcomeFields> {
  const {
    outcome: _o,
    outcomeSummary: _os,
    outcomeNeeds: _on,
    deliverables: _d,
    outcomeFollowupSent: _of,
    outcomeFromExternalTrigger: _oe,
    claimsMark: _cm,
    ...rest
  } = current
  return rest
}

/** Preserves already-recorded outcome fields across follow-up writes such as usage attribution. */
export function mergeAutomationRunOutcomeFields(
  current: AutomationRun,
  result: AutomationDispatchResult
): OutcomeFields {
  const outcome = Object.hasOwn(result, 'outcome')
    ? isAutomationRunOutcome(result.outcome)
      ? result.outcome
      : undefined
    : current.outcome
  const outcomeSummary = Object.hasOwn(result, 'outcomeSummary')
    ? result.outcomeSummary
      ? result.outcomeSummary.trim().slice(0, 500)
      : null
    : current.outcomeSummary
  const outcomeNeeds = Object.hasOwn(result, 'outcomeNeeds')
    ? result.outcomeNeeds
      ? result.outcomeNeeds.trim().slice(0, 500)
      : null
    : current.outcomeNeeds
  const deliverables = Object.hasOwn(result, 'deliverables')
    ? normalizeDeliverables(result.deliverables)
    : current.deliverables
  const outcomeFollowupSent = result.outcomeFollowupSent ?? current.outcomeFollowupSent
  const outcomeFromExternalTrigger =
    result.outcomeFromExternalTrigger ?? current.outcomeFromExternalTrigger

  const claimsMark = parseClaimsMark(Object.hasOwn(result, 'claimsMark') ? result.claimsMark : current.claimsMark)

  return {
    ...(claimsMark ? { claimsMark } : {}),
    ...(outcome !== undefined ? { outcome } : {}),
    ...(outcomeSummary !== undefined && outcomeSummary !== null ? { outcomeSummary } : {}),
    ...(outcomeNeeds !== undefined && outcomeNeeds !== null ? { outcomeNeeds } : {}),
    ...(deliverables && deliverables.length > 0 ? { deliverables } : {}),
    ...(outcomeFollowupSent ? { outcomeFollowupSent: true as const } : {}),
    ...(outcomeFromExternalTrigger ? { outcomeFromExternalTrigger: true as const } : {})
  }
}

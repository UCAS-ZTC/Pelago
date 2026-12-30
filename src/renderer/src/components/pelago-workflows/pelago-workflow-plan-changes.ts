// What a proposed change does to the workflow in use, for the marks on its card.
import type { Translate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type {
  PelagoWorkflowDraft,
  PelagoWorkflowPlan,
  PelagoWorkflowPlanStep
} from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { ownToolsOfStep } from './pelago-workflow-own-tools'
import { planOfDefinition, storedPlanOf } from './pelago-workflow-plan-of-definition'

export type WorkflowStepChange = 'same' | 'changed' | 'new'

export type WorkflowChanges = {
  /** One for each step of the proposed plan. */
  steps: WorkflowStepChange[]
  /** Titles of the steps that are gone. */
  removed: string[]
  /** The schedule in use now, when it changes; `null` inside means "only by hand". */
  before: { schedule: PelagoWorkflowPlan['schedule'] } | null
}

function facts(step: PelagoWorkflowPlanStep): string {
  const { employeeBotId, task, how, tools, cautions, review, askOwnerAfter } = step
  return JSON.stringify([
    employeeBotId,
    task.trim(),
    how?.trim() ?? '',
    [...tools].toSorted(),
    ownToolsOfStep(step).map((tool) => [
      tool.kind,
      tool.name,
      tool.operations.map((op) => op.name)
    ]),
    cautions,
    review
      ? [review.employeeBotId, review.criteria.trim(), review.maxRounds, review.ifStillFailing]
      : null,
    askOwnerAfter
  ])
}

export function comparePlans(next: PelagoWorkflowPlan, now: PelagoWorkflowPlan): WorkflowChanges {
  const left = now.steps.map((step, index) => ({ step, index }))
  const take = (match: (entry: { step: PelagoWorkflowPlanStep; index: number }) => boolean) => {
    const at = left.findIndex(match)
    return at === -1 ? null : (left.splice(at, 1)[0]?.step ?? null)
  }
  // First by name, so that a step moved or put in between is still found; then by its place.
  const byName = next.steps.map((step) => take((entry) => entry.step.title === step.title))
  const pairs = byName.map(
    (found, index) =>
      found ??
      take(
        (entry) =>
          entry.index === index && !next.steps.some((step) => step.title === entry.step.title)
      )
  )
  return {
    steps: next.steps.map((step, index) => {
      const old = pairs[index]
      return !old
        ? 'new'
        : facts(old) === facts(step) && old.title === step.title
          ? 'same'
          : 'changed'
    }),
    removed: left.map((entry) => entry.step.title),
    before:
      next.schedule?.cron === now.schedule?.cron &&
      (next.schedule?.timezone ?? null) === (now.schedule?.timezone ?? null)
        ? null
        : { schedule: now.schedule }
  }
}

/** Compared like with like: two stored plans, or two plans read from their definitions. */
export function changesOfDraft(
  draft: PelagoWorkflowDraft,
  saved: PelagoPipelineDefinition,
  context: { bots: readonly Bot[]; t: Translate }
): WorkflowChanges {
  const stored = storedPlanOf(saved)
  if (stored) {
    return comparePlans(draft.plan, {
      ...stored,
      schedule: planOfDefinition(saved, context).plan.schedule
    })
  }
  const read = comparePlans(
    planOfDefinition(draft.definition, context).plan,
    planOfDefinition(saved, context).plan
  )
  return read.steps.length === draft.plan.steps.length
    ? read
    : { ...read, steps: draft.plan.steps.map(() => 'same') }
}

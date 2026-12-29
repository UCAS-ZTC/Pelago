// A simple workflow as its owner reads it before saying yes: the same facts its steps are built from.
import type { PelagoPipelineSchedule } from './pelago-pipeline-contract'
import type {
  SimpleWorkflowBuildInput,
  SimpleWorkflowStepSummary
} from './pelago-simple-workflow-copy'
import type { PelagoWorkflowPlan } from './pelago-workflow-plan'

export function planSchedule(
  schedule: PelagoPipelineSchedule | null | undefined
): PelagoWorkflowPlan['schedule'] {
  return schedule?.enabled
    ? { cron: schedule.cron, timezone: schedule.timezone?.trim() || null }
    : null
}

export function simpleWorkflowPlan(
  input: SimpleWorkflowBuildInput,
  summaries: readonly SimpleWorkflowStepSummary[],
  questions: readonly string[],
  schedule: PelagoPipelineSchedule | null
): PelagoWorkflowPlan {
  return {
    goal: input.goal?.trim() || input.description?.trim() || input.name,
    steps: input.steps.map((step, index) => ({
      title: summaries[index]?.title ?? '',
      employeeBotId: step.employeeBotId,
      employeeName: step.employeeName,
      task: step.task.trim(),
      ...(step.how?.trim() ? { how: step.how.trim() } : {}),
      tools: [...(step.tools ?? [])],
      ownTools: [...(step.ownTools ?? [])],
      cautions: [...(step.cautions ?? [])],
      ...(step.review
        ? {
            review: {
              employeeBotId: step.review.employeeBotId,
              employeeName: step.review.employeeName,
              criteria: step.review.criteria.trim(),
              maxRounds: summaries[index]?.maxRounds ?? 1,
              ifStillFailing: summaries[index]?.ifStillFailing ?? 'ask_owner',
              ...(step.review.ownTools?.length ? { ownTools: [...step.review.ownTools] } : {})
            }
          }
        : {}),
      askOwnerAfter: step.askOwnerAfter === true
    })),
    cautions: [...(input.cautions ?? [])],
    assumptions: [...(input.assumptions ?? [])],
    questions: [...questions],
    schedule: planSchedule(schedule),
    showOnHome: input.showOnHome !== false,
    reportInChat: input.reportInChat !== false,
    maxTotalCostUsd: input.maxTotalCostUsd ?? null
  }
}

// The command an overview line names. Whoever reads the overview has to be able to run it: some things are in their
// overview, yet shown in full only to the employee who made or started them.
import type { PelagoDelegationQuestionRecord } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoWorkflowDraft } from '../../../shared/ztc-bots/pelago-workflow-plan'
import type { OverviewScopeFilter } from './pelago-company-overview-sections'

type Reader = Pick<OverviewScopeFilter, 'callerBotId' | 'subordinateIds'>

/** The workflow a waiting check belongs to, as its request names it. */
export function readGatePipelineId(payloadJson: string): string | null {
  try {
    const parsed = JSON.parse(payloadJson) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const id = (parsed as { pipelineId?: unknown }).pipelineId
      if (typeof id === 'string' && id.trim()) {
        return id.trim()
      }
    }
  } catch {
    // Ignore malformed payload JSON and fall back to run lookup.
  }
  return null
}

/** One run opens only for whoever started it; the history lists all runs the reader is responsible for. */
export function pipelineRunCommand(
  run: Pick<PelagoPipelineRun, 'runId' | 'initiatedByBotId'> | undefined,
  outcome: 'failed' | 'needs_owner',
  reader: Reader
): string {
  return run?.initiatedByBotId === reader.callerBotId
    ? `pelago bot pipeline status ${run.runId}`
    : `pelago bot runs --kind workflow --outcome ${outcome}`
}

/** A plan opens only for the employee who made it. */
export function workflowPlanCommand(draft: PelagoWorkflowDraft, reader: Reader): { command?: string } {
  return draft.createdByBotId === reader.callerBotId
    ? { command: `pelago bot pipeline show ${draft.pipelineId}` }
    : {}
}

/** Nobody answers their own question, nor one from outside their team. */
export function questionAnswerCommand(
  question: PelagoDelegationQuestionRecord,
  reader: Reader
): { command?: string } {
  return question.askerBotId && reader.subordinateIds.has(question.askerBotId)
    ? { command: `pelago bot delegation answer ${question.questionId} --text "..."` }
    : {}
}

// How a workflow started by an event rule ended, for that rule's record; null for every other run.
import type { PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { ZtcEventEngine } from './ztc-event-engine'

const textOf = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null

export function pipelineOutcomeForRule(
  run: PelagoPipelineRun
): Parameters<ZtcEventEngine['recordAsyncRuleOutcome']>[0] | null {
  const { status } = run
  if (status !== 'completed' && status !== 'failed' && status !== 'canceled') {
    return null
  }
  const cursor = run.cursor as unknown as Record<string, unknown> | undefined
  const ruleId = textOf(cursor?.sourceEventRuleId)
  return ruleId
    ? {
        ruleId,
        dispatchId: textOf(cursor?.sourceEventDispatchId),
        ok: status === 'completed',
        status: status === 'completed' ? 'ok' : status,
        error: run.errorMessage ?? null,
        finishedAt: run.settledAt ?? Date.now()
      }
    : null
}

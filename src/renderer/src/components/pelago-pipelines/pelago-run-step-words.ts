// What a step of a run came to, for a reader; the downloaded report keeps the raw record.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoPipelineStepExecution } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { formatStepOutputText } from './pelago-pipeline-run-export'

export function stepResultWords(step: PelagoPipelineStepExecution, t: Translate): string | null {
  if (step.nodeKind === 'branch' && typeof step.output?.matched === 'boolean') {
    return step.output.matched
      ? t('pelago.pipelines.branchMatched', 'The condition is met, so the steps under "If yes" run.')
      : t('pelago.pipelines.branchNotMatched', 'The condition is not met, so the steps under "If not" run.')
  }
  // A check says in its own line whether it passed and why.
  if (step.nodeKind === 'gate_step' && step.gateResult) {
    const captured = step.gateResult.capturedJson
    return captured && typeof captured === 'object'
      ? formatStepOutputText(step)
      : (step.gateResult.decisionNote ?? null)
  }
  return formatStepOutputText(step)
}

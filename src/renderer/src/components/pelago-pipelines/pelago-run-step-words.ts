// What a step of a run came to, for a reader.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoPipelineStepExecution } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { formatStepOutputText } from './pelago-pipeline-run-export'
import { quotedFactsWords } from './pelago-quoted-facts-words'

export function stepResultWords(step: PelagoPipelineStepExecution, t: Translate): string | null {
  if (step.nodeKind === 'branch' && typeof step.output?.matched === 'boolean') {
    return step.output.matched
      ? t('pelago.pipelines.branchMatched', 'The condition is met, so the steps under "If yes" run.')
      : t('pelago.pipelines.branchNotMatched', 'The condition is not met, so the steps under "If not" run.')
  }
  // Each part has a line of its own in the list; here only how many are through.
  if (step.nodeKind === 'parallel' && typeof step.output?.totalBranches === 'number') {
    return t('pelago.pipelines.partsFinished', '{{done}} of {{total}} parts finished', {
      done: Number(step.output.completedBranches ?? 0),
      total: step.output.totalBranches
    })
  }
  // A check says in its own line whether it passed and why.
  if (step.nodeKind === 'gate_step' && step.gateResult) {
    const captured = step.gateResult.capturedJson
    return captured && typeof captured === 'object'
      ? formatStepOutputText(step)
      : (step.gateResult.decisionNote ?? null)
  }
  const text = formatStepOutputText(step)
  return text ? quotedFactsWords(text, t) : text
}

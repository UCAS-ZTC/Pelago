// Why a step was sent back for another round, from what the check found; the stored text is written for the model.
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoPipelineStepExecution } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { workflowCheckReason } from '../../../../shared/ztc-bots/pelago-pipeline-feedback-words'
import { PelagoUngroundedClaimList } from '../pelago-evidence/PelagoNumberDifferenceNote'

/** The last failed check before this step whose sentence the feedback holds. */
export function checkThatSentBack(
  step: PelagoPipelineStepExecution,
  steps: readonly PelagoPipelineStepExecution[]
): PelagoPipelineStepExecution | undefined {
  const feedback = step.feedback ?? ''
  return steps.findLast(
    (check) =>
      check.gateResult?.passed === false &&
      Boolean(check.feedback) &&
      feedback.includes(check.feedback ?? '') &&
      (check.startedAt ?? 0) <= (step.startedAt ?? Number.POSITIVE_INFINITY)
  )
}

export function PelagoRunReworkReason({
  step,
  steps
}: {
  step: PelagoPipelineStepExecution
  steps: readonly PelagoPipelineStepExecution[]
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!step.feedback) {
    return null
  }
  const found = checkThatSentBack(step, steps)?.gateResult
  const listed = Boolean(found?.ungroundedTexts?.length)
  return (
    <div
      data-pelago-rework-reason=""
      className="min-w-0 break-words [overflow-wrap:anywhere] rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2.5 py-1.5 text-3xs text-foreground"
    >
      <span className="font-semibold">
        {t('pelago.pipelines.reworkFeedbackLabel', 'Why it was sent back:')}
      </span>{' '}
      {workflowCheckReason(step.feedback, t, found, listed)}
      {listed ? (
        <PelagoUngroundedClaimList
          texts={found?.ungroundedTexts}
          mismatches={found?.numberMismatches}
        />
      ) : null}
    </div>
  )
}

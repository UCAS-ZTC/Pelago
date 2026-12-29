// The trial of a proposed workflow on its card.
import type { PelagoPipelinesRpcTarget } from '@/components/pelago-pipelines/pelago-pipelines-client'
import { usePelagoPipelineRunDetail } from '@/components/pelago-pipelines/pelago-pipelines-client'
import { formatStepOutputText } from '@/components/pelago-pipelines/pelago-pipeline-run-export'
import { runStopWords } from '@/components/pelago-pipelines/pelago-run-stop-words'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { PelagoWorkflowRunFacts } from './PelagoWorkflowRunFacts'
import { filesOfRun } from './pelago-workflow-run-files'
import { toolUsesOfStep } from './pelago-workflow-tool-use'

export type WorkflowRunReading = ReturnType<typeof usePelagoPipelineRunDetail>

export function useWorkflowRunReading(options: {
  runId: string | null
  hostId: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  offline: boolean
}): WorkflowRunReading {
  const { runId, hostId, target, offline } = options
  return usePelagoPipelineRunDetail({ runId, hostId, target, enabled: !offline })
}

export function runIsGoing(reading: WorkflowRunReading, runId: string | null): boolean {
  const run = reading.detail?.run
  return run?.runId === runId && (run?.status === 'submitted' || run?.status === 'working')
}

/** The trial of a proposed workflow, read from its run. */
export function PelagoWorkflowTrialSummary({
  reading,
  runId,
  canOpenLocalFile,
  onOpenRun
}: {
  reading: WorkflowRunReading
  runId: string
  canOpenLocalFile: boolean
  onOpenRun: (runId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { detail, loading, error, retry } = reading
  const run = detail?.run?.runId === runId ? detail.run : null
  if (!run) {
    if (error) {
      return (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
        >
          <span>{t('pelago.workflows.trial.unread', 'The trial could not be read.')}</span>
          <Button type="button" size="xs" variant="outline" onClick={() => void retry()}>
            {t('pelago.common.retry', 'Retry')}
          </Button>
        </div>
      )
    }
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {loading || !detail
          ? t('pelago.workflows.trial.loading', 'Reading the trial…')
          : t('pelago.workflows.trial.gone', 'The trial is no longer on record.')}
      </p>
    )
  }
  const steps = detail?.steps ?? []
  const current = steps.findLast((step) => step.status === 'working')
  // A reviewer's answer is a verdict about the work, not the work.
  const result = steps.findLast(
    (step) =>
      step.nodeKind === 'agent_step' &&
      step.status === 'completed' &&
      step.output?.passed === undefined
  )
  const going = t('pelago.workflows.trial.running', 'The trial is running')
  const headline = (): string => {
    switch (run.status) {
      case 'completed':
        return t('pelago.workflows.trial.done', 'The trial is finished')
      case 'submitted':
      case 'working':
        return current
          ? t('pelago.workflows.trial.atStep', '{{what}}: {{step}}', {
              what: going,
              step: current.nodeTitle
            })
          : going
      default:
        return t('pelago.workflows.trial.stopped', 'The trial stopped: {{why}}', {
          why: runStopWords(run, steps, t)?.what ?? ''
        })
    }
  }
  return (
    <PelagoWorkflowRunFacts
      title={t('pelago.workflows.trial.title', 'Trial')}
      status={run.status}
      headline={headline()}
      result={run.status === 'completed' && result ? formatStepOutputText(result) : null}
      files={filesOfRun(steps)}
      uses={steps.flatMap((step) => toolUsesOfStep(step) ?? [])}
      canOpenLocalFile={canOpenLocalFile}
      onOpen={() => onOpenRun(run.runId)}
    />
  )
}

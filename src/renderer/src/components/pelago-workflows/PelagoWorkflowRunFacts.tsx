// How one run of a workflow went: the result in short, its files, the tools it used, and the way to every step.
import { ArrowRight, CheckCircle2, Hand, Loader2, XCircle } from 'lucide-react'
import { PelagoDeliverableFileChip } from '@/components/pelago-org/PelagoDeliverableFileChip'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoPipelineRun } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoFoldedText } from './PelagoFoldedText'
import { PelagoWorkflowToolUses } from './PelagoWorkflowToolUses'
import type { CountedTool } from './pelago-workflow-tool-use'

function RunIcon({ status }: { status: PelagoPipelineRun['status'] }): React.JSX.Element {
  switch (status) {
    case 'submitted':
    case 'working':
      return (
        <Loader2
          className="size-3.5 shrink-0 animate-spin text-primary motion-reduce:animate-none"
          aria-hidden
        />
      )
    case 'completed':
      return <CheckCircle2 className="size-3.5 shrink-0 text-status-success" aria-hidden />
    case 'input-required':
      return <Hand className="size-3.5 shrink-0 text-status-warning-text" aria-hidden />
    default:
      return <XCircle className="size-3.5 shrink-0 text-destructive" aria-hidden />
  }
}

export function PelagoWorkflowRunFacts({
  title,
  status,
  headline,
  why = null,
  result,
  files,
  uses,
  canOpenLocalFile,
  onOpen
}: {
  title: string
  status: PelagoPipelineRun['status']
  headline: string
  /** More about why it stopped. */
  why?: string | null
  result: string | null
  files: readonly string[]
  uses: readonly CountedTool[]
  canOpenLocalFile: boolean
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <section
      aria-label={title}
      data-workflow-run={status}
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2.5"
    >
      <div
        role="status"
        className="flex min-w-0 items-start gap-1.5 text-xs font-medium text-foreground"
      >
        <span className="mt-px">
          <RunIcon status={status} />
        </span>
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{headline}</span>
      </div>
      {why ? (
        <PelagoFoldedText text={why} className="text-xs leading-relaxed text-foreground" />
      ) : null}
      {result ? (
        <PelagoFoldedText
          formatted
          text={result}
          className="text-xs leading-relaxed text-foreground"
        />
      ) : null}
      {files.length > 0 ? (
        <div className="flex min-w-0 flex-wrap gap-1.5">
          {files.map((filePath) => (
            <PelagoDeliverableFileChip
              key={filePath}
              filePath={filePath}
              canOpenLocalFile={canOpenLocalFile}
              variant="row"
            />
          ))}
        </div>
      ) : null}
      <PelagoWorkflowToolUses uses={uses} />
      <Button
        type="button"
        size="inlineText"
        variant="link"
        className="self-start"
        onClick={onOpen}
      >
        {status === 'input-required'
          ? t('pelago.workflows.run.answer', 'Go there and answer')
          : t('pelago.workflows.run.open', 'See every step')}
        <ArrowRight aria-hidden />
      </Button>
    </section>
  )
}

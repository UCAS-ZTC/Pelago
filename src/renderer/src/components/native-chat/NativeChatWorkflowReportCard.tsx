// After a workflow has run: how it ended, in the chat the workflow was made in.
import { Workflow } from 'lucide-react'
import { PelagoClaimsMarkNote } from '@/components/pelago-org/PelagoClaimsMarkNote'
import { quotedFactsWords } from '@/components/pelago-pipelines/pelago-quoted-facts-words'
import { endedRunWords } from '@/components/pelago-pipelines/pelago-run-stop-words'
import { PelagoWorkflowRunFacts } from '@/components/pelago-workflows/PelagoWorkflowRunFacts'
import { openWorkflowRun } from '@/components/pelago-workflows/pelago-workflow-run-open'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { NativeChatCardAvatar, NativeChatCardFrame } from './NativeChatCardFrame'
import { useNativeChatVisualOwner } from './media/visuals/native-chat-visual-owner'
import { NativeChatMessageTimestamp } from './messages/rows/NativeChatMessageTimestamp'
import type { WorkflowRunReport } from './workflow-report-notice'

export function NativeChatWorkflowReportCard({
  report,
  timestamp
}: {
  report: WorkflowRunReport
  timestamp: number | null
}): React.JSX.Element {
  const t = useTranslate()
  const target = useNativeChatVisualOwner()?.target ?? ownBotHost().target
  const { runId, outcome, trial, problem } = report
  const ended =
    outcome === 'completed' ? null : endedRunWords({ status: outcome, errorMessage: problem }, t)
  return (
    <NativeChatCardFrame
      avatar={
        <NativeChatCardAvatar compact>
          <Workflow className="size-3.5 text-muted-foreground" aria-hidden />
        </NativeChatCardAvatar>
      }
      heading={
        trial
          ? t('pelago.workflows.report.trialHeading', 'Report on a trial')
          : t('pelago.workflows.report.heading', 'Workflow report')
      }
      trailing={
        timestamp === null ? undefined : <NativeChatMessageTimestamp timestamp={timestamp} />
      }
      title={report.name}
    >
      <div className="mt-2 flex flex-col gap-2">
        <PelagoClaimsMarkNote mark={report.claimsMark ?? null} />
        <PelagoWorkflowRunFacts
          title={t('pelago.workflows.report.title', 'Report')}
          status={outcome}
          headline={
            ended
              ? t('pelago.workflows.report.stopped', 'Not finished: {{why}}', { why: ended.what })
              : t('pelago.workflows.report.done', 'Finished')
          }
          why={ended?.why}
          result={report.result ? quotedFactsWords(report.result, t) : null}
          files={report.files}
          uses={report.toolsUsed}
          canOpenLocalFile={target.kind === 'local'}
          onOpen={() => openWorkflowRun(runId)}
        />
      </div>
    </NativeChatCardFrame>
  )
}

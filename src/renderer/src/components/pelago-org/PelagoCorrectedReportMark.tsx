// Says that a report was corrected and what changed; the reports before it, and those that came too late, open below.
import { PencilLine } from 'lucide-react'
import CommentMarkdown from '@/components/comment-markdown/CommentMarkdown'
import { useTranslate } from '@/i18n/use-translate'
import { basenameOfFilePath } from '@/lib/safe-deliverable-file-open'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import {
  correctedReports,
  delegationReportCorrection,
  lateReports,
  reportCorrectionTime
} from '../../../../shared/ztc-bots/pelago-delegation-correction'
import { PelagoDeliverableFileChip } from './PelagoDeliverableFileChip'
import { parseDelegationUiDeliverables } from './pelago-delegation-deliverables-parser'
import { formatLocalizedDelegationNote } from './pelago-delegation-localized-messages'
import { correctedLabel } from './pelago-report-correction'

export function PelagoCorrectedReportMark({
  item,
  expanded,
  canOpenLocalFile
}: {
  item: PelagoDelegationRecord
  expanded: boolean
  canOpenLocalFile: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const label = correctedLabel(item, t)
  const changeNote = delegationReportCorrection(item)?.changeNote
  const earlier = [...correctedReports(item), ...lateReports(item)].toSorted(
    (a, b) => (b.settledAt ?? 0) - (a.settledAt ?? 0)
  )
  if (!label && (!expanded || earlier.length === 0)) {
    return null
  }
  return (
    <div data-pelago-corrected-report="" className="flex min-w-0 flex-col gap-1 text-xs">
      {label ? (
        <p className="flex min-w-0 items-start gap-1.5 text-foreground">
          <PencilLine className="mt-0.5 size-3 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 break-words">
            <span className="font-medium">{label}</span>
            {changeNote ? <span className="text-muted-foreground"> — {changeNote}</span> : null}
          </span>
        </p>
      ) : null}
      {expanded
        ? earlier.map((entry, index) => {
            const files = parseDelegationUiDeliverables(entry.resultJson ?? null)
            return (
              <details
                key={`${entry.correctedAt ?? 0}-${index}`}
                className="min-w-0 text-muted-foreground"
              >
                <summary className="cursor-pointer select-none rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {entry.isTooLate
                    ? t('pelago.org.delegation.lateReport', 'Came after it was sent back, does not count · {{time}}', {
                        time: reportCorrectionTime(entry.settledAt ?? 0)
                      })
                    : t('pelago.org.delegation.earlierReport', 'Report before the correction · {{time}}', {
                        time: reportCorrectionTime(entry.settledAt ?? entry.correctedAt ?? 0)
                      })}
                </summary>
                <div className="mt-1 flex min-w-0 flex-col gap-1.5 border-l border-border pl-2.5">
                  <CommentMarkdown
                    content={formatLocalizedDelegationNote(t, entry.summary)}
                    className="min-w-0 break-words text-xs"
                  />
                  {files.deliverablePaths.length > 0 ? (
                    <p className="min-w-0 break-words">
                      {t('pelago.org.delegation.earlierFiles', 'Files named then: {{names}}', {
                        names: files.deliverablePaths.map(basenameOfFilePath).join(', ')
                      })}
                    </p>
                  ) : null}
                  {files.fullReportPath ? (
                    <div>
                      <PelagoDeliverableFileChip
                        filePath={files.fullReportPath}
                        canOpenLocalFile={canOpenLocalFile}
                      />
                    </div>
                  ) : null}
                </div>
              </details>
            )
          })
        : null}
    </div>
  )
}

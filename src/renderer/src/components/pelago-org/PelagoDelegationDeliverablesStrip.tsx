// Compact Deliverables & Verified Evidence strip for PelagoDelegationRow (clickable artifacts + deliverable files).
import { CheckCircle2, FileCheck2, GitBranch, XCircle } from 'lucide-react'
import { PelagoVerificationBadge } from '@/components/pelago-evidence/PelagoVerificationBadge'
import { useTranslate } from '@/i18n/use-translate'
import { PelagoAcceptCodeActions } from '@/pelago-shell/PelagoAcceptCodeActions'
import {
  PELAGO_ACTIVE_DELEGATION_STATUSES,
  type PelagoDelegationStatus
} from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { ZtcEvidenceRef } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoDeliverableFileChip } from './PelagoDeliverableFileChip'
import {
  deliverableFilesOf,
  parseDelegationUiDeliverables,
  type ParsedDelegationUiDeliverables
} from './pelago-delegation-deliverables-parser'

export { parseDelegationUiDeliverables, type ParsedDelegationUiDeliverables }

export function PelagoDelegationDeliverablesStrip({
  resultJson,
  assigneeBotId,
  taskTitle,
  delegationStatus,
  canOpenLocalFile = false,
  onInspectArtifact,
  onCodeAccepted
}: {
  resultJson: string | null | undefined
  expanded?: boolean
  assigneeBotId?: string | null
  taskTitle?: string | null
  delegationStatus?: PelagoDelegationStatus
  canOpenLocalFile?: boolean
  onInspectArtifact?: (evidence: ZtcEvidenceRef) => void
  onCodeAccepted?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const parsed = parseDelegationUiDeliverables(resultJson)
  const files = deliverableFilesOf(parsed)
  const codeDeliveries = parsed.codeDeliveries
  if (
    parsed.artifactIds.length === 0 &&
    files.length === 0 &&
    codeDeliveries.length === 0 &&
    !parsed.verification
  ) {
    return null
  }

  const isDelegationRunning = Boolean(
    delegationStatus && PELAGO_ACTIVE_DELEGATION_STATUSES.includes(delegationStatus)
  )
  const awaitingTaskAcceptance =
    delegationStatus === 'submitted' || delegationStatus === 'escalated'

  return (
    <div data-pelago-delegation-deliverables="" className="flex min-w-0 flex-col gap-1.5 pt-0.5">
      {codeDeliveries.map((delivery) => {
        const passedChecks = delivery.checks.filter((c) => c.exitCode === 0 && !c.timedOut).length
        const failedChecks = delivery.checks.filter((c) => c.exitCode !== 0 || c.timedOut).length
        return (
          <div
            key={delivery.worktreeId}
            data-pelago-code-delivery-card={delivery.worktreeId}
            className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-primary/25 bg-primary/5 px-2 py-1.5"
          >
            <div className="flex min-w-40 flex-1 basis-44 flex-wrap items-center gap-x-2 gap-y-1 text-3xs">
              <span className="inline-flex min-w-0 max-w-full items-center gap-1 font-mono font-medium text-foreground">
                <GitBranch className="size-3 shrink-0 text-primary" aria-hidden />
                <span className="truncate">{delivery.branch}</span>
              </span>
              {delivery.repoName ? (
                <span className="truncate text-muted-foreground">{delivery.repoName}</span>
              ) : null}
              <span className="inline-flex shrink-0 items-center gap-1 tabular-nums text-muted-foreground">
                <span>
                  {delivery.changedFileCount === 1
                    ? t('pelago.org.delegation.codeFilesCountOne', '1 file')
                    : t('pelago.org.delegation.codeFilesCount', '{{count}} files', {
                        count: delivery.changedFileCount
                      })}
                </span>
                <span className="font-mono text-status-success">+{delivery.addedLines}</span>
                <span className="font-mono text-destructive">-{delivery.removedLines}</span>
              </span>
              {delivery.checks.length > 0 ? (
                <span className="inline-flex shrink-0 items-center gap-1 tabular-nums text-muted-foreground">
                  {failedChecks > 0 ? (
                    <XCircle className="size-3 shrink-0 text-destructive" aria-hidden />
                  ) : (
                    <CheckCircle2 className="size-3 shrink-0 text-status-success" aria-hidden />
                  )}
                  <span>
                    {t('pelago.org.delegation.codeChecksSummary', 'Checks {{passed}}/{{total}}', {
                      passed: passedChecks,
                      total: delivery.checks.length
                    })}
                  </span>
                </span>
              ) : null}
            </div>
            <PelagoAcceptCodeActions
              delivery={delivery}
              isLocal={canOpenLocalFile}
              isRunning={isDelegationRunning}
              commitTitle={taskTitle}
              bindBotId={assigneeBotId ?? null}
              awaitingTaskAcceptance={awaitingTaskAcceptance}
              onAccepted={onCodeAccepted}
            />
          </div>
        )
      })}

      {parsed.artifactIds.length > 0 || files.length > 0 || parsed.verification ? (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {parsed.verification ? (
        <PelagoVerificationBadge
          verdict={parsed.verification.verdict}
          groundedCount={parsed.verification.groundedCount}
          totalClaims={parsed.verification.totalClaims}
        />
      ) : null}
      {parsed.artifactIds.map((artifactId, index) =>
        onInspectArtifact ? (
          <button
            key={artifactId}
            type="button"
            data-pelago-delegation-artifact={artifactId}
            onClick={() =>
              onInspectArtifact({
                artifactId,
                verdict: parsed.verification?.verdict ?? 'unverified'
              })
            }
            className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-3xs font-medium text-foreground transition-colors hover:border-primary/55 hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            title={t('pelago.org.delegation.openEvidence', 'See what this result is based on')}
          >
            <FileCheck2 className="size-3 shrink-0 text-primary" aria-hidden />
            <span className="truncate">
              {t('pelago.org.delegation.evidenceNumbered', 'Evidence {{number}}', {
                number: index + 1
              })}
            </span>
          </button>
        ) : (
          <span
            key={artifactId}
            data-pelago-delegation-artifact={artifactId}
            className="inline-flex max-w-full items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-3xs font-medium text-foreground"
          >
            <FileCheck2 className="size-3 shrink-0 text-primary" aria-hidden />
            <span className="truncate">
              {t('pelago.org.delegation.evidenceNumbered', 'Evidence {{number}}', {
                number: index + 1
              })}
            </span>
          </span>
        )
      )}
      {files.map((filePath) => (
        <PelagoDeliverableFileChip
          key={filePath}
          filePath={filePath}
          canOpenLocalFile={canOpenLocalFile}
        />
      ))}
        </div>
      ) : null}
    </div>
  )
}

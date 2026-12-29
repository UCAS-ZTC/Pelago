// Grouped expandable row for post-restart self-check findings inside the Home "Needs You" inbox.
import { useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronRight, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoRestartCheckFinding } from '../../../../shared/ztc-bots/pelago-restart-check-contract'
import type { PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'
import {
  dismissRestartCheckFindingRpc,
  openRestartCheckFindingTarget
} from './pelago-restart-check-actions'
import {
  formatRestartCheckFindingCopy,
  formatRestartCheckInboxSubtitle,
  formatRestartCheckInboxTitle
} from './pelago-restart-check-copy'

export function PelagoRestartCheckInboxRow({
  findings,
  hostId,
  target,
  selected,
  onFocusRow,
  onNavigateSection,
  onRefreshOrg
}: {
  findings: readonly PelagoRestartCheckFinding[]
  hostId: ExecutionHostId
  target: PelagoOrgRpcTarget
  selected: boolean
  onFocusRow: () => void
  onNavigateSection: (section: ZtcDashboardSection) => void
  onRefreshOrg: () => Promise<void>
}): React.JSX.Element | null {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(false)
  const [openDetails, setOpenDetails] = useState<ReadonlySet<string>>(() => new Set())
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set())

  if (findings.length === 0) {
    return null
  }

  const title = formatRestartCheckInboxTitle(findings.length, t)
  const subtitle = formatRestartCheckInboxSubtitle(findings, t)

  const toggleDetail = (id: string) => {
    setOpenDetails((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const handleDismiss = async (finding: PelagoRestartCheckFinding) => {
    if (busyIds.has(finding.id)) {
      return
    }
    setBusyIds((prev) => new Set(prev).add(finding.id))
    await runWithFinally(
      async () => {
        try {
          await dismissRestartCheckFindingRpc(
            { findingId: finding.id, fingerprint: finding.fingerprint },
            target
          )
          await onRefreshOrg()
        } catch {
          toast.error(t('pelago.restartCheck.dismissFailed', 'Could not mark this item right now.'))
        }
      },
      () =>
        setBusyIds((prev) => {
          const next = new Set(prev)
          next.delete(finding.id)
          return next
        })
    )
  }

  return (
    <li
      data-pelago-needs-you-tier="attention"
      data-pelago-restart-check-row=""
      className={cn(
        'flex shrink-0 flex-col gap-2 rounded-md border border-destructive/30 bg-destructive/[0.04] px-2.5 py-2 transition-colors',
        selected && 'ring-1 ring-destructive/40'
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          data-pelago-restart-check-toggle=""
          aria-expanded={expanded}
          onFocus={onFocusRow}
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <AlertTriangle className="size-4 shrink-0 text-destructive" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-medium text-destructive" title={title}>
              {title}
            </span>
            <span className="mt-0.5 block truncate text-2xs text-muted-foreground" title={subtitle}>
              {subtitle}
            </span>
          </span>
          {expanded ? (
            <ChevronDown className="size-3.5 shrink-0 text-destructive" aria-hidden />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-destructive" aria-hidden />
          )}
        </button>
      </div>

      {expanded ? (
        <ul
          data-pelago-restart-check-list=""
          className="flex flex-col divide-y divide-border/50 border-t border-destructive/20 pt-1.5"
        >
          {findings.map((finding) => {
            const copy = formatRestartCheckFindingCopy(finding, t)
            const detailOpen = openDetails.has(finding.id)
            const busy = busyIds.has(finding.id)
            return (
              <li
                key={finding.id}
                data-pelago-restart-check-item={finding.id}
                className="flex flex-col gap-1.5 py-2 first:pt-1 last:pb-0.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="break-words text-xs font-medium text-foreground">{copy.subject}</p>
                    <p className="break-words text-2xs leading-relaxed text-destructive">
                      {copy.problem}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        openRestartCheckFindingTarget(finding, { hostId, onNavigateSection })
                      }
                    >
                      <ExternalLink className="size-3" aria-hidden />
                      <span>{copy.actionLabel}</span>
                    </Button>
                    {finding.technicalDetail ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        aria-expanded={detailOpen}
                        onClick={() => toggleDetail(finding.id)}
                      >
                        {detailOpen
                          ? t('pelago.restartCheck.hideDetails', 'Hide details')
                          : t('pelago.restartCheck.details', 'Details')}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void handleDismiss(finding)}
                    >
                      {t('pelago.restartCheck.gotIt', 'Got it')}
                    </Button>
                  </div>
                </div>
                {detailOpen && finding.technicalDetail ? (
                  <p
                    data-pelago-restart-check-detail={finding.id}
                    className="break-all rounded-md border border-border/60 bg-muted/40 px-2 py-1 font-mono text-3xs text-muted-foreground"
                  >
                    {finding.technicalDetail}
                  </p>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}
    </li>
  )
}

// Single responsive delegation row card supporting narrow 21rem Governance Rail and full-width Ops Dock layouts.
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  XCircle
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { countedRevisions } from '../../../../shared/ztc-bots/pelago-delegation-send-back'
import { isDelegationToResume } from '../../../../shared/ztc-bots/pelago-delegation-in-progress'
import type { PelagoDelegationGrantScope } from '../../../../shared/ztc-bots/pelago-org-schema'
import type { ZtcEvidenceRef } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoDelegationReport } from './PelagoDelegationReport'
import { PelagoDelegationReworkButton } from './PelagoDelegationReworkButton'
import { PelagoResumeButton } from './PelagoResumeButton'
import {
  formatDelegationElapsed,
  formatDelegationNowDoing,
  formatDelegationWaitingLabel
} from './pelago-delegation-progress-format'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import {
  canAcceptDelegation,
  canSendBackDelegation,
  type PelagoDelegationAction
} from './use-pelago-delegation-actions'

const GRANT_FALLBACKS: Record<PelagoDelegationGrantScope, string> = {
  manage_own_rules: 'Own Event Rules',
  manage_own_soul: 'Own SOUL',
  manage_shared_hub: 'Shared Hub'
}

function statusVariant(
  status: PelagoDelegationRecord['status']
): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (status === 'failed' || status === 'escalated' || status === 'stalled') {
    return 'destructive'
  }
  if (status === 'submitted' || status === 'in_progress' || status === 'assigned') {
    return 'default'
  }
  if (status === 'accepted') {
    return 'secondary'
  }
  return 'outline'
}

export function labelDelegationStatus(
  status: PelagoDelegationRecord['status'],
  t: Translate
): string {
  const map: Record<PelagoDelegationRecord['status'], [string, string]> = {
    assigned: ['ztc.org.delegation.status.assigned', 'Assigned'],
    in_progress: ['ztc.org.delegation.status.inProgress', 'In Progress'],
    submitted: ['ztc.org.delegation.status.submitted', 'Reported'],
    accepted: ['ztc.org.delegation.status.accepted', 'Accepted'],
    rejected: ['ztc.org.delegation.status.rejected', 'Rework'],
    failed: ['ztc.org.delegation.status.failed', 'Failed'],
    escalated: ['ztc.org.delegation.status.escalated', 'Help asked from manager'],
    stalled: ['ztc.org.delegation.status.stalled', 'No progress'],
    canceled: ['ztc.org.delegation.status.canceled', 'Canceled']
  }
  const [key, fallback] = map[status]
  return t(key, fallback)
}

function labelGrant(scope: PelagoDelegationGrantScope, t: Translate): string {
  return t(`ztc.org.delegation.grantScopes.${scope}`, GRANT_FALLBACKS[scope] ?? scope)
}

export function PelagoDelegationRow({
  item,
  target,
  issuerName,
  assigneeName,
  canOpenLocalFile = false,
  busy,
  expanded,
  highlighted = false,
  rowRef,
  onToggleExpand,
  onOpenSession,
  onOpenMatter = onOpenSession,
  onAction,
  onInspectArtifact,
  onCodeAccepted
}: {
  item: PelagoDelegationRecord
  target: PelagoOrgRpcTarget
  issuerName: string
  assigneeName: string
  canOpenLocalFile?: boolean
  busy: boolean
  expanded: boolean
  highlighted?: boolean
  rowRef?: (el: HTMLDivElement | null) => void
  onToggleExpand: () => void
  onOpenSession: () => void
  /** The page of the matter this task belongs to. */
  onOpenMatter?: () => void
  /** True once the host took the action. */
  onAction: (action: PelagoDelegationAction, feedback?: string) => Promise<boolean>
  onInspectArtifact?: (evidence: ZtcEvidenceRef) => void
  onCodeAccepted?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const canAccept = canAcceptDelegation(item)
  const canReject = canSendBackDelegation(item)
  const canCancel =
    item.status === 'assigned' ||
    item.status === 'in_progress' ||
    item.status === 'stalled' ||
    item.status === 'rejected' ||
    item.status === 'escalated' ||
    item.status === 'failed'
  const isDismissClose = item.status === 'failed' || item.status === 'escalated'
  const isActive =
    item.status === 'assigned' || item.status === 'in_progress' || item.status === 'rejected'
  const waitingLabel = isActive ? formatDelegationWaitingLabel(item.liveProgress, t) : null
  const isToResume = isDelegationToResume(item)
  const nowDoing = isActive ? formatDelegationNowDoing(item, t) : null
  const elapsedLabel = isActive
    ? formatDelegationElapsed(item.liveProgress?.elapsedMs, t)
    : ''
  const notifyLabel =
    item.notifyPolicy === 'fail_fast_cancel'
      ? t('ztc.org.delegation.notifyPolicies.fail_fast_cancel', 'Cancel all if one fails')
      : item.notifyPolicy === 'batch_all'
        ? t('ztc.org.delegation.notifyPolicies.batch_all', 'Report when all are done')
        : t('ztc.org.delegation.notifyPolicies.each', 'Report each one')

  return (
    <div
      ref={rowRef}
      data-pelago-delegation-id={item.delegationId}
      data-pelago-delegation-highlighted={highlighted ? 'true' : undefined}
      className={cn(
        'flex shrink-0 min-w-0 flex-col gap-1.5 overflow-hidden rounded-lg border border-border/70 bg-muted/15 p-2.5 transition-colors',
        highlighted && 'border-primary/60 bg-primary/[0.06] ring-2 ring-primary/50'
      )}
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-1.5">
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          {/* It is not in progress while it waits to be resumed, so that stands in its place. */}
          {isToResume ? null : (
            <Badge variant={statusVariant(item.status)} className="max-w-full">
              <span className="truncate">{labelDelegationStatus(item.status, t)}</span>
            </Badge>
          )}
          {waitingLabel ? (
            <Badge variant="warning" className="max-w-full">
              <span className="truncate">{waitingLabel}</span>
            </Badge>
          ) : null}
          {item.autoCaptured ? (
            <Badge variant="outline" className="max-w-full">
              <span className="truncate">
                {t('ztc.org.delegation.autoCaptured', 'Result collected')}
              </span>
            </Badge>
          ) : null}
          {countedRevisions(item) > 0 ? (
            <Badge variant="secondary" className="max-w-full">
              <span className="truncate">
                {t('ztc.org.delegation.revisionBadge', 'Rev {{count}}/{{max}}', {
                  count: countedRevisions(item),
                  max: item.maxRevisions
                })}
              </span>
            </Badge>
          ) : null}
          {item.batchId ? (
            <Badge variant="outline" className="max-w-full">
              <span className="truncate">
                {t('ztc.org.delegation.inBatch', 'Part of a batch · {{policy}}', {
                  policy: notifyLabel
                })}
              </span>
            </Badge>
          ) : null}
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1">
          {isToResume ? <PelagoResumeButton target={target} sessionIds={item.liveProgress?.resumeSessionIds} /> : null}
          {item.assigneeSessionId || item.assigneeBotId ? (
            <Button size="xs" variant="ghost" onClick={onOpenSession}>
              <ExternalLink className="size-3 shrink-0" aria-hidden />
              <span>
                {item.assigneeSessionId
                  ? t('pelago.org.delegation.openSession', 'Open Session')
                  : t('pelago.org.delegation.openChat', 'Open Chat')}
              </span>
            </Button>
          ) : null}
          <Button size="xs" variant="ghost" onClick={onToggleExpand}>
            {expanded ? (
              <ChevronUp className="size-3 shrink-0" aria-hidden />
            ) : (
              <ChevronDown className="size-3 shrink-0" aria-hidden />
            )}
            <span>{t('ztc.org.delegation.detailsToggle', 'Details')}</span>
          </Button>
          {canAccept ? (
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void onAction('accept')}
            >
              <CheckCircle2 className="size-3 shrink-0" aria-hidden />
              <span>{t('ztc.org.delegation.accept', 'Accept')}</span>
            </Button>
          ) : null}
          {canReject ? (
            <PelagoDelegationReworkButton
              item={item}
              busy={busy}
              onSend={(feedback) => onAction('reject', feedback)}
            />
          ) : null}
          {canCancel ? (
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => void onAction('cancel')}
            >
              <XCircle className="size-3 shrink-0" aria-hidden />
              <span>
                {isDismissClose
                  ? t('ztc.org.delegation.dismiss', 'Close')
                  : t('ztc.org.delegation.cancel', 'Stop this matter')}
              </span>
            </Button>
          ) : null}
        </div>
      </div>

      <button
        type="button"
        data-pelago-open-matter={item.delegationId}
        onClick={onOpenMatter}
        className="min-w-0 max-w-full cursor-pointer break-words text-left text-xs font-medium leading-snug text-foreground underline-offset-2 hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {item.title}
      </button>

      <div className="min-w-0 break-words text-2xs text-muted-foreground">
        {issuerName} → {assigneeName}
        {elapsedLabel ? ` · ${elapsedLabel}` : ''}
        {item.grantScopes.length > 0
          ? ` · ${t('ztc.org.delegation.grantsLabel', 'Scoped Grants')}: ${item.grantScopes.map((s) => labelGrant(s, t)).join(', ')}`
          : ''}
      </div>

      {nowDoing ? (
        <p className="line-clamp-2 min-w-0 break-words text-2xs text-foreground/85">
          {nowDoing}
        </p>
      ) : null}

      <PelagoDelegationReport
        item={item}
        expanded={expanded}
        canOpenLocalFile={canOpenLocalFile}
        onInspectArtifact={onInspectArtifact}
        onCodeAccepted={onCodeAccepted}
      />
    </div>
  )
}

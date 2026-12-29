// Single responsive delegation row card supporting narrow 21rem Governance Rail and full-width Ops Dock layouts.
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  RotateCcw,
  XCircle
} from 'lucide-react'
import CommentMarkdown from '@/components/comment-markdown/CommentMarkdown'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { botChatPreviewText } from '../../../../shared/bots/bot-chat-preview-text'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationGrantScope } from '../../../../shared/ztc-bots/pelago-org-schema'
import type { ZtcEvidenceRef } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoDelegationDeliverablesStrip } from './PelagoDelegationDeliverablesStrip'
import { formatLocalizedDelegationNote } from './pelago-delegation-localized-messages'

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
  issuerName,
  assigneeName,
  canOpenLocalFile = false,
  busy,
  expanded,
  reworkOpen,
  reworkFeedback,
  onToggleExpand,
  onOpenSession,
  onAction,
  onInspectArtifact,
  onCodeAccepted,
  onReworkOpenChange,
  onReworkFeedbackChange
}: {
  item: PelagoDelegationRecord
  issuerName: string
  assigneeName: string
  canOpenLocalFile?: boolean
  busy: boolean
  expanded: boolean
  reworkOpen: boolean
  reworkFeedback: string
  onToggleExpand: () => void
  onOpenSession: () => void
  onAction: (action: 'accept' | 'reject' | 'cancel', feedback?: string) => void
  onInspectArtifact?: (evidence: ZtcEvidenceRef) => void
  onCodeAccepted?: () => void
  onReworkOpenChange: (open: boolean) => void
  onReworkFeedbackChange: (value: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const canAccept = item.status === 'submitted' || item.status === 'escalated'
  const canReject =
    item.status === 'submitted' ||
    item.status === 'stalled' ||
    ((item.status === 'escalated' || item.status === 'failed') &&
      item.revisionCount < item.maxRevisions)
  const canCancel =
    item.status === 'assigned' ||
    item.status === 'in_progress' ||
    item.status === 'stalled' ||
    item.status === 'rejected' ||
    item.status === 'escalated' ||
    item.status === 'failed'
  const isDismissClose = item.status === 'failed' || item.status === 'escalated'
  const notifyLabel =
    item.notifyPolicy === 'fail_fast_cancel'
      ? t('ztc.org.delegation.notifyPolicies.fail_fast_cancel', 'Cancel all if one fails')
      : item.notifyPolicy === 'batch_all'
        ? t('ztc.org.delegation.notifyPolicies.batch_all', 'Report when all are done')
        : t('ztc.org.delegation.notifyPolicies.each', 'Report each one')

  const summary = formatLocalizedDelegationNote(t, item.summary)
  const routing = item.routing
  const routingTierLabel = (tier: 'economy' | 'balanced' | 'frontier'): string =>
    tier === 'economy'
      ? t('ztc.modelRegistry.tier.economy', 'Economy')
      : tier === 'frontier'
        ? t('ztc.modelRegistry.tier.frontier', 'Frontier')
        : t('ztc.modelRegistry.tier.balanced', 'Balanced')

  return (
    <div className="flex shrink-0 min-w-0 flex-col gap-1.5 overflow-hidden rounded-lg border border-border/70 bg-muted/15 p-2.5">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-1.5">
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          <Badge variant={statusVariant(item.status)} className="max-w-full">
            <span className="truncate">{labelDelegationStatus(item.status, t)}</span>
          </Badge>
          {item.autoCaptured ? (
            <Badge variant="outline" className="max-w-full">
              <span className="truncate">
                {t('ztc.org.delegation.autoCaptured', 'Result collected')}
              </span>
            </Badge>
          ) : null}
          {item.revisionCount > 0 ? (
            <Badge variant="secondary" className="max-w-full">
              <span className="truncate">
                {t('ztc.org.delegation.revisionBadge', 'Rev {{count}}/{{max}}', {
                  count: item.revisionCount,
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
              onClick={() => onAction('accept')}
            >
              <CheckCircle2 className="size-3 shrink-0" aria-hidden />
              <span>{t('ztc.org.delegation.accept', 'Accept')}</span>
            </Button>
          ) : null}
          {canReject ? (
            <Popover open={reworkOpen} onOpenChange={onReworkOpenChange}>
              <PopoverTrigger asChild>
                <Button size="xs" variant="outline" disabled={busy}>
                  <RotateCcw className="size-3 shrink-0" aria-hidden />
                  <span>{t('ztc.org.delegation.rework', 'Request Rework')}</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
                <div className="flex flex-col gap-2 p-3">
                  <div className="text-xs font-semibold text-foreground">
                    {t('ztc.org.delegation.reworkTitle', 'Request Rework ({{next}}/{{max}})', {
                      next: item.revisionCount + 1,
                      max: item.maxRevisions
                    })}
                  </div>
                  <Textarea
                    rows={3}
                    value={reworkFeedback}
                    onChange={(e) => onReworkFeedbackChange(e.target.value)}
                    placeholder={t(
                      'ztc.org.delegation.reworkPlaceholder',
                      'Explain what needs revision or what acceptance check failed…'
                    )}
                  />
                  <div className="flex justify-end gap-1.5">
                    <Button size="xs" variant="ghost" onClick={() => onReworkOpenChange(false)}>
                      {t('ztc.cards.cancel', 'Cancel')}
                    </Button>
                    <Button
                      size="xs"
                      disabled={busy || !reworkFeedback.trim()}
                      onClick={() => onAction('reject', reworkFeedback.trim())}
                    >
                      {t('ztc.org.delegation.reworkSubmit', 'Send Rework')}
                    </Button>
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          ) : null}
          {canCancel ? (
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => onAction('cancel')}
            >
              <XCircle className="size-3 shrink-0" aria-hidden />
              <span>
                {isDismissClose
                  ? t('ztc.org.delegation.dismiss', 'Close')
                  : t('ztc.org.delegation.cancel', 'Cancel')}
              </span>
            </Button>
          ) : null}
        </div>
      </div>

      {item.assigneeSessionId || item.assigneeBotId ? (
        <button
          type="button"
          onClick={onOpenSession}
          className="min-w-0 max-w-full cursor-pointer break-words text-left text-xs font-medium leading-snug text-foreground underline-offset-2 hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {item.title}
        </button>
      ) : (
        <div className="min-w-0 max-w-full break-words text-xs font-medium leading-snug text-foreground">
          {item.title}
        </div>
      )}

      <div className="min-w-0 break-words text-2xs text-muted-foreground">
        {issuerName} → {assigneeName}
        {item.grantScopes.length > 0
          ? ` · ${t('ztc.org.delegation.grantsLabel', 'Scoped Grants')}: ${item.grantScopes.map((s) => labelGrant(s, t)).join(', ')}`
          : ''}
      </div>

      {summary && expanded ? (
        <CommentMarkdown
          content={summary}
          className="min-w-0 break-words text-xs text-foreground/90"
        />
      ) : summary ? (
        <p className="line-clamp-2 min-w-0 break-words text-xs text-foreground/90">
          {botChatPreviewText(summary) || summary}
        </p>
      ) : null}

      <PelagoDelegationDeliverablesStrip
        resultJson={item.resultJson}
        assigneeBotId={item.assigneeBotId}
        taskTitle={item.title}
        delegationStatus={item.status}
        expanded={expanded}
        canOpenLocalFile={canOpenLocalFile}
        onInspectArtifact={onInspectArtifact}
        onCodeAccepted={onCodeAccepted}
      />

      {item.lastError ? (
        <p
          className={
            expanded
              ? 'min-w-0 break-words text-xs whitespace-pre-wrap text-destructive'
              : 'line-clamp-2 min-w-0 break-words text-xs text-destructive'
          }
        >
          {formatLocalizedDelegationNote(t, item.lastError)}
        </p>
      ) : null}

      {expanded ? (
        <div className="mt-1 flex min-w-0 flex-col gap-1.5 border-t border-border/60 pt-2 text-2xs">
          <div className="min-w-0 break-words">
            <span className="font-medium text-muted-foreground">
              {t('ztc.org.delegation.bodyLabel', 'Directive: ')}
            </span>
            <span className="whitespace-pre-wrap text-foreground">{item.body}</span>
          </div>
          {item.acceptanceCriteria ? (
            <div className="min-w-0 break-words">
              <span className="font-medium text-muted-foreground">
                {t('ztc.org.delegation.criteriaLabel', 'Criteria: ')}
              </span>
              <span className="text-foreground">{item.acceptanceCriteria}</span>
            </div>
          ) : null}
          {item.feedback ? (
            <div className="min-w-0 break-words">
              <span className="font-medium text-muted-foreground">
                {t('ztc.org.delegation.feedbackLabel', 'Feedback: ')}
              </span>
              <span className="text-foreground">
                {formatLocalizedDelegationNote(t, item.feedback)}
              </span>
            </div>
          ) : null}
          {routing ? (
            <div className="min-w-0 break-words" title={routing.routingReason || undefined}>
              <span className="font-medium text-muted-foreground">
                {t('pelago.org.delegation.modelUsedLabel', 'Model used: ')}
              </span>
              <span className="text-foreground">
                {(() => {
                  const tierText = routing.escalatedFromTier
                    ? t(
                        'pelago.org.delegation.modelTierUpgraded',
                        'upgraded from {{from}} to {{to}}',
                        {
                          from: routingTierLabel(routing.escalatedFromTier),
                          to: routingTierLabel(routing.tier)
                        }
                      )
                    : routingTierLabel(routing.tier)
                  return routing.model
                    ? t('pelago.org.delegation.modelWithTier', '{{model}} ({{tier}})', {
                        model: routing.model,
                        tier: tierText
                      })
                    : tierText
                })()}
              </span>
            </div>
          ) : null}
          <details className="min-w-0 text-muted-foreground">
            <summary className="cursor-pointer select-none">
              {t('ztc.org.proposals.rawRecord', 'Raw record (for troubleshooting)')}
            </summary>
            <div className="mt-1 flex min-w-0 flex-col gap-1 font-mono text-3xs">
              <span className="break-all select-text">
                {[item.delegationId, item.batchId].filter(Boolean).join(' \u00b7 ')}
              </span>
              {item.resultJson ? (
                <pre className="scrollbar-sleek max-h-36 overflow-auto whitespace-pre-wrap break-all rounded-md bg-background/80 p-2 text-foreground">
                  {item.resultJson}
                </pre>
              ) : null}
            </div>
          </details>
        </div>
      ) : null}
    </div>
  )
}

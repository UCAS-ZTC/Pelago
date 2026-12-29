// Single semantic list row for PelagoNeedsYouInbox with direct row activation and inline governance/jump controls.
import {
  AlertTriangle,
  Bot as BotIcon,
  Check,
  CheckCircle2,
  Clock,
  Code2,
  ExternalLink,
  GitBranch,
  KeyRound,
  ShieldAlert,
  X
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { parseDelegationUiDeliverables } from '@/components/pelago-org/PelagoDelegationDeliverablesStrip'
import { approvalMatterEffect } from '@/components/pelago-org/pelago-approval-copy'
import { isGovernanceProposalIrreversible } from '@/components/pelago-org/pelago-governance-format'
import type { PelagoApprovalScope } from '@/components/pelago-org/pelago-org-client'
import {
  extractStagedWritePreview,
  PelagoStagedWriteDiffPreview
} from '@/components/pelago-org/PelagoStagedWriteDiffPreview'
import type { PelagoCodeDeliverySummary } from '../../../../shared/ztc-bots/pelago-code-delivery-contract'
import { memoryNotesOfProposal } from '../../../../shared/ztc-bots/pelago-memory-notes'
import type { PelagoNeedsYouItem } from './use-pelago-needs-you-inbox'

export function PelagoNeedsYouRow({
  item,
  selected,
  busy,
  canOpenEngineeringReview = false,
  canApproveMatter,
  onFocusRow,
  onActivate,
  onDecideProposal,
  onResolveExternalCliAsk,
  onAcceptDelegation,
  onReviewCodeDelivery,
  onSnoozeItem,
  onSettleItem
}: {
  item: PelagoNeedsYouItem
  selected: boolean
  busy: boolean
  canOpenEngineeringReview?: boolean
  /** The host accepts an answer for the whole matter from its own desktop only. */
  canApproveMatter: boolean
  onFocusRow: () => void
  onActivate: () => void
  onDecideProposal: (
    proposalId: string,
    decision: 'approved' | 'rejected',
    expectedScreenAskId?: string,
    scope?: PelagoApprovalScope
  ) => void
  onResolveExternalCliAsk?: (
    askId: string,
    decision: 'allow' | 'deny',
    expectedScreenAskId: string
  ) => void
  onAcceptDelegation: (delegationId: string) => void
  onReviewCodeDelivery?: (codeDelivery: PelagoCodeDeliverySummary, assigneeBotId: string) => void
  onSnoozeItem?: (item: PelagoNeedsYouItem) => void
  onSettleItem?: (item: PelagoNeedsYouItem) => void
}): React.JSX.Element {
  const t = useTranslate()
  const parsedDeliv =
    item.kind === 'delegation' ? parseDelegationUiDeliverables(item.delegation.resultJson) : null
  const codeDelivery = parsedDeliv?.codeDelivery ?? null
  const codeDeliveries = parsedDeliv?.codeDeliveries ?? []
  const activeCodeDeliveries = codeDeliveries.filter((c) => !c.mergedIntoBranch && !c.worktreeRemoved)
  const mergedCodeDelivery = codeDeliveries.find((c) => Boolean(c.mergedIntoBranch)) ?? null
  const codeBranchCount = codeDeliveries.length
  const totalCodeAdded = codeDeliveries.reduce((sum, c) => sum + c.addedLines, 0)
  const totalCodeRemoved = codeDeliveries.reduce((sum, c) => sum + c.removedLines, 0)
  const allCodeChecks = codeDeliveries.flatMap((c) => c.checks)
  const passedCodeChecks = allCodeChecks.filter((c) => c.exitCode === 0 && !c.timedOut).length
  const isIrreversibleApproval =
    item.kind === 'approval' && isGovernanceProposalIrreversible(item.proposal)
  const matterEffect =
    canApproveMatter && item.kind === 'approval' ? approvalMatterEffect(item.proposal, t) : null
  // Its notes do not fit in this row; they are approved where all of them can be read.
  const hasUnseenNotes =
    item.kind === 'approval' && memoryNotesOfProposal(item.proposal).length > 1
  const hasStagedDiffApproval =
    item.kind === 'approval' && extractStagedWritePreview(item.proposal).length > 0

  return (
    <li
      data-pelago-needs-you-tier={item.tier}
      className={cn(
        'flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-md px-2.5 py-2 transition-colors',
        selected ? 'bg-accent/55' : 'hover:bg-muted/35'
      )}
    >
      <button
        type="button"
        onFocus={onFocusRow}
        onClick={onActivate}
        className="flex min-w-0 flex-1 basis-40 items-center gap-2.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {item.kind === 'approval' || item.kind === 'external-cli-ask' ? (
          <ShieldAlert className="size-4 shrink-0 text-status-warning-text" aria-hidden />
        ) : item.kind === 'delegation' ? (
          item.delegation.status === 'submitted' ? (
            <CheckCircle2 className="size-4 shrink-0 text-status-success" aria-hidden />
          ) : (
            <AlertTriangle aria-hidden className="size-4 shrink-0 text-destructive" />
          )
        ) : item.kind === 'access-request' ? (
          <KeyRound className="size-4 shrink-0 text-status-warning-text" aria-hidden />
        ) : item.kind === 'bot-item' ? (
          <BotIcon className="size-4 shrink-0 text-primary" aria-hidden />
        ) : (
          <Code2 className="size-4 shrink-0 text-status-warning-text" aria-hidden />
        )}
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className="min-w-0 truncate text-xs font-medium text-foreground" title={item.title}>
              {item.title}
            </span>
            {isIrreversibleApproval ? (
              <Badge variant="warning" data-pelago-irreversible-badge="" className="shrink-0">
                {t('ztc.org.proposals.irreversibleShort', 'Cannot be undone automatically')}
              </Badge>
            ) : null}
          </span>
          {item.kind === 'external-cli-ask' ? (
            <span
              data-pelago-needs-you-ask-meta=""
              className="mt-0.5 flex max-w-full flex-wrap items-center gap-1.5"
            >
              <Badge
                variant="referenceLabel"
                data-pelago-screen-ask-id={item.screenAskId}
                className="max-w-full"
              >
                <span className="truncate">{item.screenAskId}</span>
              </Badge>
            </span>
          ) : null}
          <span className="mt-0.5 block truncate text-2xs text-muted-foreground" title={item.subtitle}>
            {item.subtitle}
          </span>
          {codeDelivery ? (
            <span className="mt-0.5 inline-flex max-w-full flex-wrap items-center gap-1.5 font-mono text-3xs text-muted-foreground">
              <GitBranch className="size-3 shrink-0 text-primary" aria-hidden />
              <span className="truncate text-foreground/90">
                {codeDelivery.branch}
                {codeBranchCount > 1 ? ` (+${codeBranchCount - 1})` : ''}
              </span>
              <span className="shrink-0 tabular-nums text-status-success">
                +{totalCodeAdded}
              </span>
              <span className="shrink-0 tabular-nums text-destructive">
                -{totalCodeRemoved}
              </span>
              {allCodeChecks.length > 0 ? (
                <span className="shrink-0 font-sans tabular-nums text-muted-foreground">
                  {t('pelago.org.delegation.codeChecksSummary', 'Checks {{passed}}/{{total}}', {
                    passed: passedCodeChecks,
                    total: allCodeChecks.length
                  })}
                </span>
              ) : null}
              {mergedCodeDelivery && activeCodeDeliveries.length === 0 ? (
                <Badge variant="success" data-pelago-needs-you-merged-badge="">
                  {t('pelago.org.delegation.mergedIntoBranch', 'Merged into {{branch}}', {
                    branch: mergedCodeDelivery.mergedIntoBranch
                  })}
                </Badge>
              ) : null}
            </span>
          ) : null}
        </span>
      </button>

      <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1.5">
        {item.kind === 'approval' ? (
          <>
            <Button
              type="button"
              size="xs"
              variant={hasUnseenNotes ? 'default' : 'secondary'}
              disabled={busy}
              onClick={() => onActivate()}
            >
              <span>
                {hasUnseenNotes
                  ? t('ztc.org.memoryNotes.choose', 'Read and choose')
                  : t('pelago.briefing.needsYou.inspect', 'Inspect')}
              </span>
            </Button>
            {hasUnseenNotes ? null : (
              <Button
                type="button"
                size="xs"
                disabled={busy}
                title={matterEffect ?? undefined}
                onClick={() =>
                  matterEffect
                    ? onDecideProposal(item.proposal.proposalId, 'approved', item.screenAskId, 'matter')
                    : onDecideProposal(item.proposal.proposalId, 'approved', item.screenAskId)
                }
              >
                <Check className="size-3" aria-hidden />
                <span>
                  {matterEffect
                    ? t('ztc.org.matter.approve', 'Approve this matter')
                    : hasStagedDiffApproval
                      ? t('ztc.org.proposals.approveAndActivate', 'Approve & Activate')
                      : t('ztc.org.proposals.approve', 'Approve')}
                </span>
              </Button>
            )}
            {matterEffect ? (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  onDecideProposal(item.proposal.proposalId, 'approved', item.screenAskId)
                }
              >
                {t('ztc.org.matter.approveOnce', 'Just this once')}
              </Button>
            ) : null}
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => onDecideProposal(item.proposal.proposalId, 'rejected', item.screenAskId)}
            >
              <X className="size-3" aria-hidden />
              <span>{t('ztc.org.proposals.reject', 'Reject')}</span>
            </Button>
          </>
        ) : item.kind === 'external-cli-ask' && onResolveExternalCliAsk ? (
          <>
            <Button
              type="button"
              size="xs"
              disabled={busy}
              data-pelago-cli-ask-allow={item.ask.askId}
              onClick={() => onResolveExternalCliAsk(item.ask.askId, 'allow', item.screenAskId)}
            >
              <Check className="size-3" aria-hidden />
              <span>{t('ztc.org.proposals.approve', 'Approve')}</span>
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              data-pelago-cli-ask-deny={item.ask.askId}
              onClick={() => onResolveExternalCliAsk(item.ask.askId, 'deny', item.screenAskId)}
            >
              <X className="size-3" aria-hidden />
              <span>{t('ztc.org.proposals.reject', 'Reject')}</span>
            </Button>
          </>
        ) : item.kind === 'delegation' && item.delegation.status === 'submitted' ? (
          <>
            {activeCodeDeliveries.length > 0 && canOpenEngineeringReview && onReviewCodeDelivery
              ? activeCodeDeliveries.slice(0, 3).map((cd) => (
                  <Button
                    key={cd.worktreeId}
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    data-pelago-needs-you-review-code={cd.worktreeId}
                    onClick={() => onReviewCodeDelivery(cd, item.delegation.assigneeBotId)}
                  >
                    <Code2 className="size-3" aria-hidden />
                    <span>
                      {activeCodeDeliveries.length > 1
                        ? t('pelago.org.delegation.reviewBranchInEngineering', 'Review {{branch}}', {
                            branch: cd.branch.length > 22 ? `${cd.branch.slice(0, 21)}…` : cd.branch
                          })
                        : t('pelago.org.delegation.reviewInEngineering', 'Review in Engineering')}
                    </span>
                  </Button>
                ))
              : null}
            <Button
              type="button"
              size="xs"
              disabled={busy}
              onClick={() => onAcceptDelegation(item.delegation.delegationId)}
            >
              <Check className="size-3" aria-hidden />
              <span>{t('ztc.org.delegation.accept', 'Accept')}</span>
            </Button>
            <Button type="button" size="xs" variant="outline" disabled={busy} onClick={onActivate}>
              <span>{t('ztc.home.inbox.inspect', 'Inspect')}</span>
            </Button>
          </>
        ) : (
          <Button type="button" size="xs" variant="outline" onClick={onActivate}>
            <ExternalLink className="size-3" aria-hidden />
            <span>
              {item.kind === 'agent-session'
                ? t('ztc.home.inbox.openSession', 'Jump to Session')
                : item.kind === 'bot-item'
                  ? t('ztc.home.inbox.openBot', 'Open Bot')
                  : item.kind === 'access-request'
                    ? t('ztc.home.inbox.reviewAccess', 'Review Access')
                    : t('ztc.home.inbox.inspect', 'Inspect')}
            </span>
          </Button>
        )}
        {item.tier === 'items' && onSnoozeItem ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy}
            data-pelago-triage-snooze={item.id}
            aria-label={t('pelago.triage.snoozeAria', 'Snooze {{title}} for 2 hours', {
              title: item.title
            })}
            title={t('pelago.triage.snoozeShort', 'Snooze 2h')}
            onClick={() => onSnoozeItem(item)}
          >
            <Clock className="size-3" aria-hidden />
          </Button>
        ) : null}
        {item.tier === 'items' && onSettleItem ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy}
            data-pelago-triage-settle={item.id}
            aria-label={t('pelago.triage.settleOneAria', 'Mark {{title}} as read', {
              title: item.title
            })}
            title={t('pelago.triage.settleShort', 'Mark read')}
            onClick={() => onSettleItem(item)}
          >
            <Check className="size-3" aria-hidden />
          </Button>
        ) : null}
      </div>
      {hasStagedDiffApproval && item.kind === 'approval' ? (
        <div className="w-full pt-1">
          <PelagoStagedWriteDiffPreview proposal={item.proposal} compact />
        </div>
      ) : null}
    </li>
  )
}

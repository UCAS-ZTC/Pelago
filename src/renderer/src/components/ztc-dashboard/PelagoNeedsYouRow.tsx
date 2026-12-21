// Single semantic list row for PelagoNeedsYouInbox with direct row activation and inline governance/jump controls.
import {
  AlertTriangle,
  Bot as BotIcon,
  Check,
  CheckCircle2,
  Code2,
  ExternalLink,
  GitBranch,
  KeyRound,
  ShieldAlert,
  X
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { parseDelegationUiDeliverables } from '@/components/pelago-org/PelagoDelegationDeliverablesStrip'
import type { PelagoCodeDeliverySummary } from '../../../../shared/ztc-bots/pelago-code-delivery-contract'
import type { PelagoNeedsYouItem } from './use-pelago-needs-you-inbox'

export function PelagoNeedsYouRow({
  item,
  selected,
  busy,
  canOpenEngineeringReview = false,
  onFocusRow,
  onActivate,
  onDecideProposal,
  onAcceptDelegation,
  onReviewCodeDelivery
}: {
  item: PelagoNeedsYouItem
  selected: boolean
  busy: boolean
  canOpenEngineeringReview?: boolean
  onFocusRow: () => void
  onActivate: () => void
  onDecideProposal: (proposalId: string, decision: 'approved' | 'rejected') => void
  onAcceptDelegation: (delegationId: string) => void
  onReviewCodeDelivery?: (codeDelivery: PelagoCodeDeliverySummary, assigneeBotId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const codeDelivery =
    item.kind === 'delegation'
      ? parseDelegationUiDeliverables(item.delegation.resultJson).codeDelivery
      : null

  return (
    <li
      className={cn(
        'flex flex-wrap items-center justify-between gap-2 rounded-md px-2.5 py-2 transition-colors',
        selected ? 'bg-accent/55' : 'hover:bg-muted/35'
      )}
    >
      <button
        type="button"
        onFocus={onFocusRow}
        onClick={onActivate}
        className="flex min-w-0 flex-1 basis-40 items-center gap-2.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {item.kind === 'approval' ? (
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
          <span className="block truncate text-xs font-medium text-foreground">{item.title}</span>
          <span className="block truncate text-2xs text-muted-foreground">{item.subtitle}</span>
          {codeDelivery ? (
            <span className="mt-0.5 inline-flex max-w-full items-center gap-1.5 font-mono text-3xs text-muted-foreground">
              <GitBranch className="size-3 shrink-0 text-primary" aria-hidden />
              <span className="truncate text-foreground/90">{codeDelivery.branch}</span>
              <span className="shrink-0 tabular-nums text-status-success">
                +{codeDelivery.addedLines}
              </span>
              <span className="shrink-0 tabular-nums text-destructive">
                -{codeDelivery.removedLines}
              </span>
            </span>
          ) : null}
        </span>
      </button>

      <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1.5">
        {item.kind === 'approval' ? (
          <>
            <Button
              size="xs"
              disabled={busy}
              onClick={() => onDecideProposal(item.proposal.proposalId, 'approved')}
            >
              <Check className="size-3" aria-hidden />
              <span>{t('ztc.org.proposals.approve', 'Approve')}</span>
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => onDecideProposal(item.proposal.proposalId, 'rejected')}
            >
              <X className="size-3" aria-hidden />
              <span>{t('ztc.org.proposals.reject', 'Reject')}</span>
            </Button>
          </>
        ) : item.kind === 'delegation' && item.delegation.status === 'submitted' ? (
          <>
            {codeDelivery && canOpenEngineeringReview && onReviewCodeDelivery ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                data-pelago-needs-you-review-code={codeDelivery.worktreeId}
                onClick={() => onReviewCodeDelivery(codeDelivery, item.delegation.assigneeBotId)}
              >
                <Code2 className="size-3" aria-hidden />
                <span>{t('pelago.org.delegation.reviewInEngineering', 'Review in Engineering')}</span>
              </Button>
            ) : null}
            <Button
              size="xs"
              disabled={busy}
              onClick={() => onAcceptDelegation(item.delegation.delegationId)}
            >
              <Check className="size-3" aria-hidden />
              <span>{t('ztc.org.delegation.accept', 'Accept')}</span>
            </Button>
            <Button size="xs" variant="outline" disabled={busy} onClick={onActivate}>
              <span>{t('ztc.home.inbox.inspect', 'Inspect')}</span>
            </Button>
          </>
        ) : (
          <Button size="xs" variant="outline" onClick={onActivate}>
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
      </div>
    </li>
  )
}

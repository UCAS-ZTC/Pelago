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
  Workflow,
  X
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { PelagoDelegationReworkButton } from '@/components/pelago-org/PelagoDelegationReworkButton'
import { PelagoDeliverableFileChip } from '@/components/pelago-org/PelagoDeliverableFileChip'
import {
  deliverableFilesOf,
  parseDelegationUiDeliverables
} from '@/components/pelago-org/pelago-delegation-deliverables-parser'
import { PelagoAllowAddressButton } from '@/components/pelago-org/PelagoAllowAddressButton'
import { approvalAddressEffect, approvalMatterEffect } from '@/components/pelago-org/pelago-approval-copy'
import { isGovernanceProposalIrreversible } from '@/components/pelago-org/pelago-governance-format'
import { workflowGateAsk } from '@/components/pelago-org/pelago-workflow-gate-ask'
import { companyToolAsk } from '@/components/pelago-org/pelago-company-tool-ask'
import type { PelagoApprovalScope } from '@/components/pelago-org/pelago-org-client'
import {
  extractStagedWritePreview,
  PelagoStagedWriteDiffPreview
} from '@/components/pelago-org/PelagoStagedWriteDiffPreview'
import type { PelagoCodeDeliverySummary } from '../../../../shared/ztc-bots/pelago-code-delivery-contract'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { memoryNotesOfProposal } from '../../../../shared/ztc-bots/pelago-memory-notes'
import { PelagoNeedsYouTriageButtons } from './PelagoNeedsYouTriageButtons'
import type { PelagoNeedsYouItem } from './use-pelago-needs-you-inbox'

/** More files than this are listed in the details. */
const MAX_ROW_FILES = 2

export function PelagoNeedsYouRow({
  item,
  selected,
  busy,
  canOpenEngineeringReview = false,
  canOpenLocalFile = false,
  canApproveMatter,
  onFocusRow,
  onActivate,
  onDecideProposal,
  onResolveExternalCliAsk,
  onAcceptDelegation,
  onSendBackDelegation,
  onReviewCodeDelivery,
  onSnoozeItem,
  onSettleItem
}: {
  item: PelagoNeedsYouItem
  selected: boolean
  busy: boolean
  canOpenEngineeringReview?: boolean
  canOpenLocalFile?: boolean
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
  onAcceptDelegation: (delegation: PelagoDelegationRecord) => void
  /** True once the feedback was taken. */
  onSendBackDelegation: (delegation: PelagoDelegationRecord, feedback: string) => Promise<boolean>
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
  const gate = item.kind === 'approval' ? workflowGateAsk(item.proposal, t) : null
  // Its notes do not fit in this row; they are approved where all of them can be read.
  const hasUnseenNotes =
    item.kind === 'approval' && memoryNotesOfProposal(item.proposal).length > 1
  // Where its password goes has to be read first, too.
  const tool = item.kind === 'approval' ? companyToolAsk(item.proposal, t) : null
  const isReadFirst = hasUnseenNotes || tool !== null
  const hasStagedDiffApproval =
    item.kind === 'approval' && extractStagedWritePreview(item.proposal).length > 0

  // A finished task needs the width: its words on top, its files and answers below.
  const isResult = item.kind === 'delegation' && item.delegation.status === 'submitted'
  const files = isResult && parsedDeliv ? deliverableFilesOf(parsedDeliv) : []
  const triageButtons = (
    <PelagoNeedsYouTriageButtons
      item={item}
      busy={busy}
      onSnoozeItem={onSnoozeItem}
      onSettleItem={onSettleItem}
    />
  )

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
        ) : item.kind === 'workflow-draft' ? (
          <Workflow className="size-4 shrink-0 text-primary" aria-hidden />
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
          <span
            className={cn(
              'mt-0.5 block text-2xs text-muted-foreground',
              // Why a workflow stopped is what the answer depends on.
              gate ? 'line-clamp-2' : 'truncate'
            )}
            title={item.subtitle}
          >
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

      {isResult ? <div className="flex shrink-0 items-center">{triageButtons}</div> : null}

      <div
        className={cn(
          'flex max-w-full flex-wrap items-center gap-1.5',
          isResult ? 'w-full pl-6.5' : 'shrink-0'
        )}
      >
        {files.slice(0, MAX_ROW_FILES).map((filePath) => (
          <PelagoDeliverableFileChip
            key={filePath}
            filePath={filePath}
            canOpenLocalFile={canOpenLocalFile}
            variant="row"
          />
        ))}
        {files.length > MAX_ROW_FILES ? (
          <Button type="button" size="xs" variant="ghost" onClick={onActivate}>
            {t('pelago.needsYou.moreFiles', '{{count}} more', {
              count: files.length - MAX_ROW_FILES
            })}
          </Button>
        ) : null}
        {item.kind === 'approval' ? (
          <>
            <Button
              type="button"
              size="xs"
              variant={isReadFirst ? 'default' : 'secondary'}
              disabled={busy}
              onClick={() => onActivate()}
            >
              <span>
                {hasUnseenNotes
                  ? t('ztc.org.memoryNotes.choose', 'Read and choose')
                  : tool
                    ? t('pelago.companyTool.sheet.look', 'Look and decide')
                    : t('pelago.briefing.needsYou.inspect', 'Inspect')}
              </span>
            </Button>
            {isReadFirst ? null : (
              <Button
                type="button"
                size="xs"
                disabled={busy}
                title={gate?.approveEffect ?? matterEffect ?? undefined}
                onClick={() =>
                  matterEffect
                    ? onDecideProposal(item.proposal.proposalId, 'approved', item.screenAskId, 'matter')
                    : onDecideProposal(item.proposal.proposalId, 'approved', item.screenAskId)
                }
              >
                <Check className="size-3" aria-hidden />
                <span>
                  {gate
                    ? gate.approve
                    : matterEffect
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
            <PelagoAllowAddressButton
              effect={canApproveMatter ? approvalAddressEffect(item.proposal, t) : null}
              busy={busy}
              onAllow={() => onDecideProposal(item.proposal.proposalId, 'approved', item.screenAskId, 'address')}
            />
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              title={gate?.rejectEffect}
              onClick={() => onDecideProposal(item.proposal.proposalId, 'rejected', item.screenAskId)}
            >
              <X className="size-3" aria-hidden />
              <span>{gate?.reject ?? tool?.reject ?? t('ztc.org.proposals.reject', 'Reject')}</span>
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
              onClick={() => onAcceptDelegation(item.delegation)}
            >
              <Check className="size-3" aria-hidden />
              <span>{t('ztc.org.delegation.accept', 'Accept')}</span>
            </Button>
            <PelagoDelegationReworkButton
              item={item.delegation}
              busy={busy}
              onSend={(feedback) => onSendBackDelegation(item.delegation, feedback)}
            />
            <Button type="button" size="xs" variant="outline" onClick={onActivate}>
              <span>{t('ztc.home.inbox.inspect', 'Inspect')}</span>
            </Button>
          </>
        ) : (
          <Button type="button" size="xs" variant="outline" onClick={onActivate}>
            <ExternalLink className="size-3" aria-hidden />
            <span>
              {item.kind === 'workflow-draft'
                ? t('pelago.workflows.home.read', 'Read the plan')
                : item.kind === 'agent-session'
                ? t('ztc.home.inbox.openSession', 'Jump to Session')
                : item.kind === 'bot-item'
                  ? t('ztc.home.inbox.openBot', 'Open Bot')
                  : item.kind === 'access-request'
                    ? t('ztc.home.inbox.reviewAccess', 'Review Access')
                    : t('ztc.home.inbox.inspect', 'Inspect')}
            </span>
          </Button>
        )}
        {isResult ? null : triageButtons}
      </div>
      {hasStagedDiffApproval && item.kind === 'approval' ? (
        <div className="w-full pt-1">
          <PelagoStagedWriteDiffPreview proposal={item.proposal} compact />
        </div>
      ) : null}
    </li>
  )
}

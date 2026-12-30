// Action buttons for an approval row inside PelagoNeedsYouRow (Inspect, Approve, Just this once, Reject, Don't ask again).
import { Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { PelagoStandingOfferButton } from '@/components/pelago-org/PelagoStandingOfferConfirm'
import type { ApprovalStandingChoice } from '@/components/pelago-org/pelago-standing-offer'
import type { CompanyToolAsk } from '@/components/pelago-org/pelago-company-tool-ask'
import type { PelagoApprovalScope } from '@/components/pelago-org/pelago-org-client'
import type { WorkflowGateAsk } from '@/components/pelago-org/pelago-workflow-gate-ask'

export function PelagoNeedsYouApprovalButtons({
  proposalId,
  screenAskId,
  busy,
  hasUnseenNotes,
  hasStagedDiffApproval,
  tool,
  gate,
  matterEffect,
  standingChoice,
  standingOpen,
  standingConfirmId,
  standingTriggerRef,
  onToggleStanding,
  onActivate,
  onDecideProposal
}: {
  proposalId: string
  screenAskId?: string
  busy: boolean
  hasUnseenNotes: boolean
  hasStagedDiffApproval: boolean
  tool: CompanyToolAsk | null
  gate: WorkflowGateAsk | null
  matterEffect: string | null
  standingChoice: ApprovalStandingChoice | null
  standingOpen: boolean
  standingConfirmId: string
  standingTriggerRef: React.RefObject<HTMLButtonElement | null>
  onToggleStanding: () => void
  onActivate: () => void
  onDecideProposal: (
    proposalId: string,
    decision: 'approved' | 'rejected',
    expectedScreenAskId?: string,
    scope?: PelagoApprovalScope
  ) => void
}): React.JSX.Element {
  const t = useTranslate()
  const isReadFirst = hasUnseenNotes || tool !== null

  return (
    <>
      <Button
        type="button"
        size="xs"
        variant={isReadFirst ? 'default' : 'secondary'}
        disabled={busy}
        onClick={onActivate}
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
              ? onDecideProposal(proposalId, 'approved', screenAskId, 'matter')
              : onDecideProposal(proposalId, 'approved', screenAskId)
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
          onClick={() => onDecideProposal(proposalId, 'approved', screenAskId)}
        >
          {t('ztc.org.matter.approveOnce', 'Just this once')}
        </Button>
      ) : null}
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={busy}
        title={gate?.rejectEffect}
        onClick={() => onDecideProposal(proposalId, 'rejected', screenAskId)}
      >
        <X className="size-3" aria-hidden />
        <span>{gate?.reject ?? tool?.reject ?? t('ztc.org.proposals.reject', 'Reject')}</span>
      </Button>
      {!isReadFirst && standingChoice ? (
        <PelagoStandingOfferButton
          open={standingOpen}
          busy={busy}
          controlsId={standingConfirmId}
          buttonRef={standingTriggerRef}
          onToggle={onToggleStanding}
        />
      ) : null}
    </>
  )
}

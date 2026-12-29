// The sheet an employee's tool waits on, opened from its line in the table: the same sheet as in the chat.
import { PelagoApprovalRequestRow } from '@/components/pelago-org/PelagoApprovalRequestRow'
import { usePelagoOrgState } from '@/components/pelago-org/pelago-org-client'
import { usePelagoProposalDecisions } from '@/components/pelago-org/use-pelago-proposal-decision'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'

export function CompanyToolSheetDialog({
  proposalId,
  onClose,
  onChanged
}: {
  /** Null: closed. */
  proposalId: string | null
  onClose: () => void
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const { target } = ownBotHost()
  const { state, refresh } = usePelagoOrgState({ target, enabled: proposalId !== null })
  const decisions = usePelagoProposalDecisions(target, async () => {
    onClose()
    await Promise.all([refresh(), onChanged()])
  })
  const proposal = state?.pendingProposals.find((entry) => entry.proposalId === proposalId)
  return (
    <Dialog open={proposalId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent surface="panel" showCloseButton className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('pelago.companyTool.table.review', 'Look and confirm')}</DialogTitle>
          <DialogDescription>
            {t('pelago.companyTool.table.reviewDesc', 'Nothing is saved before you say yes.')}
          </DialogDescription>
        </DialogHeader>
        <div className="scrollbar-sleek max-h-[70dvh] overflow-y-auto">
          {proposal ? (
            <PelagoApprovalRequestRow
              item={proposal}
              taskTitle={null}
              canApproveMatter
              busyDecision={decisions.busyDecision(proposal.proposalId)}
              note=""
              onNoteChange={() => undefined}
              onDecide={(...answer) => void decisions.decide(proposal, ...answer)}
            />
          ) : state ? (
            <p role="status" className="text-xs text-muted-foreground">
              {t('pelago.companyTool.table.answered', 'This was answered already.')}
            </p>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

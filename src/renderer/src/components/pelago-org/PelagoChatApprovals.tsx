// The approvals an employee is waiting for in this chat, right above the message box: the owner answers
// where the work stopped, without looking for it on another page.
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { parsePelagoApprovalPayload } from '../../../../shared/ztc-bots/pelago-approval-request-kind'
import { PelagoApprovalRequestRow } from './PelagoApprovalRequestRow'
import { usePelagoOrgState } from './pelago-org-client'
import { usePelagoProposalDecisions } from './use-pelago-proposal-decision'

export function PelagoChatApprovals({
  sessionId,
  target
}: {
  sessionId: string
  target: RuntimeClientTarget
}): React.JSX.Element | null {
  const t = useTranslate()
  const { state, refresh } = usePelagoOrgState({ target })
  const decisions = usePelagoProposalDecisions(target, refresh)
  const waiting = (state?.pendingProposals ?? []).filter(
    (proposal) => parsePelagoApprovalPayload(proposal.payloadJson)?.sessionId === sessionId
  )
  if (waiting.length === 0) {
    return null
  }
  return (
    <div
      role="group"
      aria-label={t('ztc.org.proposals.chatGroup', 'Waiting for your approval')}
      data-pelago-chat-approvals=""
      className="mx-auto w-full max-w-(--chat-content-max-width) shrink-0 px-3 pt-2 sm:px-4"
    >
      <div className="scrollbar-sleek flex max-h-[50cqh] flex-col gap-2 overflow-y-auto rounded-lg bg-card">
        {waiting.map((item) => (
          <PelagoApprovalRequestRow
            key={item.proposalId}
            item={item}
            taskTitle={
              state?.delegations.find((entry) => entry.delegationId === item.delegationId)?.title ??
              null
            }
            canApproveMatter={target.kind === 'local'}
            busyDecision={decisions.busyDecision(item.proposalId)}
            note={decisions.note(item.proposalId)}
            onNoteChange={(note) => decisions.setNote(item.proposalId, note)}
            onDecide={(decision, scope) => void decisions.decide(item, decision, scope)}
          />
        ))}
      </div>
    </div>
  )
}

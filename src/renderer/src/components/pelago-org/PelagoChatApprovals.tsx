// The approvals an employee is waiting for in this chat, right above the message box: the owner answers
// where the work stopped, without looking for it on another page. What a manager answers is listed below.
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { parsePelagoApprovalPayload } from '../../../../shared/ztc-bots/pelago-approval-request-kind'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { PelagoAnsweredTools } from './PelagoAnsweredTools'
import { PelagoApprovalRequestRow } from './PelagoApprovalRequestRow'
import { orgBotNames, PelagoManagerApprovals } from './PelagoManagerApprovals'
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
  const ofThisChat = (proposal: PelagoGovernanceProposalRecord): boolean => {
    const payload = parsePelagoApprovalPayload(proposal.payloadJson)
    // What a sub-agent asks stops the main agent's work here just the same.
    return payload?.sessionId === sessionId || payload?.mainSessionId === sessionId
  }
  const waiting = (state?.pendingProposals ?? []).filter(ofThisChat)
  const withManager = (state?.managerApprovals ?? []).filter(ofThisChat)
  // The tools of a company are kept on this computer only.
  const answered =
    target.kind === 'local' ? (
      <PelagoAnsweredTools
        sessionId={sessionId}
        waiting={state ? waiting : null}
        isAlone={waiting.length === 0 && withManager.length === 0}
      />
    ) : null
  if (waiting.length === 0 && withManager.length === 0) {
    return answered
  }
  return (
    <div
      role="group"
      aria-label={
        waiting.length > 0
          ? t('ztc.org.proposals.chatGroup', 'Waiting for your approval')
          : t('ztc.org.managerApprovals.title', 'A manager is answering')
      }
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
            onDecide={(...answer) => void decisions.decide(item, ...answer)}
          />
        ))}
        <PelagoManagerApprovals
          target={target}
          approvals={withManager}
          botNameById={orgBotNames(state?.tree)}
          delegations={state?.delegations}
          onChanged={refresh}
        />
        {answered}
      </div>
    </div>
  )
}

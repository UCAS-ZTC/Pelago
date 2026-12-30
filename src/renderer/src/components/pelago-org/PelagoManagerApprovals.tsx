// Requests an employee's manager is answering. The owner sees them here and can answer any of them first.
import { useState } from 'react'
import { UserCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import type { OrgTreeNode } from '../../../../shared/ztc-bots/pelago-org-tree'
import { PelagoApprovalRequestRow } from './PelagoApprovalRequestRow'
import { approvalFourLines } from './pelago-approval-boundary-ui'
import { approvalHeadline } from './pelago-approval-copy'
import { formatGovernanceDateTime } from './pelago-governance-format'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import { usePelagoProposalDecisions } from './use-pelago-proposal-decision'

export function orgBotNames(tree: readonly OrgTreeNode[] | undefined): ReadonlyMap<string, string> {
  const names = new Map<string, string>()
  const add = (nodes: readonly OrgTreeNode[]): void => {
    for (const node of nodes) {
      names.set(node.botId, node.name)
      add(node.children)
    }
  }
  add(tree ?? [])
  return names
}

export function PelagoManagerApprovals({
  target,
  approvals,
  botNameById,
  delegations,
  onChanged
}: {
  target: PelagoOrgRpcTarget
  approvals: readonly PelagoGovernanceProposalRecord[] | undefined
  botNameById: ReadonlyMap<string, string>
  delegations?: readonly Pick<PelagoDelegationRecord, 'delegationId' | 'title'>[]
  onChanged: () => Promise<void>
}): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const decisions = usePelagoProposalDecisions(target, onChanged)
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set())
  if (!approvals || approvals.length === 0) {
    return null
  }
  return (
    <section
      data-pelago-manager-approvals=""
      aria-label={t('ztc.org.managerApprovals.title', 'A manager is answering')}
      className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-background/70 px-3 py-2"
    >
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2 text-xs font-medium text-foreground">
          <UserCheck className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 truncate">
            {t('ztc.org.managerApprovals.title', 'A manager is answering')}
          </span>
        </div>
        <p className="mt-0.5 text-2xs text-muted-foreground">
          {t(
            'ztc.org.managerApprovals.desc',
            'You do not need to do anything. You are asked only if the manager passes it on or does not answer in time.'
          )}
        </p>
      </div>
      {approvals.map((item) => {
        const taskTitle =
          delegations?.find((entry) => entry.delegationId === item.delegationId)?.title ?? null
        const four = approvalFourLines(item, taskTitle, t)
        return openIds.has(item.proposalId) ? (
          <PelagoApprovalRequestRow
            key={item.proposalId}
            item={item}
            taskTitle={taskTitle}
            canApproveMatter={target.kind === 'local'}
            busyDecision={decisions.busyDecision(item.proposalId)}
            note={decisions.note(item.proposalId)}
            onNoteChange={(note) => decisions.setNote(item.proposalId, note)}
            onDecide={(...answer) => void decisions.decide(item, ...answer)}
          />
        ) : (
          <div
            key={item.proposalId}
            data-pelago-manager-approval-id={item.proposalId}
            className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2"
          >
            <div className="min-w-0 flex-1 basis-40">
              <div className="break-words text-xs text-foreground">{approvalHeadline(item, t)}</div>
              {four ? (
                <div className="mt-0.5 break-words text-2xs text-foreground/90">
                  {four.crossing}
                </div>
              ) : null}
              {four?.hasEmployeeReason ? (
                <div className="mt-0.5 line-clamp-2 break-words text-2xs text-muted-foreground">
                  {four.reason}
                </div>
              ) : null}
              <div className="mt-0.5 text-2xs text-muted-foreground tabular-nums">
                {t('ztc.org.managerApprovals.waitingFor', 'Waiting for {{name}}', {
                  name:
                    botNameById.get(item.approverBotId ?? '') ??
                    t('ztc.org.managerApprovals.someManager', 'the manager')
                })}
                {' \u00b7 '}
                {formatGovernanceDateTime(item.createdAt, locale)}
              </div>
            </div>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => setOpenIds((open) => new Set(open).add(item.proposalId))}
            >
              {t('ztc.org.managerApprovals.answerMyself', 'Answer it myself')}
            </Button>
          </div>
        )
      })}
    </section>
  )
}

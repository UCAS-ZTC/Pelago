// Pending Owner approval proposals (Mode C / high-risk Mode A) and Bot Governance Audit log with 1-click rollback.
import { useEffect, useRef, useState } from 'react'
import { ShieldQuestion } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { isScreenAskConflictRpcError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { computeScreenAskIdForProposal } from '../../../../shared/approvals/screen-ask-id'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord
} from '../../../../shared/ztc-bots/pelago-governance-contract'
import { PelagoApprovalRequestRow } from './PelagoApprovalRequestRow'
import { PelagoGovernanceAuditCard } from './PelagoGovernanceAuditCard'
import {
  decidePelagoProposal,
  type PelagoApprovalScope,
  type PelagoOrgRpcTarget
} from './pelago-org-client'

export { canRollbackAuditEntry } from './PelagoGovernanceAuditCard'

export type PelagoProposalsAndAuditSections = 'all' | 'proposals' | 'audit'

export function PelagoProposalsAndAuditCard({
  target,
  proposals,
  audits,
  delegations,
  sections = 'all',
  onChanged
}: {
  target: PelagoOrgRpcTarget
  proposals: readonly PelagoGovernanceProposalRecord[]
  audits: readonly PelagoGovernanceAuditRecord[]
  /** Names the task each request belongs to. */
  delegations?: readonly Pick<PelagoDelegationRecord, 'delegationId' | 'title'>[]
  sections?: PelagoProposalsAndAuditSections
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [busyDecisionById, setBusyDecisionById] = useState<
    ReadonlyMap<string, 'approved' | 'rejected'>
  >(() => new Map())
  const busyIdsRef = useRef<Set<string>>(new Set())
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const [proposalNotes, setProposalNotes] = useState<Record<string, string>>({})

  const handleDecide = async (
    proposal: PelagoGovernanceProposalRecord,
    decision: 'approved' | 'rejected',
    scope?: PelagoApprovalScope
  ) => {
    const { proposalId } = proposal
    if (busyIdsRef.current.has(proposalId)) {
      return
    }
    busyIdsRef.current.add(proposalId)
    setBusyDecisionById((prev) => {
      const next = new Map(prev)
      next.set(proposalId, decision)
      return next
    })
    await runWithFinally(
      async () => {
        try {
          const note = proposalNotes[proposalId]?.trim()
          await decidePelagoProposal(
            {
              proposalId,
              decision,
              ...(scope ? { scope } : {}),
              expectedScreenAskId: computeScreenAskIdForProposal(proposal),
              ...(note ? { note } : {})
            },
            target
          )
          if (mountedRef.current) {
            setProposalNotes((prev) => {
              const copy = { ...prev }
              delete copy[proposalId]
              return copy
            })
          }
          toast.success(
            scope === 'matter'
              ? t('ztc.org.matter.approvedToast', 'Approved for the whole matter.')
              : decision === 'approved'
              ? t('ztc.org.proposals.approvedToast', 'Proposal approved and applied.')
              : t('ztc.org.proposals.rejectedToast', 'Proposal rejected.')
          )
          await Promise.resolve(onChanged()).catch(() => undefined)
        } catch (err) {
          if (isScreenAskConflictRpcError(err)) {
            await Promise.resolve(onChanged()).catch(() => undefined)
            toast.error(
              t(
                'ztc.org.proposals.staleConflictToast',
                'Approval prompt changed or expired (409 conflict) — refreshed list to prevent approving the wrong command.'
              )
            )
            return
          }
          toast.error(
            err instanceof Error ? err.message : t('ztc.org.actionFailed', 'Action failed.')
          )
        }
      },
      () => {
        busyIdsRef.current.delete(proposalId)
        if (mountedRef.current) {
          setBusyDecisionById((prev) => {
            if (!prev.has(proposalId)) {
              return prev
            }
            const next = new Map(prev)
            next.delete(proposalId)
            return next
          })
        }
      }
    )
  }

  if (sections === 'audit') {
    return (
      <div className="@container min-w-0">
        <PelagoGovernanceAuditCard target={target} audits={audits} onChanged={onChanged} />
      </div>
    )
  }

  if (sections === 'proposals' && proposals.length === 0) {
    return (
      <div
        data-pelago-proposals-empty-strip=""
        className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-border bg-background/70 px-3 py-2"
      >
        <div className="flex min-w-0 items-center gap-2">
          <ShieldQuestion className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate text-xs font-medium text-muted-foreground">
            {t('ztc.org.proposals.emptyCompact', 'No pending governance proposals')}
          </span>
        </div>
        <Badge variant="secondary" className="shrink-0">
          0
        </Badge>
      </div>
    )
  }

  const proposalsCard = (
    <Card size="sm" className="min-w-0 overflow-hidden">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <ShieldQuestion className="size-4 shrink-0 text-status-warning-text" aria-hidden />
            <div className="min-w-0">
              <CardTitle>
                {t('ztc.org.proposals.title', 'Pending Governance & Execution Approvals')}
              </CardTitle>
              <CardDescription>
                {t(
                  'ztc.org.proposals.desc',
                  'High-risk actions (Mode A) or file edits, terminal commands, external MCP tools & org changes (Mode C) appear here and on IM for 1-click approval.'
                )}
              </CardDescription>
            </div>
          </div>
          <Badge variant={proposals.length > 0 ? 'default' : 'secondary'}>{proposals.length}</Badge>
        </div>
      </CardHeader>
      <CardContent>
        <div className="scrollbar-sleek flex min-w-0 max-h-[32rem] flex-col gap-2 overflow-x-hidden overflow-y-auto">
          {proposals.length === 0 ? (
            <p className="py-3 text-center text-xs text-muted-foreground">
              {t('ztc.org.proposals.empty', 'No pending approvals awaiting your decision.')}
            </p>
          ) : (
            proposals.map((item) => (
              <PelagoApprovalRequestRow
                key={item.proposalId}
                item={item}
                taskTitle={
                  item.delegationId
                    ? (delegations?.find((d) => d.delegationId === item.delegationId)?.title ?? null)
                    : null
                }
                canApproveMatter={target.kind === 'local'}
                busyDecision={busyDecisionById.get(item.proposalId) ?? null}
                note={proposalNotes[item.proposalId] ?? ''}
                onNoteChange={(note) =>
                  setProposalNotes((prev) => ({ ...prev, [item.proposalId]: note }))
                }
                onDecide={(decision, scope) => void handleDecide(item, decision, scope)}
              />
            ))
          )}
        </div>
      </CardContent>
    </Card>
  )

  if (sections === 'proposals') {
    return <div className="@container min-w-0">{proposalsCard}</div>
  }

  return (
    <div className="@container min-w-0">
      <div className="grid min-w-0 grid-cols-1 gap-3 @3xl:grid-cols-2">
        {proposalsCard}
        <PelagoGovernanceAuditCard target={target} audits={audits} onChanged={onChanged} />
      </div>
    </div>
  )
}

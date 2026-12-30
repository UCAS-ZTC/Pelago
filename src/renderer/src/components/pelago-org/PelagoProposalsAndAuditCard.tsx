// Pending Owner approval proposals (Mode C / high-risk Mode A) and Bot Governance Audit log with 1-click rollback.
import { useEffect, useRef, useState } from 'react'
import { ShieldQuestion } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord
} from '../../../../shared/ztc-bots/pelago-governance-contract'
import { PelagoApprovalRequestRow } from './PelagoApprovalRequestRow'
import { PelagoGovernanceAuditCard } from './PelagoGovernanceAuditCard'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import {
  consumePelagoOrgItemFocus,
  usePendingPelagoOrgItemFocus
} from './pelago-org-rail-navigation'
import { usePelagoProposalDecisions } from './use-pelago-proposal-decision'

const HIGHLIGHT_MS = 4_000

export { canRollbackAuditEntry } from './PelagoGovernanceAuditCard'

export type PelagoProposalsAndAuditSections = 'all' | 'proposals' | 'audit'

export function PelagoProposalsAndAuditCard({
  target,
  proposals,
  audits,
  delegations,
  botNameById,
  sections = 'all',
  onChanged
}: {
  target: PelagoOrgRpcTarget
  proposals: readonly PelagoGovernanceProposalRecord[]
  audits: readonly PelagoGovernanceAuditRecord[]
  /** Names the task each request belongs to. */
  delegations?: readonly Pick<PelagoDelegationRecord, 'delegationId' | 'title'>[]
  /** Names the manager who approved a change. */
  botNameById?: ReadonlyMap<string, string>
  sections?: PelagoProposalsAndAuditSections
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const decisions = usePelagoProposalDecisions(target, onChanged)
  const [highlightedId, setHighlightedId] = useState<string | null>(null)
  const [scrollRequest, setScrollRequest] = useState<{ id: string; nonce: number } | null>(null)
  const rowRefs = useRef(new Map<string, HTMLDivElement | null>())
  const itemFocus = usePendingPelagoOrgItemFocus()

  useEffect(() => {
    if (sections === 'audit' || itemFocus?.kind !== 'proposal') {
      return
    }
    if (!proposals.some((entry) => entry.proposalId === itemFocus.id)) {
      return
    }
    const targetId = itemFocus.id
    setHighlightedId(targetId)
    setScrollRequest({ id: targetId, nonce: itemFocus.nonce })
    consumePelagoOrgItemFocus(itemFocus.nonce)
  }, [itemFocus, proposals, sections])

  useEffect(() => {
    if (!scrollRequest) {
      return
    }
    const raf = requestAnimationFrame(() => {
      rowRefs.current.get(scrollRequest.id)?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    })
    return () => cancelAnimationFrame(raf)
  }, [scrollRequest])

  useEffect(() => {
    if (!highlightedId) {
      return
    }
    const timer = setTimeout(() => setHighlightedId(null), HIGHLIGHT_MS)
    return () => clearTimeout(timer)
  }, [highlightedId])

  if (sections === 'audit') {
    return (
      <div className="@container min-w-0">
        <PelagoGovernanceAuditCard
          target={target}
          audits={audits}
          botNameById={botNameById}
          onChanged={onChanged}
        />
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
            {t('ztc.org.proposals.emptyCompact', 'Nothing is waiting for your approval')}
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
                {t('ztc.org.proposals.title', 'Waiting for your approval')}
              </CardTitle>
              <CardDescription>
                {t(
                  'ztc.org.proposals.desc',
                  'Requests that need your own decision are listed here and sent to your chat apps. A manager answers first what managers may approve.'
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
              {t('ztc.org.proposals.empty', 'No pending governance proposals or execution requests.')}
            </p>
          ) : (
            proposals.map((item) => {
              const highlighted = highlightedId === item.proposalId
              return (
                <div
                  key={item.proposalId}
                  ref={(el) => {
                    if (el) {
                      rowRefs.current.set(item.proposalId, el)
                    } else {
                      rowRefs.current.delete(item.proposalId)
                    }
                  }}
                  data-pelago-proposal-id={item.proposalId}
                  data-pelago-proposal-highlighted={highlighted ? 'true' : undefined}
                  className={cn(
                    'rounded-xl transition-shadow',
                    highlighted && 'ring-2 ring-primary/50'
                  )}
                >
                  <PelagoApprovalRequestRow
                    item={item}
                    taskTitle={
                      item.delegationId
                        ? (delegations?.find((d) => d.delegationId === item.delegationId)?.title ?? null)
                        : null
                    }
                    canApproveMatter={target.kind === 'local'}
                    busyDecision={decisions.busyDecision(item.proposalId)}
                    note={decisions.note(item.proposalId)}
                    onNoteChange={(note) => decisions.setNote(item.proposalId, note)}
                    onDecide={(...answer) => void decisions.decide(item, ...answer)}
                  />
                </div>
              )
            })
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
        <PelagoGovernanceAuditCard
          target={target}
          audits={audits}
          botNameById={botNameById}
          onChanged={onChanged}
        />
      </div>
    </div>
  )
}

// Pending Owner approval proposals (Mode C / high-risk Mode A) and Bot Governance Audit log with 1-click rollback.
import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, ChevronDown, ChevronUp, Loader2, ShieldQuestion, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { isScreenAskConflictRpcError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { computeScreenAskIdForProposal } from '../../../../shared/approvals/screen-ask-id'
import type {
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord
} from '../../../../shared/ztc-bots/pelago-governance-contract'
import { PelagoGovernanceAuditCard } from './PelagoGovernanceAuditCard'
import {
  extractStagedWritePreview,
  PelagoStagedWriteDiffPreview
} from './PelagoStagedWriteDiffPreview'
import {
  extractExecutionProposalPreview,
  formatGovernanceDateTime,
  formatGovernanceReason,
  formatGovernanceRecordDisplay,
  formatPrettyJson,
  isGovernanceProposalIrreversible
} from './pelago-governance-format'
import { decidePelagoProposal, type PelagoOrgRpcTarget } from './pelago-org-client'

export { canRollbackAuditEntry } from './PelagoGovernanceAuditCard'

export type PelagoProposalsAndAuditSections = 'all' | 'proposals' | 'audit'

export function PelagoProposalsAndAuditCard({
  target,
  proposals,
  audits,
  sections = 'all',
  onChanged
}: {
  target: PelagoOrgRpcTarget
  proposals: readonly PelagoGovernanceProposalRecord[]
  audits: readonly PelagoGovernanceAuditRecord[]
  sections?: PelagoProposalsAndAuditSections
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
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
  const [expandedProposalId, setExpandedProposalId] = useState<string | null>(null)
  const [proposalNotes, setProposalNotes] = useState<Record<string, string>>({})

  const handleDecide = async (
    proposal: PelagoGovernanceProposalRecord,
    decision: 'approved' | 'rejected'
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
            decision === 'approved'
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
        <div className="scrollbar-sleek flex min-w-0 max-h-96 flex-col gap-2 overflow-x-hidden overflow-y-auto">
          {proposals.length === 0 ? (
            <p className="py-3 text-center text-xs text-muted-foreground">
              {t('ztc.org.proposals.empty', 'No pending approvals awaiting your decision.')}
            </p>
          ) : (
            proposals.map((item) => {
              const busyDecision = busyDecisionById.get(item.proposalId) ?? null
              const busy = busyDecision !== null
              const expanded = expandedProposalId === item.proposalId
              const display = formatGovernanceRecordDisplay(item, t)
              const irreversible = isGovernanceProposalIrreversible(item)
              const execPreview = extractExecutionProposalPreview(item)
              const hasStagedDiff = extractStagedWritePreview(item).length > 0
              const localizedReason = formatGovernanceReason(item.reason, irreversible, t)
              return (
                <div
                  key={item.proposalId}
                  data-pelago-proposal-id={item.proposalId}
                  className="flex shrink-0 min-w-0 flex-col gap-1.5 overflow-hidden rounded-lg border border-border bg-muted/20 p-2.5"
                >
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
                      <Badge variant="outline" className="max-w-full">
                        <span className="truncate">{display.actionLabel}</span>
                      </Badge>
                      {irreversible ? (
                        <Badge variant="warning" data-pelago-irreversible-badge="">
                          {t('ztc.org.proposals.irreversibleShort', 'Irreversible')}
                        </Badge>
                      ) : null}
                      <span className="max-w-full truncate text-xs font-semibold text-foreground">
                        {item.actorBotName}
                      </span>
                      <span className="text-2xs text-muted-foreground tabular-nums">
                        {formatGovernanceDateTime(item.createdAt, locale)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        aria-expanded={expanded}
                        onClick={() => setExpandedProposalId(expanded ? null : item.proposalId)}
                      >
                        {expanded ? (
                          <ChevronUp className="size-3" aria-hidden />
                        ) : (
                          <ChevronDown className="size-3" aria-hidden />
                        )}
                        <span>
                          {expanded
                            ? t('ztc.org.proposals.hideDetails', 'Hide')
                            : t('ztc.org.proposals.inspect', 'Inspect')}
                        </span>
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="default"
                        disabled={busy}
                        onClick={() => void handleDecide(item, 'approved')}
                      >
                        {busyDecision === 'approved' ? (
                          <Loader2
                            className="size-3 animate-spin motion-reduce:animate-none"
                            aria-hidden
                          />
                        ) : (
                          <Check className="size-3" aria-hidden />
                        )}
                        <span>
                          {hasStagedDiff
                            ? t('ztc.org.proposals.approveAndActivate', 'Approve & Activate')
                            : t('ztc.org.proposals.approve', 'Approve')}
                        </span>
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void handleDecide(item, 'rejected')}
                      >
                        {busyDecision === 'rejected' ? (
                          <Loader2
                            className="size-3 animate-spin motion-reduce:animate-none"
                            aria-hidden
                          />
                        ) : (
                          <X className="size-3" aria-hidden />
                        )}
                        <span>{t('ztc.org.proposals.reject', 'Reject')}</span>
                      </Button>
                    </div>
                  </div>
                  <div className="min-w-0 break-words text-xs text-foreground">
                    {display.summary}
                  </div>
                  {irreversible ? (
                    <div className="flex items-start gap-1.5 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2 py-1 text-3xs text-[var(--status-warning-text)]">
                      <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
                      <span className="min-w-0 break-words">
                        {t(
                          'ztc.org.proposals.irreversibleWarn',
                          'Irreversible external or terminal action — cannot be automatically rolled back. Please double-check before approving.'
                        )}
                      </span>
                    </div>
                  ) : null}
                  {execPreview ? (
                    <pre className="scrollbar-sleek max-h-20 overflow-x-auto overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-background/80 px-2 py-1 font-mono text-3xs text-foreground">
                      {execPreview}
                    </pre>
                  ) : null}
                  {hasStagedDiff ? <PelagoStagedWriteDiffPreview proposal={item} /> : null}
                  {localizedReason ? (
                    <div className="min-w-0 break-words text-2xs text-muted-foreground">
                      {localizedReason}
                    </div>
                  ) : null}
                  {expanded ? (
                    <div className="mt-1 flex min-w-0 flex-col gap-2 border-t border-border/60 pt-2">
                      <div className="flex flex-wrap gap-2 text-2xs text-muted-foreground">
                        <span className="break-words">
                          {t('ztc.org.proposals.targetLabel', 'Target: {{target}}', {
                            target: item.targetId
                          })}
                        </span>
                        {item.delegationId ? (
                          <span className="break-words font-mono">{item.delegationId}</span>
                        ) : null}
                      </div>
                      {(() => {
                        try {
                          const p = JSON.parse(item.payloadJson || '{}') as { diffPreview?: string }
                          if (item.action === 'exec.a2a_invoke' && typeof p.diffPreview === 'string' && p.diffPreview.trim()) {
                            return (
                              <pre className="scrollbar-sleek max-h-60 overflow-x-auto overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border/60 bg-background/80 p-2 font-mono text-2xs text-foreground">
                                {p.diffPreview}
                              </pre>
                            )
                          }
                        } catch {
                          // Fall back to formatted payload below.
                        }
                        return null
                      })()}
                      <pre className="scrollbar-sleek max-h-48 overflow-x-auto overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-background/80 p-2 font-mono text-2xs text-foreground">
                        {formatPrettyJson(item.payloadJson)}
                      </pre>
                      <Input
                        density="compact"
                        value={proposalNotes[item.proposalId] ?? ''}
                        onChange={(e) =>
                          setProposalNotes((prev) => ({
                            ...prev,
                            [item.proposalId]: e.target.value
                          }))
                        }
                        aria-label={t(
                          'ztc.org.proposals.notePlaceholder',
                          'Optional decision note…'
                        )}
                        placeholder={t(
                          'ztc.org.proposals.notePlaceholder',
                          'Optional decision note…'
                        )}
                      />
                    </div>
                  ) : null}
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
        <PelagoGovernanceAuditCard target={target} audits={audits} onChanged={onChanged} />
      </div>
    </div>
  )
}

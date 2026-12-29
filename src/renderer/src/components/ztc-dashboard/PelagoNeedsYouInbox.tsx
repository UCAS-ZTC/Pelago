// Cross-app Unified Needs-You Inbox (Governance Approvals, Delegations, Access Requests, Bot Items, Live Coding Agents).
import { useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { openWorktreeDiffInEngineeringMode } from '@/pelago-shell/pelago-engineering-review-jump'
import { isScreenAskConflictRpcError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { PelagoCodeDeliverySummary } from '../../../../shared/ztc-bots/pelago-code-delivery-contract'
import { partitionAttentionTriage } from '../../../../shared/ztc-bots/pelago-attention-triage'
import {
  decidePelagoProposal,
  resolveExternalCliAskRpc,
  type PelagoApprovalScope,
  type PelagoOrgRpcTarget,
  type PelagoOrgStateSnapshot
} from '../pelago-org/pelago-org-client'
import { PelagoDelegationResultDialog } from '../pelago-org/PelagoDelegationResultDialog'
import { usePelagoDelegationActions } from '../pelago-org/use-pelago-delegation-actions'
import { PelagoWorkflowDraftDialog } from '../pelago-workflows/PelagoWorkflowDraftDialog'
import { workflowGateAsk } from '../pelago-org/pelago-workflow-gate-ask'
import { companyToolAsk } from '../pelago-org/pelago-company-tool-ask'
import {
  PelagoNeedsYouFilterBar,
  PelagoNeedsYouQuietFold
} from './PelagoNeedsYouQuietFold'
import { PelagoNeedsYouRow } from './PelagoNeedsYouRow'
import { PelagoRestartCheckInboxRow } from './PelagoRestartCheckInboxRow'
import { activatePelagoNeedsYouItem } from './pelago-needs-you-inbox-actions'
import { filterPelagoNeedsYouItems, type PelagoNeedsYouFilter } from './pelago-needs-you-inbox-items'
import { usePelagoTriageLocalState } from './pelago-triage-snooze-store'
import { usePelagoNeedsYouInbox, type PelagoNeedsYouItem } from './use-pelago-needs-you-inbox'
import { usePelagoNeedsYouTriageActions } from './use-pelago-needs-you-triage-actions'

function isNestedInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  return Boolean(
    target.closest('button, a, input, textarea, select, [contenteditable="true"], [role="button"]')
  )
}

export function PelagoNeedsYouInbox({
  hostId,
  bots,
  orgState,
  target,
  refreshSeq,
  bentoCompanion = false,
  onNavigateSection,
  onRefreshOrg
}: {
  hostId: ExecutionHostId
  bots: readonly Bot[]
  orgState: PelagoOrgStateSnapshot | null
  target: PelagoOrgRpcTarget
  refreshSeq: number
  bentoCompanion?: boolean
  onNavigateSection: (section: ZtcDashboardSection) => void
  onRefreshOrg: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const { items, dashboardCards, refreshBotItems } = usePelagoNeedsYouInbox({ hostId, target, bots, orgState })
  const triageLocal = usePelagoTriageLocalState()
  const partitioned = useMemo(
    () =>
      partitionAttentionTriage(items, {
        settledItemIds: triageLocal.settledItemIds,
        snoozedUntilById: triageLocal.snoozedUntilById
      }),
    [items, triageLocal.settledItemIds, triageLocal.snoozedUntilById]
  )
  const visibleItems = useMemo(
    () => [...partitioned.attention, ...partitioned.items],
    [partitioned.attention, partitioned.items]
  )
  const { settleAllProgressItems, settleSingleItem, snoozeItem } = usePelagoNeedsYouTriageActions({
    progressItems: partitioned.items,
    refreshBotItems
  })
  const [filter, setFilter] = useState<PelagoNeedsYouFilter>('all')
  const [quietExpanded, setQuietExpanded] = useState(false)
  const [selectedIdx, setSelectedIdx] = useState(0)
  const [detailsId, setDetailsId] = useState<string | null>(null)
  const delegationActions = usePelagoDelegationActions(target, onRefreshOrg)
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set())
  const busyIdsRef = useRef<Set<string>>(new Set())
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (refreshSeq > 0) {
      void refreshBotItems()
    }
  }, [refreshBotItems, refreshSeq])

  const { attentionCount, itemsCount, govCount, botCount, agentCount, effectiveFilter, filtered } =
    useMemo(() => filterPelagoNeedsYouItems(visibleItems, filter), [filter, visibleItems])

  const safeIdx = filtered.length === 0 ? 0 : Math.min(selectedIdx, filtered.length - 1)

  const markBusy = (id: string, busy: boolean) => {
    if (busy) {
      busyIdsRef.current.add(id)
    } else {
      busyIdsRef.current.delete(id)
    }
    if (!mountedRef.current) {
      return
    }
    setBusyIds(new Set(busyIdsRef.current))
  }

  const selectFilter = (next: PelagoNeedsYouFilter) => {
    setFilter(next)
    setSelectedIdx(0)
  }

  const reportApprovalError = async (err: unknown) => {
    await onRefreshOrg().catch(() => undefined)
    const raw = err instanceof Error ? err.message : ''
    toast.error(
      isScreenAskConflictRpcError(err)
        ? t(
            'ztc.org.proposals.staleConflictToast',
            'Approval prompt changed or expired (409 conflict) — refreshed list to prevent approving the wrong command.'
          )
        : raw || t('ztc.org.actionFailed', 'Action failed.')
    )
  }

  const runDecision = async (key: string, successToast: string, execute: () => Promise<unknown>) => {
    if (busyIdsRef.current.has(key)) { return }
    markBusy(key, true)
    await runWithFinally(
      async () => {
        try {
          await execute()
          await onRefreshOrg()
          toast.success(successToast)
        } catch (err) {
          await reportApprovalError(err)
        }
      },
      () => markBusy(key, false)
    )
  }

  const decideProposal = (
    proposalId: string,
    decision: 'approved' | 'rejected',
    expectedScreenAskId?: string,
    scope?: PelagoApprovalScope
  ) => {
    const proposal = orgState?.pendingProposals.find((entry) => entry.proposalId === proposalId)
    const gate = proposal ? (workflowGateAsk(proposal, t) ?? companyToolAsk(proposal, t)) : null
    return runDecision(
      `approval:${proposalId}`,
      gate
        ? decision === 'approved' ? gate.approvedToast : gate.rejectedToast
        : scope === 'address'
        ? t('ztc.org.matter.addressToast', 'Approved. You are not asked about this address again.')
        : scope === 'matter'
        ? t('ztc.org.matter.approvedToast', 'Approved for the whole matter.')
        : decision === 'approved'
        ? t('ztc.org.proposals.approvedToast', 'Approved. It is being carried out.')
        : t('ztc.org.proposals.rejectedToast', 'Approval request rejected.'),
      () => decidePelagoProposal({ proposalId, decision, expectedScreenAskId, ...(scope ? { scope } : {}) }, target)
    )
  }

  const resolveCliAsk = (askId: string, decision: 'allow' | 'deny', expectedScreenAskId: string) =>
    runDecision(
      `cli-ask:${askId}`,
      decision === 'allow'
        ? t('ztc.org.externalCli.allowedToast', 'CLI tool call allowed.')
        : t('ztc.org.externalCli.deniedToast', 'CLI tool call denied.'),
      () => resolveExternalCliAskRpc({ askId, decision, expectedScreenAskId }, target)
    )

  const reviewCodeDelivery = async (
    itemId: string,
    codeDelivery: PelagoCodeDeliverySummary,
    assigneeBotId: string
  ) => {
    if (busyIdsRef.current.has(itemId)) {
      return
    }
    markBusy(itemId, true)
    await runWithFinally(
      async () => {
        const opened = await openWorktreeDiffInEngineeringMode({
          codeDelivery,
          hostId,
          bindBotId: assigneeBotId
        }).catch(() => false)
        if (!opened) {
          toast.error(
            t(
              'pelago.org.delegation.reviewInEngineeringFailed',
              'Could not open that code branch in Engineering Mode — the worktree may have been removed.'
            )
          )
        }
      },
      () => markBusy(itemId, false)
    )
  }

  const openItemPlace = (item: PelagoNeedsYouItem) =>
    activatePelagoNeedsYouItem({ item, hostId, bots, dashboardCards, onNavigateSection, t })
  const activateItem = async (item: PelagoNeedsYouItem) => {
    if (item.kind === 'delegation' || item.kind === 'workflow-draft') {
      setDetailsId(item.id)
      return
    }
    await openItemPlace(item)
  }
  const shown = detailsId ? items.find((item) => item.id === detailsId) : undefined
  const detailsDialog =
    shown?.kind === 'delegation' ? (
      <PelagoDelegationResultDialog
        key={shown.id}
        item={shown.delegation}
        assigneeName={
          bots.find((bot) => bot.id === shown.delegation.assigneeBotId)?.name ??
          shown.delegation.assigneeBotId
        }
        target={target}
        busy={delegationActions.busyIds.has(shown.delegation.delegationId)}
        onAction={(action, feedback) => delegationActions.act(shown.delegation, action, feedback)}
        onCodeAccepted={() => void onRefreshOrg()}
        onOpenOrganization={() => {
          setDetailsId(null)
          void openItemPlace(shown)
        }}
        onClose={() => setDetailsId(null)}
      />
    ) : shown?.kind === 'workflow-draft' ? (
      <PelagoWorkflowDraftDialog
        draft={shown.draft}
        hostId={hostId}
        target={target}
        bots={bots}
        onClose={() => setDetailsId(null)}
      />
    ) : null

  const handleKeyDown = (event: React.KeyboardEvent<HTMLUListElement>) => {
    if (
      event.defaultPrevented ||
      filtered.length === 0 ||
      isNestedInteractiveTarget(event.target)
    ) {
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'j') {
      event.preventDefault()
      setSelectedIdx((idx) => Math.min(filtered.length - 1, Math.min(idx, filtered.length - 1) + 1))
    } else if (event.key === 'ArrowUp' || event.key === 'k') {
      event.preventDefault()
      setSelectedIdx((idx) => Math.max(0, Math.min(idx, filtered.length - 1) - 1))
    } else if (event.key === 'Enter') {
      const active = filtered[safeIdx]
      if (active) {
        event.preventDefault()
        void activateItem(active)
      }
    }
  }

  if (visibleItems.length === 0) {
    return (
      <div className="flex flex-col gap-1.5">
        <div
          className={
            bentoCompanion
              ? 'flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-2.5 text-xs text-muted-foreground shadow-xs'
              : 'flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-3.5 py-2 text-xs text-muted-foreground'
          }
        >
          <div className="flex min-w-0 items-center gap-2">
            <CheckCircle2 className="size-3.5 shrink-0 text-status-success" />
            <span className="leading-snug">
              {t(
                'ztc.home.inbox.allClear',
                'All clear — no pending approvals, bot questions, or blocked coding agents.'
              )}
            </span>
          </div>
          <span className="shrink-0 text-2xs tabular-nums">
            {t('ztc.home.inbox.zeroPending', '0 pending')}
          </span>
        </div>
        <PelagoNeedsYouQuietFold
          quietItems={partitioned.quiet}
          expanded={quietExpanded}
          onToggle={() => setQuietExpanded((prev) => !prev)}
          onActivateItem={(item) => void activateItem(item)}
        />
        {detailsDialog}
      </div>
    )
  }

  return (
    <section
      aria-label={t('ztc.home.inbox.title', 'Needs You')}
      className={
        bentoCompanion
          ? 'flex flex-1 flex-col gap-2 rounded-xl border border-border bg-card p-3.5 shadow-xs'
          : 'flex flex-col gap-2 rounded-xl border border-border bg-card p-3.5 shadow-xs'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-foreground">
            {t('ztc.home.inbox.title', 'Needs You')}
          </span>
          <Badge variant="default">{visibleItems.length}</Badge>
          {!bentoCompanion ? (
            <span className="hidden text-2xs text-muted-foreground sm:inline">
              {t('ztc.home.inbox.keyboardHint', '↑/↓ select · Enter open')}
            </span>
          ) : null}
        </div>
        <PelagoNeedsYouFilterBar
          totalCount={visibleItems.length}
          attentionCount={attentionCount}
          itemsCount={itemsCount}
          govCount={govCount}
          botCount={botCount}
          agentCount={agentCount}
          effectiveFilter={effectiveFilter}
          onSelectFilter={selectFilter}
          onSettleAll={settleAllProgressItems}
        />
      </div>

      <ul
        tabIndex={0}
        aria-label={t('ztc.home.inbox.title', 'Needs You')}
        onKeyDown={handleKeyDown}
        className={
          bentoCompanion
            ? 'scrollbar-sleek flex max-h-96 flex-col divide-y divide-border/60 overflow-y-auto rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring'
            : 'flex flex-col divide-y divide-border/60 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring'
        }
      >
        {filtered.map((item, idx) =>
          item.kind === 'restart-check' ? (
            <PelagoRestartCheckInboxRow
              key={item.id} findings={item.findings} hostId={hostId} target={target}
              selected={idx === safeIdx} onFocusRow={() => setSelectedIdx(idx)}
              onNavigateSection={onNavigateSection} onRefreshOrg={onRefreshOrg}
            />
          ) : (
            <PelagoNeedsYouRow
            key={item.id}
            item={item}
            selected={idx === safeIdx}
            busy={
              busyIds.has(item.id) ||
              (item.kind === 'delegation' &&
                delegationActions.busyIds.has(item.delegation.delegationId))
            }
            canOpenLocalFile={target.kind === 'local'}
            canOpenEngineeringReview={hostId === LOCAL_EXECUTION_HOST_ID}
            canApproveMatter={hostId === LOCAL_EXECUTION_HOST_ID}
            onFocusRow={() => setSelectedIdx(idx)}
            onActivate={() => {
              setSelectedIdx(idx)
              void activateItem(item)
            }}
            onDecideProposal={(id, decision, expectedScreenAskId, scope) =>
              void decideProposal(id, decision, expectedScreenAskId, scope)
            }
            onResolveExternalCliAsk={(askId, decision, expectedScreenAskId) =>
              void resolveCliAsk(askId, decision, expectedScreenAskId)
            }
            onAcceptDelegation={(delegation) => void delegationActions.act(delegation, 'accept')}
            onSendBackDelegation={(delegation, feedback) =>
              delegationActions.act(delegation, 'reject', feedback)
            }
            onReviewCodeDelivery={(delivery, botId) =>
              void reviewCodeDelivery(item.id, delivery, botId)
            }
            onSnoozeItem={(targetItem) => void snoozeItem(targetItem)}
            onSettleItem={settleSingleItem}
          />
          )
        )}
      </ul>
      <PelagoNeedsYouQuietFold
        quietItems={partitioned.quiet}
        expanded={quietExpanded}
        onToggle={() => setQuietExpanded((prev) => !prev)}
        onActivateItem={(item) => void activateItem(item)}
      />
      {detailsDialog}
    </section>
  )
}

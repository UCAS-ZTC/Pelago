// Cross-app Unified Needs-You Inbox (Governance Approvals, Delegations, Access Requests, Bot Items, Live Coding Agents).
import { useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { toast } from 'sonner'
import { revealDashboardAgent } from '@/components/dashboard/navigation/reveal-dashboard-agent'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { reviewAccessRequest } from '@/lib/bot-access-requests'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { runWithFinally } from '@/lib/run-with-finally'
import { openWorktreeDiffInEngineeringMode } from '@/pelago-shell/pelago-engineering-review-jump'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { PelagoCodeDeliverySummary } from '../../../../shared/ztc-bots/pelago-code-delivery-contract'
import {
  actOnPelagoDelegationRpc,
  decidePelagoProposal,
  resolveExternalCliAskRpc,
  type PelagoOrgRpcTarget,
  type PelagoOrgStateSnapshot
} from '../pelago-org/pelago-org-client'
import { requestPelagoOrgRailNavigation } from '../pelago-org/pelago-org-rail-navigation'
import { PelagoNeedsYouRow } from './PelagoNeedsYouRow'
import { filterPelagoNeedsYouItems, type PelagoNeedsYouFilter } from './pelago-needs-you-inbox-items'
import { usePelagoNeedsYouInbox, type PelagoNeedsYouItem } from './use-pelago-needs-you-inbox'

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
  const { items, refreshBotItems } = usePelagoNeedsYouInbox({ hostId, bots, orgState })
  const [filter, setFilter] = useState<PelagoNeedsYouFilter>('all')
  const [selectedIdx, setSelectedIdx] = useState(0)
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

  const { govCount, botCount, agentCount, effectiveFilter, filtered } = useMemo(
    () => filterPelagoNeedsYouItems(items, filter),
    [filter, items]
  )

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
    const isConflict = /409|screen_ask_conflict/i.test(raw)
    toast.error(
      isConflict
        ? t(
            'ztc.org.proposals.staleConflictToast',
            'Approval prompt changed or expired (409 conflict) — refreshed list to prevent approving the wrong command.'
          )
        : raw || t('ztc.org.actionFailed', 'Action failed.')
    )
  }

  const runDecision = async (key: string, approved: boolean, execute: () => Promise<unknown>) => {
    if (busyIdsRef.current.has(key)) { return }
    markBusy(key, true)
    await runWithFinally(
      async () => {
        try {
          await execute()
          await onRefreshOrg()
          toast.success(
            approved
              ? t('ztc.org.proposals.approvedToast', 'Proposal approved and applied.')
              : t('ztc.org.proposals.rejectedToast', 'Proposal rejected.')
          )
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
    expectedScreenAskId?: string
  ) =>
    runDecision(`approval:${proposalId}`, decision === 'approved', () =>
      decidePelagoProposal({ proposalId, decision, expectedScreenAskId }, target)
    )

  const resolveCliAsk = (askId: string, decision: 'allow' | 'deny', expectedScreenAskId: string) =>
    runDecision(`cli-ask:${askId}`, decision === 'allow', () =>
      resolveExternalCliAskRpc({ askId, decision, expectedScreenAskId }, target)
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

  const acceptDelegation = async (delegationId: string) => {
    const key = `delegation:${delegationId}`
    if (busyIdsRef.current.has(key)) {
      return
    }
    markBusy(key, true)
    await runWithFinally(
      async () => {
        try {
          await actOnPelagoDelegationRpc({ delegationId, action: 'accept' }, target)
          await onRefreshOrg()
          toast.success(t('ztc.org.delegation.acceptedToast', 'Delegation accepted.'))
        } catch (err) {
          toast.error(
            err instanceof Error ? err.message : t('ztc.org.actionFailed', 'Action failed.')
          )
        }
      },
      () => markBusy(key, false)
    )
  }

  const activateItem = async (item: PelagoNeedsYouItem) => {
    if (item.kind === 'approval' || item.kind === 'delegation') {
      requestPelagoOrgRailNavigation({
        tab: 'approvals',
        focus: item.kind === 'approval' ? 'proposals' : 'delegations'
      })
      onNavigateSection('org')
      return
    }
    if (item.kind === 'access-request') {
      reviewAccessRequest(item.request)
      return
    }
    if (item.kind === 'bot-item') {
      try {
        const opened = await openBotHomeTab(item.bot)
        if (!opened) {
          toast.error(
            t('ztc.home.askChief.openChatFailed', 'Could not open {{name}}’s chat right now.', {
              name: item.bot.name
            })
          )
        }
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : t('ztc.home.askChief.openChatFailed', 'Could not open {{name}}’s chat right now.', {
                name: item.bot.name
              })
        )
      }
      return
    }
    if (item.kind === 'external-cli-ask') {
      return
    }
    const revealed = revealDashboardAgent({
      repoId: item.card.repoId,
      worktreeId: item.card.worktreeId,
      tabId: item.card.tabId,
      leafId: item.card.leafId,
      executionHostId: item.card.executionHostId ?? undefined
    })
    if (!revealed) {
      toast.error(
        t(
          'ztc.home.inbox.openSessionFailed',
          'Could not jump to that coding session — it may have closed.'
        )
      )
    }
  }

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

  if (items.length === 0) {
    return (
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
          <Badge variant="default">{items.length}</Badge>
          {!bentoCompanion ? (
            <span className="hidden text-2xs text-muted-foreground sm:inline">
              {t('ztc.home.inbox.keyboardHint', '↑/↓ select · Enter open')}
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="xs"
            aria-pressed={effectiveFilter === 'all'}
            variant={effectiveFilter === 'all' ? 'secondary' : 'ghost'}
            onClick={() => selectFilter('all')}
          >
            {t('ztc.home.inbox.filterAllCount', 'All ({{count}})', { count: items.length })}
          </Button>
          {govCount > 0 ? (
            <Button
              size="xs"
              aria-pressed={effectiveFilter === 'governance'}
              variant={effectiveFilter === 'governance' ? 'secondary' : 'ghost'}
              onClick={() => selectFilter('governance')}
            >
              {t('ztc.home.inbox.filterGovCount', 'Approvals & Delegations ({{count}})', {
                count: govCount
              })}
            </Button>
          ) : null}
          {botCount > 0 ? (
            <Button
              size="xs"
              aria-pressed={effectiveFilter === 'bot'}
              variant={effectiveFilter === 'bot' ? 'secondary' : 'ghost'}
              onClick={() => selectFilter('bot')}
            >
              {t('ztc.home.inbox.filterBotCount', 'Bot Items ({{count}})', { count: botCount })}
            </Button>
          ) : null}
          {agentCount > 0 ? (
            <Button
              size="xs"
              aria-pressed={effectiveFilter === 'agent'}
              variant={effectiveFilter === 'agent' ? 'secondary' : 'ghost'}
              onClick={() => selectFilter('agent')}
            >
              {t('ztc.home.inbox.filterAgentCount', 'Coding Agents ({{count}})', {
                count: agentCount
              })}
            </Button>
          ) : null}
        </div>
      </div>

      <ul
        tabIndex={0}
        aria-label={t('ztc.home.inbox.title', 'Needs You')}
        onKeyDown={handleKeyDown}
        className={
          bentoCompanion
            ? 'scrollbar-sleek flex max-h-64 flex-col divide-y divide-border/60 overflow-y-auto rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring'
            : 'flex flex-col divide-y divide-border/60 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring'
        }
      >
        {filtered.map((item, idx) => (
          <PelagoNeedsYouRow
            key={item.id}
            item={item}
            selected={idx === safeIdx}
            busy={busyIds.has(item.id)}
            canOpenEngineeringReview={hostId === LOCAL_EXECUTION_HOST_ID}
            onFocusRow={() => setSelectedIdx(idx)}
            onActivate={() => {
              setSelectedIdx(idx)
              void activateItem(item)
            }}
            onDecideProposal={(id, decision, expectedScreenAskId) =>
              void decideProposal(id, decision, expectedScreenAskId)
            }
            onResolveExternalCliAsk={(askId, decision, expectedScreenAskId) =>
              void resolveCliAsk(askId, decision, expectedScreenAskId)
            }
            onAcceptDelegation={(id) => void acceptDelegation(id)}
            onReviewCodeDelivery={(delivery, botId) =>
              void reviewCodeDelivery(item.id, delivery, botId)
            }
          />
        ))}
      </ul>
    </section>
  )
}

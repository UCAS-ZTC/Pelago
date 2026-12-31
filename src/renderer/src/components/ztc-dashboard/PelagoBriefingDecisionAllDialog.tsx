// Full "View all" dialog for Needs-You decisions with the 4 category tabs, batched rendering for 80+ items, and all existing row actions.
import { useMemo, useState } from 'react'
import { CheckCheck, Inbox } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { PelagoCodeDeliverySummary } from '../../../../shared/ztc-bots/pelago-code-delivery-contract'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoApprovalScope, PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'
import { PelagoNeedsYouQuestionRow } from './PelagoNeedsYouQuestionRow'
import { PelagoNeedsYouQuietFold } from './PelagoNeedsYouQuietFold'
import { PelagoNeedsYouRow } from './PelagoNeedsYouRow'
import { PelagoRestartCheckInboxRow } from './PelagoRestartCheckInboxRow'
import {
  decisionListToContinue,
  filterBriefingDecisionEntries,
  type BriefingDecisionCounts,
  type BriefingDecisionEntry,
  type BriefingDecisionFilter,
  type BriefingDecisionsLeft
} from './pelago-briefing-decisions-model'
import type { PelagoNeedsYouItem } from './pelago-needs-you-inbox-items'
import { usePelagoNeedsYouTriageActions } from './use-pelago-needs-you-triage-actions'

const DIALOG_BATCH_SIZE = 30

function isResultToRead(item: PelagoNeedsYouItem): boolean {
  return item.kind === 'delegation' && item.tier === 'items'
}

export function PelagoBriefingDecisionAllDialog({
  open,
  initialFilter,
  entries,
  counts,
  left,
  quietItems,
  hostId,
  target,
  botNameById,
  busyIds,
  delegationBusyIds,
  onOpenChange,
  onLoadMore,
  onActivateItem,
  onNavigateSection,
  onRefreshOrg,
  onDecideProposal,
  onResolveCliAsk,
  onAcceptDelegation,
  onSendBackDelegation,
  onReviewCodeDelivery,
  onResolveAutomationNeedsOwner,
  onPauseBotSchedulesToday,
  onResumeBotSchedulesToday,
  onAnswerQuestion,
  refreshBotItems
}: {
  open: boolean
  initialFilter: BriefingDecisionFilter
  entries: readonly BriefingDecisionEntry[]
  counts: BriefingDecisionCounts
  /** Counted by the host and not read yet. */
  left: BriefingDecisionsLeft
  quietItems: readonly PelagoNeedsYouItem[]
  hostId: ExecutionHostId
  target: PelagoOrgRpcTarget
  botNameById: ReadonlyMap<string, string>
  busyIds: ReadonlySet<string>
  delegationBusyIds: ReadonlySet<string>
  onOpenChange: (open: boolean) => void
  onLoadMore: (list: 'stuck' | 'results') => void
  onActivateItem: (item: PelagoNeedsYouItem) => void
  onNavigateSection: (section: ZtcDashboardSection) => void
  onRefreshOrg: () => Promise<void>
  onDecideProposal: (
    proposalId: string,
    decision: 'approved' | 'rejected',
    expectedScreenAskId?: string,
    scope?: PelagoApprovalScope
  ) => void
  onResolveCliAsk: (askId: string, decision: 'allow' | 'deny', expectedScreenAskId: string) => void
  onAcceptDelegation: (delegation: PelagoDelegationRecord) => void
  onSendBackDelegation: (delegation: PelagoDelegationRecord, feedback: string) => Promise<boolean>
  onReviewCodeDelivery: (
    itemId: string,
    codeDelivery: PelagoCodeDeliverySummary,
    assigneeBotId: string
  ) => void
  onResolveAutomationNeedsOwner: (automationId: string) => void
  onPauseBotSchedulesToday: (botId: string, dayKey: string, sourceAutomationId: string) => void
  onResumeBotSchedulesToday: (botId: string, dayKey: string) => void
  onAnswerQuestion: (questionId: string, text: string) => Promise<boolean>
  refreshBotItems: () => Promise<void>
}): React.JSX.Element | null {
  const t = useTranslate()
  const [filter, setFilter] = useState<BriefingDecisionFilter>(initialFilter)
  const [wasOpen, setWasOpen] = useState(open)
  const [visibleLimit, setVisibleLimit] = useState(DIALOG_BATCH_SIZE)
  const [quietExpanded, setQuietExpanded] = useState(false)

  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setFilter(initialFilter)
      setVisibleLimit(DIALOG_BATCH_SIZE)
    }
  }

  const filtered = useMemo(
    () => filterBriefingDecisionEntries(entries, filter, left),
    [entries, filter, left]
  )
  const shown = useMemo(() => filtered.slice(0, visibleLimit), [filtered, visibleLimit])
  // Only results, and only those in the list: a question is never waved away together with them.
  const listedResults = useMemo(
    () => (open ? shown.map(({ item }) => item) : []).filter(isResultToRead),
    [open, shown]
  )
  const { settleAllProgressItems, settleSingleItem, snoozeItem } = usePelagoNeedsYouTriageActions({
    progressItems: listedResults,
    refreshBotItems
  })
  const remaining = Math.max(0, counts[filter] - shown.length)
  const goesOn = decisionListToContinue(filter, left)
  const canShowMore = filtered.length > shown.length || goesOn !== null

  if (!open) {
    return null
  }

  const tabs: { id: BriefingDecisionFilter; label: string; count?: number }[] = [
    { id: 'all', label: t('pelago.briefing.decisions.tab.all', 'All') },
    { id: 'stuck', label: t('pelago.briefing.decisions.category.stuck', 'Stuck'), count: counts.stuck },
    { id: 'reply', label: t('pelago.briefing.decisions.category.reply', 'Waiting for reply'), count: counts.reply },
    { id: 'approve', label: t('pelago.briefing.decisions.category.approve', 'Needs approval'), count: counts.approve }
  ]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="list"
        data-pelago-briefing-decisions-all-dialog=""
        className="flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden sm:max-w-3xl"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>
            {t('pelago.briefing.decisions.allDialogTitle', 'All pending decisions ({{count}})', {
              count: counts.all
            })}
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.briefing.decisions.allDialogDesc',
              'Sorted by category, longest waiting first; finished tasks last, newest first.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label={t('pelago.briefing.decisions.filterAria', 'Filter by category')}
            className="flex flex-wrap items-center gap-1"
          >
            {tabs.map((tab) => {
              const active = filter === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setFilter(tab.id)
                    setVisibleLimit(DIALOG_BATCH_SIZE)
                  }}
                  className={cn(
                    'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-ring',
                    active
                      ? 'bg-secondary font-semibold text-secondary-foreground'
                      : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground'
                  )}
                >
                  <span>{tab.label}</span>
                  {tab.count !== undefined ? (
                    <span className="text-2xs tabular-nums">{tab.count}</span>
                  ) : null}
                </button>
              )
            })}
          </div>
          {listedResults.length > 0 ? (
            <Button type="button" size="xs" variant="ghost" onClick={settleAllProgressItems}>
              <CheckCheck className="size-3.5" aria-hidden />
              <span>
                {t('pelago.triage.settleListed', 'Mark listed results as read ({{count}})', {
                  count: listedResults.length
                })}
              </span>
            </Button>
          ) : null}
        </div>

        <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-0.5">
          {shown.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center text-muted-foreground">
              <Inbox className="size-6" aria-hidden />
              <p className="text-sm font-medium text-foreground">
                {counts.all === 0
                  ? t('pelago.briefing.decisions.empty', 'Nothing waiting on your decision')
                  : t('pelago.briefing.decisions.categoryEmpty', 'All caught up in this category')}
              </p>
            </div>
          ) : (
            <ul className="flex flex-col divide-y divide-border/70">
              {shown.map(({ item }) =>
                item.kind === 'restart-check' ? (
                  <PelagoRestartCheckInboxRow
                    key={item.id}
                    findings={item.findings}
                    hostId={hostId}
                    target={target}
                    selected={false}
                    onFocusRow={() => {}}
                    onNavigateSection={(section) => {
                      onOpenChange(false)
                      onNavigateSection(section)
                    }}
                    onRefreshOrg={onRefreshOrg}
                  />
                ) : item.kind === 'delegation-question' ? (
                  <PelagoNeedsYouQuestionRow
                    key={item.id}
                    question={item.question}
                    title={item.title}
                    subtitle={item.subtitle}
                    botNameById={botNameById}
                    selected={false}
                    busy={busyIds.has(item.id)}
                    onFocusRow={() => {}}
                    onActivate={() => onActivateItem(item)}
                    onAnswer={onAnswerQuestion}
                  />
                ) : (
                  <PelagoNeedsYouRow
                    key={item.id}
                    item={item}
                    selected={false}
                    busy={
                      busyIds.has(item.id) ||
                      (item.kind === 'delegation' &&
                        delegationBusyIds.has(item.delegation.delegationId))
                    }
                    canOpenLocalFile={target.kind === 'local'}
                    canOpenEngineeringReview={hostId === LOCAL_EXECUTION_HOST_ID}
                    canApproveMatter={hostId === LOCAL_EXECUTION_HOST_ID}
                    answersHere
                    onFocusRow={() => {}}
                    onActivate={() => onActivateItem(item)}
                    onDecideProposal={onDecideProposal}
                    onResolveExternalCliAsk={onResolveCliAsk}
                    onAcceptDelegation={onAcceptDelegation}
                    onSendBackDelegation={onSendBackDelegation}
                    onReviewCodeDelivery={(delivery, botId) =>
                      onReviewCodeDelivery(item.id, delivery, botId)
                    }
                    onResolveAutomationNeedsOwner={onResolveAutomationNeedsOwner}
                    onPauseBotSchedulesToday={onPauseBotSchedulesToday}
                    onResumeBotSchedulesToday={onResumeBotSchedulesToday}
                    onSnoozeItem={(entry) => void snoozeItem(entry)}
                    onSettleItem={settleSingleItem}
                  />
                )
              )}
            </ul>
          )}

          {remaining > 0 && canShowMore ? (
            <div className="flex justify-center py-2">
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  const next = visibleLimit + DIALOG_BATCH_SIZE
                  setVisibleLimit(next)
                  if (next > filtered.length && goesOn) {
                    onLoadMore(goesOn)
                  }
                }}
              >
                {t('pelago.briefing.decisions.loadMore', 'Show more ({{remaining}} left)', {
                  remaining
                })}
              </Button>
            </div>
          ) : null}

          <PelagoNeedsYouQuietFold
            quietItems={quietItems}
            expanded={quietExpanded}
            onToggle={() => setQuietExpanded((prev) => !prev)}
            onActivateItem={onActivateItem}
          />
        </div>
      </DialogContent>
    </Dialog>
  )
}

// Connected container for Briefing Home Card 1 ("Needs your decision") wiring live hooks and full action dialogs.
import { useCallback, useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoOrgRpcTarget, PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { matterOfDecision } from '../pelago-matter/pelago-matter-of-row'
import { openPelagoMatter } from '../pelago-matter/pelago-matter-open'
import { usePelagoDelegationActions } from '../pelago-org/use-pelago-delegation-actions'
import { PelagoBriefingDecisionAllDialog } from './PelagoBriefingDecisionAllDialog'
import { PelagoBriefingDecisionItemDialog } from './PelagoBriefingDecisionItemDialog'
import { PelagoBriefingDecisionsCardView } from './PelagoBriefingDecisionsCardView'
import type { BriefingDecisionFilter } from './pelago-briefing-decisions-model'
import { activatePelagoNeedsYouItem } from './pelago-needs-you-inbox-actions'
import type { PelagoNeedsYouItem } from './pelago-needs-you-inbox-items'
import {
  forgetOwnerWaitingPages,
  loadMoreOwnerWaiting,
  refreshOwnerWaiting
} from './pelago-owner-waiting-store'
import { usePelagoNeedsYouOrgActions } from './use-pelago-needs-you-org-actions'
import { usePelagoOwnerDecisions } from './use-pelago-owner-decisions'

export { PelagoBriefingDecisionsCardView } from './PelagoBriefingDecisionsCardView'

export type BriefingDecisionsViewProps = React.ComponentProps<typeof PelagoBriefingDecisionsCardView>

export function PelagoBriefingDecisionsCard({
  hostId,
  bots,
  orgState,
  orgLoading = false,
  orgError = null,
  offline = false,
  target,
  refreshSeq,
  onNavigateSection,
  onRefreshOrg,
  View = PelagoBriefingDecisionsCardView
}: {
  hostId: ExecutionHostId
  bots: readonly Bot[]
  orgState: PelagoOrgStateSnapshot | null
  orgLoading?: boolean
  orgError?: string | null
  offline?: boolean
  target: PelagoOrgRpcTarget
  refreshSeq: number
  onNavigateSection: (section: ZtcDashboardSection) => void
  onRefreshOrg: () => Promise<void>
  /** How another page shows the same list; the dialogs and actions stay the same. */
  View?: (props: BriefingDecisionsViewProps) => React.JSX.Element | null
}): React.JSX.Element {
  const t = useTranslate()
  const { inbox, partitioned, entries, counts, left, botNameById } = usePelagoOwnerDecisions({
    hostId,
    target,
    bots,
    orgState
  })
  const {
    items,
    dashboardCards,
    botItemsLoading,
    botItemsError,
    waitingLoading,
    waitingError,
    workflowDraftsStatus,
    refreshBotItems,
    refreshWorkflowDrafts
  } = inbox
  const [filter, setFilter] = useState<BriefingDecisionFilter>('all')
  const [allOpen, setAllOpen] = useState(false)
  const [focused, setFocused] = useState<PelagoNeedsYouItem | null>(null)

  const refreshDecisions = useCallback(async () => {
    await Promise.all([onRefreshOrg(), refreshOwnerWaiting(hostId)])
  }, [hostId, onRefreshOrg])
  const delegationActions = usePelagoDelegationActions(target, refreshDecisions)
  const orgActions = usePelagoNeedsYouOrgActions({
    hostId,
    orgState,
    target,
    onRefreshOrg: refreshDecisions
  })

  useEffect(() => {
    if (refreshSeq > 0) {
      void refreshBotItems()
      void refreshWorkflowDrafts()
      void refreshOwnerWaiting(hostId)
    }
  }, [hostId, refreshBotItems, refreshSeq, refreshWorkflowDrafts])

  const openPlace = (item: PelagoNeedsYouItem) => {
    void activatePelagoNeedsYouItem({ item, hostId, bots, dashboardCards, onNavigateSection, t })
  }

  /** A request for access and a coding session have places of their own; all else is settled right here. */
  const opensHere = (item: PelagoNeedsYouItem): boolean =>
    item.kind !== 'access-request' && item.kind !== 'agent-session'

  const openItem = (item: PelagoNeedsYouItem) => {
    if (opensHere(item)) {
      setFocused(item)
    } else {
      openPlace(item)
    }
  }

  const openMatter = (item: PelagoNeedsYouItem) => {
    const ref = matterOfDecision(item)
    if (ref) {
      openPelagoMatter({ hostId, ref, otherwise: () => openItem(item) })
    } else {
      openItem(item)
    }
  }

  const current = focused ? (items.find((entry) => entry.id === focused.id) ?? null) : null
  // An employee's matter that was settled meanwhile stays open and says so.
  const focusedItem = current ?? (focused?.kind === 'bot-item' ? focused : null)
  const combinedError =
    orgError ??
    botItemsError ??
    (waitingError || workflowDraftsStatus === 'error'
      ? t('pelago.briefing.decisions.loadFailed', 'Could not load pending decisions')
      : null)
  const hasLoaded = orgState !== null || counts.all > 0
  const loading = !offline && ((orgLoading && orgState === null) || botItemsLoading || waitingLoading)

  const handleRetry = () => {
    void Promise.all([refreshDecisions(), refreshBotItems(), refreshWorkflowDrafts()])
  }

  return (
    <>
      <View
        entries={entries}
        counts={counts}
        quietItems={partitioned.quiet}
        filter={filter}
        left={left}
        offline={offline}
        hasLoaded={hasLoaded}
        loading={loading}
        error={counts.all === 0 ? combinedError : null}
        partialError={counts.all > 0 ? combinedError : null}
        onSelectFilter={setFilter}
        onOpenAll={() => setAllOpen(true)}
        onOpenItem={openItem}
        onOpenMatter={openMatter}
        onRetry={handleRetry}
        onActivateQuietItem={openItem}
      />

      <PelagoBriefingDecisionItemDialog
        item={focusedItem}
        settled={current === null}
        hostId={hostId}
        target={target}
        bots={bots}
        botNameById={botNameById}
        busyIds={orgActions.busyIds}
        delegationBusyIds={delegationActions.busyIds}
        onClose={() => setFocused(null)}
        onOpenPlace={openPlace}
        onNavigateSection={onNavigateSection}
        onRefreshOrg={refreshDecisions}
        onDecideProposal={orgActions.decideProposal}
        onResolveCliAsk={orgActions.resolveCliAsk}
        onAnswerQuestion={orgActions.answerDelegationQuestion}
        onDelegationAction={(del, action, feedback) => delegationActions.act(del, action, feedback)}
        onResolveAutomationNeedsOwner={orgActions.resolveAutomationNeedsOwner}
        onPauseBotSchedulesToday={orgActions.pauseBotSchedulesToday}
        onResumeBotSchedulesToday={orgActions.resumeBotSchedulesToday}
      />

      <PelagoBriefingDecisionAllDialog
        open={allOpen}
        initialFilter={filter}
        entries={entries}
        counts={counts}
        left={left}
        quietItems={partitioned.quiet}
        hostId={hostId}
        target={target}
        botNameById={botNameById}
        busyIds={orgActions.busyIds}
        delegationBusyIds={delegationActions.busyIds}
        onOpenChange={(open) => {
          setAllOpen(open)
          if (!open) {
            forgetOwnerWaitingPages(hostId)
          }
        }}
        onLoadMore={(list) => void loadMoreOwnerWaiting(hostId, list)}
        onActivateItem={(item) => {
          if (!opensHere(item)) {
            setAllOpen(false)
          }
          openItem(item)
        }}
        onNavigateSection={onNavigateSection}
        onRefreshOrg={refreshDecisions}
        onDecideProposal={(id, decision, screenAskId, scope) =>
          void orgActions.decideProposal(id, decision, screenAskId, scope)
        }
        onResolveCliAsk={(askId, decision, screenAskId) =>
          void orgActions.resolveCliAsk(askId, decision, screenAskId)
        }
        onAcceptDelegation={(del) => void delegationActions.act(del, 'accept')}
        onSendBackDelegation={(del, feedback) => delegationActions.act(del, 'reject', feedback)}
        onReviewCodeDelivery={(itemId, delivery, botId) =>
          void orgActions.reviewCodeDelivery(itemId, delivery, botId)
        }
        onResolveAutomationNeedsOwner={(automationId) =>
          void orgActions.resolveAutomationNeedsOwner(automationId)
        }
        onPauseBotSchedulesToday={(botId, dayKey, sourceAutomationId) =>
          void orgActions.pauseBotSchedulesToday(botId, dayKey, sourceAutomationId)
        }
        onResumeBotSchedulesToday={(botId, dayKey) =>
          void orgActions.resumeBotSchedulesToday(botId, dayKey)
        }
        onAnswerQuestion={orgActions.answerDelegationQuestion}
        refreshBotItems={refreshBotItems}
      />
    </>
  )
}

// Connected container for Briefing Home Card 1 ("Needs your decision") wiring live hooks and full action dialogs.
import { useEffect, useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { partitionAttentionTriage } from '../../../../shared/ztc-bots/pelago-attention-triage'
import type { PelagoOrgRpcTarget, PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { usePelagoDelegationActions } from '../pelago-org/use-pelago-delegation-actions'
import { PelagoBriefingDecisionAllDialog } from './PelagoBriefingDecisionAllDialog'
import { PelagoBriefingDecisionItemDialog } from './PelagoBriefingDecisionItemDialog'
import { PelagoBriefingDecisionsCardView } from './PelagoBriefingDecisionsCardView'
import {
  buildBriefingDecisionEntries,
  type BriefingDecisionFilter
} from './pelago-briefing-decisions-model'
import { activatePelagoNeedsYouItem } from './pelago-needs-you-inbox-actions'
import { usePelagoTriageLocalState } from './pelago-triage-snooze-store'
import { usePelagoNeedsYouInbox, type PelagoNeedsYouItem } from './use-pelago-needs-you-inbox'
import { usePelagoNeedsYouOrgActions } from './use-pelago-needs-you-org-actions'
import { usePelagoNeedsYouTriageActions } from './use-pelago-needs-you-triage-actions'

export { PelagoBriefingDecisionsCardView } from './PelagoBriefingDecisionsCardView'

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
  onRefreshOrg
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
}): React.JSX.Element {
  const t = useTranslate()
  const now = useNow(60_000)
  const botNameById = useMemo(() => new Map(bots.map((b) => [b.id, b.name])), [bots])
  const {
    items,
    dashboardCards,
    botItemsLoading,
    botItemsError,
    workflowDraftsStatus,
    refreshBotItems,
    refreshWorkflowDrafts
  } = usePelagoNeedsYouInbox({ hostId, target, bots, orgState })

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
  const { entries, counts } = useMemo(
    () => buildBriefingDecisionEntries({ items: visibleItems, botNameById, now, t }),
    [botNameById, now, t, visibleItems]
  )
  const [filter, setFilter] = useState<BriefingDecisionFilter>('all')
  const [allOpen, setAllOpen] = useState(false)
  const [focusedId, setFocusedId] = useState<string | null>(null)

  const { settleAllProgressItems, settleSingleItem, snoozeItem } = usePelagoNeedsYouTriageActions({
    progressItems: partitioned.items,
    refreshBotItems
  })
  const delegationActions = usePelagoDelegationActions(target, onRefreshOrg)
  const orgActions = usePelagoNeedsYouOrgActions({ hostId, orgState, target, onRefreshOrg })

  useEffect(() => {
    if (refreshSeq > 0) {
      void refreshBotItems()
      void refreshWorkflowDrafts()
    }
  }, [refreshBotItems, refreshSeq, refreshWorkflowDrafts])

  const openPlace = (item: PelagoNeedsYouItem) => {
    void activatePelagoNeedsYouItem({ item, hostId, bots, dashboardCards, onNavigateSection, t })
  }

  const openItem = (item: PelagoNeedsYouItem) => {
    if (
      item.kind === 'delegation' ||
      item.kind === 'workflow-draft' ||
      item.kind === 'approval' ||
      item.kind === 'delegation-question' ||
      item.kind === 'external-cli-ask' ||
      item.kind === 'automation-needs-owner' ||
      item.kind === 'restart-check'
    ) {
      setFocusedId(item.id)
      return
    }
    openPlace(item)
  }

  const focusedItem = focusedId ? (items.find((entry) => entry.id === focusedId) ?? null) : null
  const combinedError =
    orgError ??
    botItemsError ??
    (workflowDraftsStatus === 'error'
      ? t('pelago.briefing.decisions.loadFailed', 'Could not load pending decisions')
      : null)
  const hasLoaded = orgState !== null || counts.all > 0
  const loading = !offline && ((orgLoading && orgState === null) || botItemsLoading)

  const handleRetry = () => {
    void Promise.all([onRefreshOrg(), refreshBotItems(), refreshWorkflowDrafts()])
  }

  return (
    <>
      <PelagoBriefingDecisionsCardView
        entries={entries}
        counts={counts}
        quietItems={partitioned.quiet}
        filter={filter}
        offline={offline}
        hasLoaded={hasLoaded}
        loading={loading}
        error={counts.all === 0 ? combinedError : null}
        partialError={counts.all > 0 ? combinedError : null}
        onSelectFilter={setFilter}
        onOpenAll={() => setAllOpen(true)}
        onOpenItem={openItem}
        onRetry={handleRetry}
        onActivateQuietItem={openItem}
      />

      <PelagoBriefingDecisionItemDialog
        item={focusedItem}
        hostId={hostId}
        target={target}
        bots={bots}
        botNameById={botNameById}
        busyIds={orgActions.busyIds}
        delegationBusyIds={delegationActions.busyIds}
        onClose={() => setFocusedId(null)}
        onOpenPlace={openPlace}
        onNavigateSection={onNavigateSection}
        onRefreshOrg={onRefreshOrg}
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
        quietItems={partitioned.quiet}
        progressItemCount={partitioned.items.length}
        hostId={hostId}
        target={target}
        botNameById={botNameById}
        busyIds={orgActions.busyIds}
        delegationBusyIds={delegationActions.busyIds}
        onOpenChange={setAllOpen}
        onActivateItem={(item) => {
          if (item.kind === 'delegation' || item.kind === 'workflow-draft') {
            setFocusedId(item.id)
          } else {
            setAllOpen(false)
            openPlace(item)
          }
        }}
        onNavigateSection={onNavigateSection}
        onRefreshOrg={onRefreshOrg}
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
        onSnoozeItem={(item) => void snoozeItem(item)}
        onSettleItem={settleSingleItem}
        onSettleAll={() => void settleAllProgressItems()}
      />
    </>
  )
}

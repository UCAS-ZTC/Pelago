// Aggregates cross-app Needs-You items (Governance Approvals, Delegations, Access Requests, Bot Items, Live Coding Agents).
import { useCallback, useMemo } from 'react'
import { useLiveAccessRequests } from '@/components/activity/inbox/use-live-access-requests'
import { useLiveDashboardSnapshot } from '@/components/dashboard/snapshot/useLiveDashboardSnapshot'
import type { PelagoPipelinesRpcTarget } from '@/components/pelago-pipelines/pelago-pipelines-client'
import {
  refreshWorkflowDrafts,
  useWorkflowDrafts,
  type WorkflowDraftsState
} from '@/components/pelago-workflows/pelago-workflow-drafts-store'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoOwnerWaiting } from '../../../../shared/ztc-bots/pelago-owner-waiting-contract'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import type { BotNeedsYouEntry } from './pelago-needs-you-inbox-filter'
import { buildPelagoNeedsYouItems, type PelagoNeedsYouItem } from './pelago-needs-you-inbox-items'
import { refreshOwnerBotItems, useOwnerBotItems } from './pelago-owner-bot-items-store'
import { useOwnerWaiting } from './pelago-owner-waiting-store'

export type { PelagoNeedsYouItem } from './pelago-needs-you-inbox-items'

const NO_ENTRIES: BotNeedsYouEntry[] = []

export function usePelagoNeedsYouInbox({
  hostId,
  target,
  bots,
  orgState,
  enabled = true
}: {
  hostId: ExecutionHostId
  /** Without it, proposed workflows are not listed and waiting tasks are those among the newest ones. */
  target?: PelagoPipelinesRpcTarget
  bots: readonly Bot[]
  orgState: PelagoOrgStateSnapshot | null
  enabled?: boolean
}): {
  items: PelagoNeedsYouItem[]
  dashboardCards: readonly DashboardCard[]
  botItemsLoading: boolean
  botItemsError: string | null
  /** Matters whose employee's list could not be read. */
  unreadBotItems: number
  workflowDraftsStatus: WorkflowDraftsState['status']
  /** The host's count and pages of waiting tasks; null while unknown and on older hosts. */
  waiting: PelagoOwnerWaiting | null
  waitingLoading: boolean
  waitingError: boolean
  refreshBotItems: () => Promise<void>
  refreshWorkflowDrafts: () => Promise<void>
} {
  const t = useTranslate()
  const dashboard = useLiveDashboardSnapshot()
  const accessRequests = useLiveAccessRequests()
  const intlLocale = useIntlLocale()
  const { drafts: workflowDrafts, status: workflowDraftsStatus } = useWorkflowDrafts({
    hostId,
    target,
    enabled
  })
  const botItems = useOwnerBotItems(hostId, bots, enabled)
  const ownerWaiting = useOwnerWaiting(hostId, target, enabled)
  const waiting = ownerWaiting.value?.waiting ?? null
  const botNeedsYou = botItems.value?.entries ?? NO_ENTRIES

  const liveBotById = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots])
  const botNameById = useMemo(() => new Map(bots.map((b) => [b.id, b.name])), [bots])
  const waitingDelegations = useMemo(
    () => (waiting ? [...waiting.stuck, ...waiting.results, ...waiting.quiet] : undefined),
    [waiting]
  )

  const refreshBotItems = useCallback(() => refreshOwnerBotItems(hostId), [hostId])
  const reloadWorkflowDrafts = useCallback(
    () => (target ? refreshWorkflowDrafts(hostId) : Promise.resolve()),
    [hostId, target]
  )

  const minute = useNow(60_000)
  const items = useMemo<PelagoNeedsYouItem[]>(
    () =>
      enabled
        ? buildPelagoNeedsYouItems({
            hostId,
            orgState,
            accessRequests,
            botNeedsYou,
            dashboardCards: dashboard.cards,
            workflowDrafts,
            waitingDelegations,
            liveBotById,
            botNameById,
            t,
            intlLocale,
            now: minute
          })
        : [],
    [
      accessRequests,
      botNameById,
      botNeedsYou,
      dashboard.cards,
      enabled,
      hostId,
      intlLocale,
      liveBotById,
      minute,
      orgState,
      t,
      waitingDelegations,
      workflowDrafts
    ]
  )

  return {
    items,
    dashboardCards: dashboard.cards,
    botItemsLoading: botItems.loading,
    botItemsError: botItems.value?.error ?? null,
    unreadBotItems: botItems.value?.unread ?? 0,
    workflowDraftsStatus,
    waiting,
    waitingLoading: ownerWaiting.loading,
    waitingError: Boolean(ownerWaiting.error),
    refreshBotItems,
    refreshWorkflowDrafts: reloadWorkflowDrafts
  }
}

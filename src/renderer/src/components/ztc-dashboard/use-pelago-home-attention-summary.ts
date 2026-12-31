// Aggregates live attention counts across all Needs-You sources for Briefing Home state routing.
import { useLiveAccessRequests } from '@/components/activity/inbox/use-live-access-requests'
import { useLiveDashboardSnapshot } from '@/components/dashboard/snapshot/useLiveDashboardSnapshot'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { isQuietHeartbeatText } from '../../../../shared/ztc-bots/pelago-attention-triage'
import { delegationAsksOwner } from '../../../../shared/ztc-bots/pelago-owner-attention'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { ACTIVE_DELEGATION_STATUSES } from '../pelago-org/pelago-org-pyramid-metrics'
import { useHostBotNeedsYouMap } from '../pelago-org/pelago-team-sidebar-sorting'
import { useWorkflowDrafts } from '../pelago-workflows/pelago-workflow-drafts-store'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export function formatBriefingHeaderDate(nowMs: number, intlLocale: string): string {
  try {
    return new Intl.DateTimeFormat(intlLocale, {
      month: 'long',
      day: 'numeric',
      weekday: 'long'
    }).format(new Date(nowMs))
  } catch {
    return new Date(nowMs).toDateString()
  }
}

export function usePelagoHomeAttentionSummary({
  hostId,
  target,
  offline,
  bots,
  orgState,
  pendingApprovalCount,
  minute
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  offline: boolean
  bots: readonly Bot[]
  orgState: PelagoOrgStateSnapshot | null
  pendingApprovalCount: number
  minute: number
}): {
  activeDelegations: number
  totalNeedsYouCount: number
  hasOrgActivity: boolean
} {
  const dashboard = useLiveDashboardSnapshot()
  const accessRequests = useLiveAccessRequests()
  const { drafts: workflowDrafts } = useWorkflowDrafts({ hostId, target, enabled: !offline })
  const needsYouByBotId = useHostBotNeedsYouMap(bots)

  const delegations = orgState?.delegations ?? []
  const activeDelegations = delegations.filter((d) =>
    ACTIVE_DELEGATION_STATUSES.has(d.status)
  ).length
  const attentionDelegationCount = delegations.filter((d) =>
    delegationAsksOwner(d, minute)
  ).length
  const hostAccessRequestCount = accessRequests.filter((request) => request.hostId === hostId).length
  let botNeedsYouCount = 0
  for (const count of needsYouByBotId.values()) {
    botNeedsYouCount += count
  }
  const blockedCodingAgentCount = dashboard.cards.filter(
    (card) =>
      card.bucket === 'attention' &&
      (card.executionHostId ?? LOCAL_EXECUTION_HOST_ID) === hostId &&
      !isQuietHeartbeatText(card.askSummary || card.lastAgentMessage)
  ).length
  const pendingProposalCount = Math.max(
    pendingApprovalCount,
    (orgState?.pendingProposals?.length ?? 0) + (orgState?.pendingExternalCliAsks?.length ?? 0)
  )
  const restartCheckCount = (orgState?.restartCheck?.findings.length ?? 0) > 0 ? 1 : 0
  const automationNeedsOwnerCount = orgState?.automationNeedsOwner?.length ?? 0
  const pendingDelegationQuestionCount = orgState?.pendingDelegationQuestions?.length ?? 0
  const totalNeedsYouCount =
    pendingProposalCount +
    pendingDelegationQuestionCount +
    attentionDelegationCount +
    hostAccessRequestCount +
    botNeedsYouCount +
    blockedCodingAgentCount +
    workflowDrafts.length +
    restartCheckCount +
    automationNeedsOwnerCount
  const hasOrgActivity =
    pendingApprovalCount > 0 || activeDelegations > 0 || totalNeedsYouCount > 0

  return { activeDelegations, totalNeedsYouCount, hasOrgActivity }
}

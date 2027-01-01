// Aggregates live attention counts across all Needs-You sources for Briefing Home state routing.
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { countDelegationsInProgress } from '../../../../shared/ztc-bots/pelago-delegation-in-progress'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { usePelagoOwnerDecisions } from './use-pelago-owner-decisions'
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
  pendingApprovalCount
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  offline: boolean
  bots: readonly Bot[]
  orgState: PelagoOrgStateSnapshot | null
  pendingApprovalCount: number
}): {
  activeDelegations: number
  totalNeedsYouCount: number
  hasOrgActivity: boolean
} {
  const { counts } = usePelagoOwnerDecisions({ hostId, target, bots, orgState, enabled: !offline })
  const activeDelegations = countDelegationsInProgress(orgState?.delegations ?? [])
  const hasOrgActivity = pendingApprovalCount > 0 || activeDelegations > 0 || counts.all > 0

  return { activeDelegations, totalNeedsYouCount: counts.all, hasOrgActivity }
}

// Always-mounted lightweight hook keeping left-rail Home, Team, and Engineering Company-Pulse counts aligned with the active host.
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useLiveDashboardSnapshot } from '@/components/dashboard/snapshot/useLiveDashboardSnapshot'
import {
  clearPelagoApprovalAlert,
  clearPelagoChatWaitAlert,
  syncPelagoApprovalAlert
} from '@/components/pelago-org/pelago-approval-alert'
import { usePelagoOrgState } from '@/components/pelago-org/use-pelago-org-state'
import { useSelectedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { usePelagoOwnerDecisions } from '@/components/ztc-dashboard/use-pelago-owner-decisions'
import { readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { ownBotHost, useLiveBotHosts } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { usePelagoChatWaitAlert } from './use-pelago-chat-wait-alert'

const ACTIVE_DELEGATION_STATUSES = new Set<PelagoDelegationRecord['status']>([
  'assigned',
  'in_progress',
  'escalated',
  'stalled'
])

export type PelagoRailAttentionCounts = {
  homeNeedsYou: number
  teamPendingApprovals: number
  activeDelegations: number
  workingAgents: number
}

const DEFAULT_ATTENTION: PelagoRailAttentionCounts = {
  homeNeedsYou: 0,
  teamPendingApprovals: 0,
  activeDelegations: 0,
  workingAgents: 0
}
let publishedAttention: PelagoRailAttentionCounts = DEFAULT_ATTENTION
let activePublishers = 0
const attentionListeners = new Set<() => void>()

function publishAttentionSnapshot(next: PelagoRailAttentionCounts): void {
  if (
    publishedAttention.homeNeedsYou === next.homeNeedsYou &&
    publishedAttention.teamPendingApprovals === next.teamPendingApprovals &&
    publishedAttention.activeDelegations === next.activeDelegations &&
    publishedAttention.workingAgents === next.workingAgents
  ) {
    return
  }
  publishedAttention = next
  for (const listener of attentionListeners) {
    listener()
  }
}

function subscribePublishedAttention(listener: () => void): () => void {
  attentionListeners.add(listener)
  return () => {
    attentionListeners.delete(listener)
  }
}

/** Read-only subscriber sharing computed attention counts without duplicating org RPC fetches. */
export function usePelagoPublishedAttention(): PelagoRailAttentionCounts {
  return useSyncExternalStore(
    subscribePublishedAttention,
    () => publishedAttention,
    () => DEFAULT_ATTENTION
  )
}

const NO_BOTS: readonly Bot[] = []

export function usePelagoRailAttention(): PelagoRailAttentionCounts {
  const dashboard = useLiveDashboardSnapshot()
  const liveHosts = useLiveBotHosts()
  const selectedHostId = useSelectedPelagoHostId()

  const activeHost = useMemo(
    () => liveHosts.find((entry) => entry.hostId === selectedHostId) ?? liveHosts[0] ?? ownBotHost(),
    [liveHosts, selectedHostId]
  )
  const activeHostId = activeHost.hostId
  const activeHostIsLive = useMemo(
    () => liveHosts.some((entry) => entry.hostId === activeHostId),
    [activeHostId, liveHosts]
  )
  const allBots = useSyncExternalStore(subscribeToBotChanges, readBots, () => NO_BOTS)
  const bots = useMemo(
    () => allBots.filter((bot) => bot.hostId === activeHostId),
    [activeHostId, allBots]
  )
  const { state: orgState } = usePelagoOrgState({
    hostId: activeHostId,
    target: activeHost.target,
    enabled: activeHostIsLive
  })
  const { counts: decisions } = usePelagoOwnerDecisions({
    hostId: activeHostId,
    target: activeHost.target,
    bots,
    orgState: activeHostIsLive ? orgState : null,
    enabled: activeHostIsLive
  })

  useEffect(() => {
    if (activeHostIsLive && orgState) {
      syncPelagoApprovalAlert(
        activeHostId,
        orgState.pendingProposals,
        orgState.pendingExternalCliAsks ?? []
      )
    }
  }, [activeHostId, activeHostIsLive, orgState])
  useEffect(
    () => () => {
      clearPelagoApprovalAlert(activeHostId)
    },
    [activeHostId, activeHostIsLive]
  )

  useEffect(
    () => () => {
      clearPelagoChatWaitAlert(selectedHostId)
    },
    [selectedHostId]
  )

  usePelagoChatWaitAlert(activeHostId, dashboard.cards)

  const workingAgents = useMemo(
    () =>
      dashboard.cards.filter(
        (card) =>
          card.bucket === 'working' &&
          (card.executionHostId ?? LOCAL_EXECUTION_HOST_ID) === activeHostId
      ).length,
    [activeHostId, dashboard.cards]
  )

  const counts = useMemo(() => {
    const org = activeHostIsLive ? orgState : null
    return {
      homeNeedsYou: decisions.all,
      teamPendingApprovals:
        (org?.pendingProposals.length ?? 0) + (org?.pendingExternalCliAsks?.length ?? 0),
      activeDelegations:
        org?.delegations.filter((task) => ACTIVE_DELEGATION_STATUSES.has(task.status)).length ?? 0,
      workingAgents
    }
  }, [activeHostIsLive, decisions.all, orgState, workingAgents])

  useEffect(() => {
    activePublishers += 1
    return () => {
      activePublishers -= 1
      if (activePublishers === 0) {
        publishAttentionSnapshot(DEFAULT_ATTENTION)
      }
    }
  }, [])

  useEffect(() => {
    publishAttentionSnapshot(counts)
  }, [counts])

  return counts
}

/** Zero-UI leaf publisher isolating attention re-renders from PelagoWorkspaceShell. */
export function PelagoRailAttentionPublisher(): null {
  usePelagoRailAttention()
  return null
}

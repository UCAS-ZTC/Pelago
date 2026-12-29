// Always-mounted lightweight hook keeping left-rail Home, Team, and Engineering Company-Pulse counts aligned with the active host.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useLiveAccessRequests } from '@/components/activity/inbox/use-live-access-requests'
import { useLiveDashboardSnapshot } from '@/components/dashboard/snapshot/useLiveDashboardSnapshot'
import {
  clearPelagoApprovalAlert,
  clearPelagoChatWaitAlert,
  syncPelagoApprovalAlert
} from '@/components/pelago-org/pelago-approval-alert'
import { fetchPelagoOrgState } from '@/components/pelago-org/pelago-org-client'
import { useWorkflowDrafts } from '@/components/pelago-workflows/pelago-workflow-drafts-store'
import { useSelectedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import {
  readBotHostState,
  readBotItemsNeedingOwner,
  readBots,
  subscribeToBotChanges
} from '@/lib/bot-catalog-snapshot'
import { ownBotHost, useLiveBotHosts } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { isQuietHeartbeatText } from '../../../../shared/ztc-bots/pelago-attention-triage'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { delegationAsksOwner } from '../../../../shared/ztc-bots/pelago-owner-attention'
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

function readLiveBotNeedsYouCountForHost(hostId: ExecutionHostId): number {
  let total = 0
  for (const bot of readBots()) {
    if (bot.hostId !== hostId || bot.paused || readBotHostState(bot.hostId) !== 'live') {
      continue
    }
    total += readBotItemsNeedingOwner(bot) ?? 0
  }
  return total
}

/** Read-only subscriber sharing computed attention counts without duplicating org RPC fetches. */
export function usePelagoPublishedAttention(): PelagoRailAttentionCounts {
  return useSyncExternalStore(
    subscribePublishedAttention,
    () => publishedAttention,
    () => DEFAULT_ATTENTION
  )
}

export function usePelagoRailAttention(): PelagoRailAttentionCounts {
  const dashboard = useLiveDashboardSnapshot()
  const liveHosts = useLiveBotHosts()
  const selectedHostId = useSelectedPelagoHostId()
  const accessRequests = useLiveAccessRequests()

  const activeHost = useMemo(
    () => liveHosts.find((entry) => entry.hostId === selectedHostId) ?? liveHosts[0] ?? ownBotHost(),
    [liveHosts, selectedHostId]
  )
  const activeHostId = activeHost.hostId
  const activeHostIsLive = useMemo(
    () => liveHosts.some((entry) => entry.hostId === activeHostId),
    [activeHostId, liveHosts]
  )

  // Reactive zero-RPC bot needs_you count scoped to active host & non-paused bots (matches inbox).
  const botNeedsYouCount = useSyncExternalStore(
    subscribeToBotChanges,
    () => readLiveBotNeedsYouCountForHost(activeHostId),
    () => 0
  )

  const activeHostRef = useRef(activeHost)
  useLayoutEffect(() => {
    activeHostRef.current = activeHost
  }, [activeHost])

  const { drafts: workflowDrafts } = useWorkflowDrafts({
    hostId: activeHostId,
    target: activeHost.target,
    enabled: activeHostIsLive
  })
  const workflowsToCheck = workflowDrafts.length

  const [orgCounts, setOrgCounts] = useState<{
    hostId: ExecutionHostId
    approvals: number
    delegations: number
    activeDelegations: number
    restartCheck: number
  }>({
    hostId: activeHostId,
    approvals: 0,
    delegations: 0,
    activeDelegations: 0,
    restartCheck: 0
  })
  const seqRef = useRef(0)

  useEffect(() => {
    let active = true
    if (!activeHostIsLive) {
      seqRef.current += 1
      setOrgCounts((prev) =>
        prev.hostId === activeHostId &&
        prev.approvals === 0 &&
        prev.delegations === 0 &&
        prev.activeDelegations === 0 &&
        prev.restartCheck === 0
          ? prev
          : { hostId: activeHostId, approvals: 0, delegations: 0, activeDelegations: 0, restartCheck: 0 }
      )
      return () => {
        active = false
      }
    }

    const hostTarget = activeHostRef.current.target
    const load = () => {
      const seq = ++seqRef.current
      void fetchPelagoOrgState(hostTarget)
        .then((snapshot) => {
          if (!active || seq !== seqRef.current) {
            return
          }
          syncPelagoApprovalAlert(
            activeHostId,
            snapshot.pendingProposals,
            snapshot.pendingExternalCliAsks ?? []
          )
          const approvals =
            snapshot.pendingProposals.length + (snapshot.pendingExternalCliAsks?.length ?? 0)
          const delegations = snapshot.delegations.filter((d) =>
            delegationAsksOwner(d, Date.now())
          ).length
          const activeDelegations = snapshot.delegations.filter((d) =>
            ACTIVE_DELEGATION_STATUSES.has(d.status)
          ).length
          const restartCheck = (snapshot.restartCheck?.findings.length ?? 0) > 0 ? 1 : 0
          setOrgCounts((prev) =>
            prev.hostId === activeHostId &&
            prev.approvals === approvals &&
            prev.delegations === delegations &&
            prev.activeDelegations === activeDelegations &&
            prev.restartCheck === restartCheck
              ? prev
              : { hostId: activeHostId, approvals, delegations, activeDelegations, restartCheck }
          )
        })
        .catch(() => {})
    }

    load()
    const unsub = onBotsChanged(load, activeHostId, { kinds: ['org', 'bot', 'events'] })
    return () => {
      active = false
      unsub()
      clearPelagoApprovalAlert(activeHostId)
    }
  }, [activeHostId, activeHostIsLive])

  useEffect(
    () => () => {
      clearPelagoChatWaitAlert(selectedHostId)
    },
    [selectedHostId]
  )

  usePelagoChatWaitAlert(activeHostId, dashboard.cards)

  const hostAccessRequestCount = useMemo(
    () => accessRequests.filter((req) => req.hostId === activeHostId).length,
    [accessRequests, activeHostId]
  )
  const { attentionAgents, workingAgents } = useMemo(() => {
    let attention = 0
    let working = 0
    for (const card of dashboard.cards) {
      if ((card.executionHostId ?? LOCAL_EXECUTION_HOST_ID) !== activeHostId) {
        continue
      }
      if (
        card.bucket === 'attention' &&
        !isQuietHeartbeatText(card.askSummary || card.lastAgentMessage)
      ) {
        attention += 1
      } else if (card.bucket === 'working') {
        working += 1
      }
    }
    return { attentionAgents: attention, workingAgents: working }
  }, [activeHostId, dashboard.cards])

  const scopedOrg =
    orgCounts.hostId === activeHostId
      ? orgCounts
      : { approvals: 0, delegations: 0, activeDelegations: 0, restartCheck: 0 }

  const counts = useMemo(
    () => ({
      homeNeedsYou:
        scopedOrg.approvals +
        scopedOrg.delegations +
        scopedOrg.restartCheck +
        botNeedsYouCount +
        hostAccessRequestCount +
        workflowsToCheck +
        attentionAgents,
      teamPendingApprovals: scopedOrg.approvals,
      activeDelegations: scopedOrg.activeDelegations,
      workingAgents
    }),
    [
      attentionAgents,
      botNeedsYouCount,
      hostAccessRequestCount,
      scopedOrg.activeDelegations,
      scopedOrg.approvals,
      scopedOrg.delegations,
      scopedOrg.restartCheck,
      workflowsToCheck,
      workingAgents
    ]
  )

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

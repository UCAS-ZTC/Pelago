// Always-mounted lightweight hook keeping left-rail Home, Team, and Engineering Company-Pulse counts live across every view & host.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useLiveAccessRequests } from '@/components/activity/inbox/use-live-access-requests'
import { useAgentBucketCounts } from '@/components/dashboard/bucket-counts/useAgentBucketCounts'
import { fetchPelagoOrgState } from '@/components/pelago-org/pelago-org-client'
import { useBots } from '@/lib/bot-catalog'
import {
  readBotHostState,
  readBotItemsNeedingOwner,
  readBots,
  subscribeToBotChanges
} from '@/lib/bot-catalog-snapshot'
import { useLiveBotHosts } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'

const ATTENTION_DELEGATION_STATUSES = new Set<PelagoDelegationRecord['status']>([
  'failed',
  'escalated',
  'stalled',
  'submitted'
])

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

function readLiveBotNeedsYouCount(): number {
  let total = 0
  for (const bot of readBots()) {
    if (bot.paused || readBotHostState(bot.hostId) !== 'live') {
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
  const agentCounts = useAgentBucketCounts()
  const allBots = useBots(true)
  const liveHosts = useLiveBotHosts()
  const accessRequests = useLiveAccessRequests()

  // Reactive zero-RPC bot needs_you count synced even when publishBotNeedsYou updates in place.
  const botNeedsYouCount = useSyncExternalStore(
    subscribeToBotChanges,
    readLiveBotNeedsYouCount,
    () => 0
  )

  const hostsWithBotsKey = useMemo(() => {
    const botHosts = new Set<string>(allBots.map((bot) => bot.hostId))
    return liveHosts
      .filter((host) => botHosts.has(host.hostId))
      .map((host) => host.hostId)
      .sort()
      .join('|')
  }, [allBots, liveHosts])

  const liveHostsRef = useRef(liveHosts)
  useLayoutEffect(() => {
    liveHostsRef.current = liveHosts
  }, [liveHosts])

  const [orgCounts, setOrgCounts] = useState<{
    approvals: number
    delegations: number
    activeDelegations: number
  }>({
    approvals: 0,
    delegations: 0,
    activeDelegations: 0
  })
  const seqRef = useRef(0)

  useEffect(() => {
    let active = true
    if (!hostsWithBotsKey) {
      seqRef.current += 1
      setOrgCounts((prev) =>
        prev.approvals === 0 && prev.delegations === 0 && prev.activeDelegations === 0
          ? prev
          : { approvals: 0, delegations: 0, activeDelegations: 0 }
      )
      return () => {
        active = false
      }
    }

    const hostIdSet = new Set(hostsWithBotsKey.split('|'))
    const targetHosts = liveHostsRef.current.filter((host) => hostIdSet.has(host.hostId))

    const load = () => {
      const seq = ++seqRef.current
      void Promise.allSettled(targetHosts.map((host) => fetchPelagoOrgState(host.target))).then(
        (results) => {
          if (!active || seq !== seqRef.current) {
            return
          }
          let approvals = 0
          let delegations = 0
          let activeDelegations = 0
          let anyFulfilled = false
          for (const result of results) {
            if (result.status !== 'fulfilled') {
              continue
            }
            anyFulfilled = true
            approvals += result.value.pendingProposals.length
            delegations += result.value.delegations.filter((d) =>
              ATTENTION_DELEGATION_STATUSES.has(d.status)
            ).length
            activeDelegations += result.value.delegations.filter((d) =>
              ACTIVE_DELEGATION_STATUSES.has(d.status)
            ).length
          }
          if (!anyFulfilled) {
            return
          }
          setOrgCounts((prev) =>
            prev.approvals === approvals &&
            prev.delegations === delegations &&
            prev.activeDelegations === activeDelegations
              ? prev
              : { approvals, delegations, activeDelegations }
          )
        }
      )
    }

    load()
    const unsubscribers = targetHosts.map((host) =>
      onBotsChanged(load, host.hostId, { kinds: ['org', 'bot', 'events'] })
    )
    return () => {
      active = false
      for (const unsub of unsubscribers) {
        unsub()
      }
    }
  }, [hostsWithBotsKey])

  const counts = useMemo(
    () => ({
      homeNeedsYou:
        orgCounts.approvals +
        orgCounts.delegations +
        botNeedsYouCount +
        accessRequests.length +
        agentCounts.attention,
      teamPendingApprovals: orgCounts.approvals,
      activeDelegations: orgCounts.activeDelegations,
      workingAgents: agentCounts.working
    }),
    [
      accessRequests.length,
      agentCounts.attention,
      agentCounts.working,
      botNeedsYouCount,
      orgCounts.activeDelegations,
      orgCounts.approvals,
      orgCounts.delegations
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

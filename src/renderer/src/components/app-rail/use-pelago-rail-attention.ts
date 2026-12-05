// Always-mounted lightweight hook keeping left-rail Home and Team attention badges live across every view.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useLiveAccessRequests } from '@/components/activity/inbox/use-live-access-requests'
import { useAgentBucketCounts } from '@/components/dashboard/bucket-counts/useAgentBucketCounts'
import { fetchPelagoOrgState } from '@/components/pelago-org/pelago-org-client'
import { useBots } from '@/lib/bot-catalog'
import { readBotItemsNeedingOwner } from '@/lib/bot-catalog-snapshot'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'

const ATTENTION_DELEGATION_STATUSES = new Set<PelagoDelegationRecord['status']>([
  'failed',
  'escalated',
  'stalled',
  'submitted'
])

export type PelagoRailAttentionCounts = {
  homeNeedsYou: number
  teamPendingApprovals: number
}

const DEFAULT_ATTENTION: PelagoRailAttentionCounts = {
  homeNeedsYou: 0,
  teamPendingApprovals: 0
}
let publishedAttention: PelagoRailAttentionCounts = DEFAULT_ATTENTION
let activePublishers = 0
const attentionListeners = new Set<() => void>()

function publishAttentionSnapshot(next: PelagoRailAttentionCounts): void {
  if (
    publishedAttention.homeNeedsYou === next.homeNeedsYou &&
    publishedAttention.teamPendingApprovals === next.teamPendingApprovals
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

/** Read-only subscriber sharing AppRail's computed attention counts without duplicating org RPC fetches. */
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
  const accessRequests = useLiveAccessRequests()
  const localHost = ownBotHost()

  const localBotCount = useMemo(
    () => allBots.filter((bot) => bot.hostId === localHost.hostId).length,
    [allBots, localHost.hostId]
  )

  // Zero-RPC bot needs_you count straight from BotChangeNotices snapshot.
  const botNeedsYouCount = useMemo(
    () => allBots.reduce((sum, bot) => sum + (readBotItemsNeedingOwner(bot) ?? 0), 0),
    [allBots]
  )

  const [orgCounts, setOrgCounts] = useState<{ approvals: number; delegations: number }>({
    approvals: 0,
    delegations: 0
  })
  const seqRef = useRef(0)

  useEffect(() => {
    let active = true
    if (localBotCount === 0) {
      seqRef.current += 1
      setOrgCounts((prev) =>
        prev.approvals === 0 && prev.delegations === 0 ? prev : { approvals: 0, delegations: 0 }
      )
      return () => {
        active = false
      }
    }

    const load = () => {
      const seq = ++seqRef.current
      void fetchPelagoOrgState(localHost.target)
        .then((snapshot) => {
          if (!active || seq !== seqRef.current) {
            return
          }
          const approvals = snapshot.pendingProposals.length
          const delegations = snapshot.delegations.filter((d) =>
            ATTENTION_DELEGATION_STATUSES.has(d.status)
          ).length
          setOrgCounts((prev) =>
            prev.approvals === approvals && prev.delegations === delegations
              ? prev
              : { approvals, delegations }
          )
        })
        .catch(() => {
          // Keep last known counts on transient transport glitches.
        })
    }

    load()
    const unsubscribe = onBotsChanged(load, localHost.hostId, { kinds: ['org', 'bot'] })
    return () => {
      active = false
      unsubscribe()
    }
  }, [localBotCount, localHost.hostId, localHost.target])

  const counts = useMemo(
    () => ({
      homeNeedsYou:
        orgCounts.approvals +
        orgCounts.delegations +
        botNeedsYouCount +
        accessRequests.length +
        agentCounts.attention,
      teamPendingApprovals: orgCounts.approvals
    }),
    [
      accessRequests.length,
      agentCounts.attention,
      botNeedsYouCount,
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

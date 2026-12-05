// Always-mounted lightweight hook keeping left-rail Home and Team attention badges live across every view.
import { useEffect, useMemo, useRef, useState } from 'react'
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
      setOrgCounts({ approvals: 0, delegations: 0 })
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

  return useMemo(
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
}

// Always-mounted lightweight hook keeping left-rail Home, Team, and Engineering Company-Pulse counts aligned with the active host.
import { useTranslate } from '@/i18n/use-translate'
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
import { countDelegationsInProgress } from '../../../../shared/ztc-bots/pelago-delegation-in-progress'
import { usePelagoChatWaitAlert } from './use-pelago-chat-wait-alert'

export type PelagoRailAttentionCounts = {
  /** The one count of what needs the owner; Home, the team page and every badge show this number. */
  homeNeedsYou: number
  activeDelegations: number
  workingAgents: number
}

const DEFAULT_ATTENTION: PelagoRailAttentionCounts = {
  homeNeedsYou: 0,
  activeDelegations: 0,
  workingAgents: 0
}
let publishedAttention: PelagoRailAttentionCounts = DEFAULT_ATTENTION
let activePublishers = 0
const attentionListeners = new Set<() => void>()

function publishAttentionSnapshot(next: PelagoRailAttentionCounts): void {
  if (
    publishedAttention.homeNeedsYou === next.homeNeedsYou &&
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
  const t = useTranslate()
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
    // Said again when the language changes, as at the start, when it is loaded after the first answer.
  }, [activeHostId, activeHostIsLive, orgState, t])
  useEffect(
    () => () => {
      // Only for another host: one that does not answer for a moment brings nothing new when it is back.
      clearPelagoApprovalAlert(activeHostId)
    },
    [activeHostId]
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
      activeDelegations: countDelegationsInProgress(org?.delegations ?? []),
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

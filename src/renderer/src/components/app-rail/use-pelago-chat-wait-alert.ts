// Alerts the owner when an employee stops in a chat for an answer. Such a wait is not a governance approval,
// so it never reaches the approvals tab; without this only a number on the rail changes.
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { revealDashboardAgent } from '@/components/dashboard/navigation/reveal-dashboard-agent'
import {
  syncPelagoChatWaitAlert,
  type PelagoChatWait
} from '@/components/pelago-org/pelago-approval-alert'
import { readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { isQuietHeartbeatText } from '../../../../shared/ztc-bots/pelago-attention-triage'

/** Employee chats on `hostId` that wait for the owner and were not opened since, newest first. */
export function pelagoChatWaits(
  cards: readonly DashboardCard[],
  bots: readonly Pick<Bot, 'hostId' | 'folderWorkspaceId' | 'name' | 'paused'>[],
  hostId: ExecutionHostId
): PelagoChatWait[] {
  const nameByWorkspace = new Map<string, string>(
    bots
      .filter((bot) => bot.hostId === hostId && !bot.paused)
      .map((bot) => [folderWorkspaceKey(bot.folderWorkspaceId), bot.name])
  )
  return cards
    .filter(
      (card) =>
        card.bucket === 'attention' &&
        card.unseen &&
        (card.executionHostId ?? LOCAL_EXECUTION_HOST_ID) === hostId &&
        nameByWorkspace.has(card.worktreeId) &&
        !isQuietHeartbeatText(card.askSummary || card.lastAgentMessage)
    )
    .toSorted((a, b) => b.stateChangedAt - a.stateChangedAt)
    .map((card) => ({
      // The time makes the next question in the same chat a new wait.
      id: `${card.paneKey}:${card.stateChangedAt}`,
      botName: nameByWorkspace.get(card.worktreeId) ?? '',
      open: () => {
        revealDashboardAgent({
          repoId: card.repoId,
          worktreeId: card.worktreeId,
          tabId: card.tabId,
          leafId: card.leafId,
          executionHostId: card.executionHostId
        })
      }
    }))
}

export function usePelagoChatWaitAlert(
  hostId: ExecutionHostId,
  cards: readonly DashboardCard[]
): void {
  const bots = useSyncExternalStore(subscribeToBotChanges, readBots, readBots)
  const waits = useMemo(() => pelagoChatWaits(cards, bots, hostId), [bots, cards, hostId])
  useEffect(() => {
    syncPelagoChatWaitAlert(hostId, waits)
  }, [hostId, waits])
}

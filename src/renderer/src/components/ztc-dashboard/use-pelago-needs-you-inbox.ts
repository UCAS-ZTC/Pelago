// Aggregates cross-app Needs-You items (Governance Approvals, Delegations, Access Requests, Bot Items, Live Coding Agents).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLiveAccessRequests } from '@/components/activity/inbox/use-live-access-requests'
import { useLiveDashboardSnapshot } from '@/components/dashboard/snapshot/useLiveDashboardSnapshot'
import { useTranslate } from '@/i18n/use-translate'
import type { HostAccessRequest } from '@/lib/bot-access-requests'
import { readBotItemsNeedingOwner } from '@/lib/bot-catalog-snapshot'
import { botTarget } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItem } from '../../../../shared/bots/bot-items'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { labelDelegationStatus } from '../pelago-org/PelagoDelegationRow'
import { formatLocalizedDelegationNote } from '../pelago-org/pelago-delegation-localized-messages'
import {
  extractExecutionProposalPreview,
  formatGovernanceRecordDisplay
} from '../pelago-org/pelago-governance-format'

export type PelagoNeedsYouItem =
  | {
      id: string
      kind: 'approval'
      priority: number
      createdAt: number
      title: string
      subtitle: string
      proposal: PelagoGovernanceProposalRecord
    }
  | {
      id: string
      kind: 'delegation'
      priority: number
      createdAt: number
      title: string
      subtitle: string
      delegation: PelagoDelegationRecord
    }
  | {
      id: string
      kind: 'access-request'
      priority: number
      createdAt: number
      title: string
      subtitle: string
      request: HostAccessRequest
    }
  | {
      id: string
      kind: 'bot-item'
      priority: number
      createdAt: number
      title: string
      subtitle: string
      bot: Bot
      item: BotItem
    }
  | {
      id: string
      kind: 'agent-session'
      priority: number
      createdAt: number
      title: string
      subtitle: string
      card: DashboardCard
    }

type BotNeedsYouEntry = { bot: Bot; item: BotItem }

const BOT_FETCH_BATCH_SIZE = 6

const ATTENTION_DELEGATION_STATUSES = new Set<PelagoDelegationRecord['status']>([
  'failed',
  'escalated',
  'stalled',
  'submitted'
])

function delegationPriority(status: PelagoDelegationRecord['status']): number {
  if (status === 'failed' || status === 'escalated') {
    return 1
  }
  if (status === 'stalled') {
    return 2
  }
  return 3
}

export function usePelagoNeedsYouInbox({
  hostId,
  bots,
  orgState
}: {
  hostId: ExecutionHostId
  bots: readonly Bot[]
  orgState: PelagoOrgStateSnapshot | null
}): {
  items: PelagoNeedsYouItem[]
  botItemsLoading: boolean
  refreshBotItems: () => Promise<void>
} {
  const t = useTranslate()
  const dashboard = useLiveDashboardSnapshot()
  const accessRequests = useLiveAccessRequests()
  const [botNeedsYou, setBotNeedsYou] = useState<BotNeedsYouEntry[]>([])
  const [botItemsLoading, setBotItemsLoading] = useState(false)
  const seqRef = useRef(0)
  const activeHostIdRef = useRef(hostId)
  const botsRef = useRef(bots)
  useLayoutEffect(() => {
    activeHostIdRef.current = hostId
    botsRef.current = bots
  }, [bots, hostId])

  const liveBotById = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots])
  const botNameById = useMemo(() => new Map(bots.map((b) => [b.id, b.name])), [bots])

  // Key on active (non-paused) bots that may actually have needs_you items so paused bots match rail attention counts.
  const candidateBotsKey = useMemo(
    () =>
      bots
        .filter((bot) => !bot.paused && readBotItemsNeedingOwner(bot) !== 0)
        .map((bot) => `${bot.id}:${readBotItemsNeedingOwner(bot) ?? '?'}`)
        .join('\0'),
    [bots]
  )

  const refreshBotItems = useCallback(async () => {
    const seq = ++seqRef.current
    const currentBots = botsRef.current.filter(
      (bot) => bot.hostId === hostId && !bot.paused && readBotItemsNeedingOwner(bot) !== 0
    )
    if (currentBots.length === 0) {
      setBotNeedsYou([])
      setBotItemsLoading(false)
      return
    }
    setBotItemsLoading(true)
    await runWithFinally(
      async () => {
        const collected: BotNeedsYouEntry[] = []
        for (let i = 0; i < currentBots.length; i += BOT_FETCH_BATCH_SIZE) {
          if (seq !== seqRef.current || activeHostIdRef.current !== hostId) {
            return
          }
          const batch = currentBots.slice(i, i + BOT_FETCH_BATCH_SIZE)
          const results = await Promise.all(
            batch.map(async (bot) => {
              try {
                const res = await callRuntimeRpc<{ items: BotItem[] }>(
                  botTarget(bot),
                  'bots.items.owner.list',
                  { botId: bot.id, summary: true }
                )
                return res.items
                  .filter((item) => item.status === 'needs_you')
                  .map((item) => ({ bot, item }))
              } catch {
                return []
              }
            })
          )
          for (const entryList of results) {
            collected.push(...entryList)
          }
        }
        if (seq !== seqRef.current || activeHostIdRef.current !== hostId) {
          return
        }
        setBotNeedsYou(collected)
      },
      () => {
        if (seq === seqRef.current && activeHostIdRef.current === hostId) {
          setBotItemsLoading(false)
        }
      }
    )
  }, [hostId])

  useEffect(() => {
    setBotNeedsYou([])
    void refreshBotItems()
    return onBotsChanged(() => void refreshBotItems(), hostId, { kinds: ['items'] })
  }, [candidateBotsKey, hostId, refreshBotItems])

  const items = useMemo<PelagoNeedsYouItem[]>(() => {
    const out: PelagoNeedsYouItem[] = []

    for (const proposal of orgState?.pendingProposals ?? []) {
      const actor =
        proposal.actorBotName || botNameById.get(proposal.actorBotId) || proposal.actorBotId
      const formatted = formatGovernanceRecordDisplay(proposal, t)
      const isA2aApproval = proposal.action === 'exec.a2a_invoke'
      const rawPreview = isA2aApproval ? extractExecutionProposalPreview(proposal) : null
      const briefTitle = (() => {
        if (isA2aApproval) {
          try {
            const parsed = JSON.parse(proposal.payloadJson || '{}') as {
              peerName?: string
              peerId?: string
              skillId?: string
              domain?: string
            }
            const peer = parsed.peerName?.trim() || parsed.peerId?.trim() || proposal.targetId
            const skill = parsed.skillId?.trim()
            return skill ? `A2A · ${peer} (${skill})` : `A2A · ${peer}`
          } catch {
            return formatted.title
          }
        }
        return formatted.title
      })()
      const briefSubtitle = (() => {
        if (!isA2aApproval || !rawPreview) {
          return `${actor} · ${formatted.actionLabel}`
        }
        const promptIdx = rawPreview.indexOf('\nprompt:')
        const promptPart =
          promptIdx !== -1
            ? rawPreview.slice(promptIdx + '\nprompt:'.length).trim()
            : rawPreview.startsWith('prompt:')
              ? rawPreview.slice('prompt:'.length).trim()
              : rawPreview
        const cleanSnippet = promptPart.replace(/\s+/g, ' ').slice(0, 140)
        return `${actor} · ${cleanSnippet}`
      })()
      out.push({
        id: `approval:${proposal.proposalId}`,
        kind: 'approval',
        priority: 0,
        createdAt: proposal.createdAt,
        title: briefTitle,
        subtitle: briefSubtitle,
        proposal
      })
    }

    for (const del of orgState?.delegations ?? []) {
      if (!ATTENTION_DELEGATION_STATUSES.has(del.status)) {
        continue
      }
      const assignee = botNameById.get(del.assigneeBotId) ?? del.assigneeBotId
      const detail =
        (del.lastError ? formatLocalizedDelegationNote(t, del.lastError) : '') ||
        del.summary ||
        labelDelegationStatus(del.status, t)
      out.push({
        id: `delegation:${del.delegationId}`,
        kind: 'delegation',
        priority: delegationPriority(del.status),
        createdAt: del.updatedAt,
        title: del.title,
        subtitle: `${assignee} · ${detail}`,
        delegation: del
      })
    }

    for (const request of accessRequests) {
      if (request.hostId !== hostId) {
        continue
      }
      const botName = botNameById.get(request.botId) ?? request.botId
      const requester =
        request.requester.name ||
        request.requester.handle ||
        request.requester.detail ||
        request.requestId
      out.push({
        id: `access:${request.hostId}:${request.requestId}`,
        kind: 'access-request',
        priority: 3,
        createdAt: request.createdAt,
        title: requester,
        subtitle: `${botName} · ${request.source}${request.workspaceName ? ` · ${request.workspaceName}` : ''}`,
        request
      })
    }

    for (const { bot, item } of botNeedsYou) {
      const liveBot = liveBotById.get(bot.id)
      if (!liveBot || liveBot.paused) {
        continue
      }
      out.push({
        id: `bot-item:${liveBot.id}:${item.uid}`,
        kind: 'bot-item',
        priority: 4,
        createdAt: item.lastActivityAt,
        title: item.title,
        subtitle: `${liveBot.name} · #${item.number}`,
        bot: liveBot,
        item
      })
    }

    for (const card of dashboard.cards) {
      if (card.bucket !== 'attention') {
        continue
      }
      if ((card.executionHostId ?? LOCAL_EXECUTION_HOST_ID) !== hostId) {
        continue
      }
      const title = card.conversationName || card.task || `${card.repoName} / ${card.worktreeName}`
      const subtitle =
        card.askSummary || card.lastAgentMessage || `${card.repoName} · ${card.worktreeName}`
      out.push({
        id: `agent:${card.paneKey}`,
        kind: 'agent-session',
        priority: 5,
        createdAt: card.stateChangedAt || card.startedAt,
        title,
        subtitle,
        card
      })
    }

    return out.toSorted((a, b) => a.priority - b.priority || b.createdAt - a.createdAt)
  }, [accessRequests, botNameById, botNeedsYou, dashboard.cards, hostId, liveBotById, orgState, t])

  return { items, botItemsLoading, refreshBotItems }
}

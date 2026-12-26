// Pure Needs-You inbox item builders & priority sorting across approvals, delegations, access, bot items & live agents.
import type { Translate } from '@/i18n/use-translate'
import type { HostAccessRequest } from '@/lib/bot-access-requests'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItem } from '../../../../shared/bots/bot-items'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { computeScreenAskIdForProposal } from '../../../../shared/approvals/screen-ask-id'
import type { UnifiedApprovalAsk } from '../../../../shared/approvals/unified-approval-ask'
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
      screenAskId?: string
      proposal: PelagoGovernanceProposalRecord
    }
  | {
      id: string
      kind: 'external-cli-ask'
      priority: number
      createdAt: number
      title: string
      subtitle: string
      screenAskId: string
      ask: UnifiedApprovalAsk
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

export type BotNeedsYouEntry = { bot: Bot; item: BotItem }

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

export function buildPelagoNeedsYouItems({
  hostId,
  orgState,
  accessRequests,
  botNeedsYou,
  dashboardCards,
  liveBotById,
  botNameById,
  t
}: {
  hostId: ExecutionHostId
  orgState: PelagoOrgStateSnapshot | null
  accessRequests: readonly HostAccessRequest[]
  botNeedsYou: readonly BotNeedsYouEntry[]
  dashboardCards: readonly DashboardCard[]
  liveBotById: ReadonlyMap<string, Bot>
  botNameById: ReadonlyMap<string, string>
  t: Translate
}): PelagoNeedsYouItem[] {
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
      screenAskId: computeScreenAskIdForProposal(proposal),
      proposal
    })
  }

  for (const ask of orgState?.pendingExternalCliAsks ?? []) {
    const actor = ask.botName || (ask.agent ? ask.agent.toUpperCase() : 'CLI')
    const detailSnippet = (ask.command || ask.detail || ask.toolName).replace(/\s+/g, ' ').slice(0, 140)
    out.push({
      id: `cli-ask:${ask.askId}`,
      kind: 'external-cli-ask',
      priority: 0,
      createdAt: ask.createdAt,
      title: ask.title,
      subtitle: `${actor} · ${detailSnippet}`,
      screenAskId: ask.screenAskId,
      ask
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

  for (const card of dashboardCards) {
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
}

export type PelagoNeedsYouFilter = 'all' | 'governance' | 'bot' | 'agent'

export function filterPelagoNeedsYouItems(
  items: readonly PelagoNeedsYouItem[],
  filter: PelagoNeedsYouFilter
): {
  govCount: number
  botCount: number
  agentCount: number
  effectiveFilter: PelagoNeedsYouFilter
  filtered: PelagoNeedsYouItem[]
} {
  const govCount = items.filter(
    (i) => i.kind === 'approval' || i.kind === 'delegation' || i.kind === 'external-cli-ask'
  ).length
  const botCount = items.filter((i) => i.kind === 'bot-item' || i.kind === 'access-request').length
  const agentCount = items.filter((i) => i.kind === 'agent-session').length
  const effectiveFilter: PelagoNeedsYouFilter =
    (filter === 'governance' && govCount === 0) ||
    (filter === 'bot' && botCount === 0) ||
    (filter === 'agent' && agentCount === 0)
      ? 'all'
      : filter
  const filtered = items.filter((item) => {
    if (effectiveFilter === 'all') {
      return true
    }
    if (effectiveFilter === 'governance') {
      return item.kind === 'approval' || item.kind === 'delegation' || item.kind === 'external-cli-ask'
    }
    if (effectiveFilter === 'bot') {
      return item.kind === 'bot-item' || item.kind === 'access-request'
    }
    return item.kind === 'agent-session'
  })
  return { govCount, botCount, agentCount, effectiveFilter, filtered }
}

// Pure Needs-You inbox item builders & priority sorting across approvals, delegations, access, bot items & live agents.
import { getIntlLocale } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { HostAccessRequest } from '@/lib/bot-access-requests'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { Bot } from '../../../../shared/bot-types'
import { isBotItemSnoozed } from '../../../../shared/bots/bot-items'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import {
  isQuietHeartbeatText,
  tidyAttentionGist
} from '../../../../shared/ztc-bots/pelago-attention-triage'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { delegationNeedsOwner } from '../../../../shared/ztc-bots/pelago-owner-attention'
import { proposalActorWords } from '@/lib/pelago-memory-source'
import { approvalMatterTitle } from '../pelago-org/pelago-approval-matter-title'
import { memoryNotesOfProposal } from '../../../../shared/ztc-bots/pelago-memory-notes'
import { computeScreenAskIdForProposal } from '../../../../shared/approvals/screen-ask-id'
import type { PelagoWorkflowDraft } from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { workflowWhenWords } from '../pelago-workflows/pelago-workflow-plan-words'
import { workflowGateAsk } from '../pelago-org/pelago-workflow-gate-ask'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { correctedLabel } from '../pelago-org/pelago-report-correction'
import { labelDelegationStatus } from '../pelago-org/PelagoDelegationRow'
import { approvalHeadline, approvalPurpose } from '../pelago-org/pelago-approval-copy'
import { companyToolAsk } from '../pelago-org/pelago-company-tool-ask'
import { formatLocalizedDelegationNote } from '../pelago-org/pelago-delegation-localized-messages'
import {
  extractExecutionProposalPreview,
  formatGovernanceRecordDisplay
} from '../pelago-org/pelago-governance-format'
import { buildDelegationQuestionInboxItems, type BotNeedsYouEntry, type PelagoNeedsYouItem } from './pelago-needs-you-inbox-filter'
import {
  formatRestartCheckInboxSubtitle,
  formatRestartCheckInboxTitle
} from './pelago-restart-check-copy'

export {
  filterPelagoNeedsYouItems,
  type BotNeedsYouEntry,
  type PelagoNeedsYouFilter,
  type PelagoNeedsYouItem
} from './pelago-needs-you-inbox-filter'

function delegationPriority(status: PelagoDelegationRecord['status']): number {
  if (status === 'failed' || status === 'escalated') {
    return 1
  }
  return status === 'stalled' ? 2 : 3
}

export function buildPelagoNeedsYouItems({
  hostId,
  orgState,
  accessRequests,
  botNeedsYou,
  dashboardCards,
  workflowDrafts = [],
  waitingDelegations,
  liveBotById,
  botNameById,
  t,
  intlLocale = getIntlLocale(),
  now = Date.now()
}: {
  hostId: ExecutionHostId
  orgState: Partial<PelagoOrgStateSnapshot> | null
  accessRequests: readonly HostAccessRequest[]
  botNeedsYou: readonly BotNeedsYouEntry[]
  dashboardCards: readonly DashboardCard[]
  workflowDrafts?: readonly PelagoWorkflowDraft[]
  /** The host's own choice of tasks that wait for the owner; without it, found among the newest tasks. */
  waitingDelegations?: readonly PelagoDelegationRecord[]
  liveBotById: ReadonlyMap<string, Bot>
  botNameById: ReadonlyMap<string, string>
  t: Translate
  intlLocale?: string
  now?: number
}): PelagoNeedsYouItem[] {
  const out: PelagoNeedsYouItem[] = []

  const restartFindings = orgState?.restartCheck?.findings ?? []
  if (restartFindings.length > 0) {
    out.push({
      id: 'restart-check:summary',
      kind: 'restart-check',
      tier: 'attention',
      priority: -1,
      createdAt: orgState?.restartCheck?.checkedAt || now,
      title: formatRestartCheckInboxTitle(restartFindings.length, t),
      subtitle: formatRestartCheckInboxSubtitle(restartFindings, t),
      findings: restartFindings
    })
  }

  for (const proposal of orgState?.pendingProposals ?? []) {
    const actor =
      proposalActorWords(proposal.actorBotName) || botNameById.get(proposal.actorBotId) || proposal.actorBotId
    const formatted = formatGovernanceRecordDisplay(proposal, t)
    const isA2aApproval = proposal.action === 'exec.a2a_invoke'
    const rawPreview = isA2aApproval ? extractExecutionProposalPreview(proposal) : null
    const notes = memoryNotesOfProposal(proposal)
    const gate = workflowGateAsk(proposal, t)
    const tool = companyToolAsk(proposal, t)
    let briefTitle = notes.length > 0 || gate || tool ? approvalHeadline(proposal, t) : approvalMatterTitle(proposal, t)
    if (isA2aApproval) {
      try {
        const parsed = JSON.parse(proposal.payloadJson || '{}') as {
          peerName?: string
          peerId?: string
          skillId?: string
        }
        const peer = parsed.peerName?.trim() || parsed.peerId?.trim() || proposal.targetId
        const skill = parsed.skillId?.trim()
        briefTitle = skill ? `A2A · ${peer} (${skill})` : `A2A · ${peer}`
      } catch {
        briefTitle = formatted.title
      }
    }
    let briefSubtitle = gate
      ? gate.reason
      : notes.length > 0
        ? notes
            .map((note) => note.text)
            .join(' · ')
            .slice(0, 140)
        : tool
          ? `${actor} · ${tool.brief}`
          : `${actor} · ${approvalPurpose(proposal) ?? formatted.actionLabel}`
    if (isA2aApproval && rawPreview) {
      const promptIdx = rawPreview.indexOf('\nprompt:')
      const promptPart =
        promptIdx !== -1
          ? rawPreview.slice(promptIdx + '\nprompt:'.length).trim()
          : rawPreview.startsWith('prompt:')
            ? rawPreview.slice('prompt:'.length).trim()
            : rawPreview
      briefSubtitle = `${actor} · ${promptPart.replace(/\s+/g, ' ').slice(0, 140)}`
    }
    out.push({
      id: `approval:${proposal.proposalId}`,
      kind: 'approval',
      tier: 'attention',
      priority: 0,
      createdAt: proposal.createdAt,
      title: briefTitle,
      subtitle: briefSubtitle,
      screenAskId: computeScreenAskIdForProposal(proposal),
      proposal
    })
  }

  for (const draft of workflowDrafts) {
    const maker = botNameById.get(draft.createdByBotId)
    const steps = t('pelago.workflows.home.steps', '{{count}} steps', {
      count: draft.plan.steps.length
    })
    out.push({
      id: `workflow-draft:${draft.pipelineId}`,
      kind: 'workflow-draft',
      tier: 'attention',
      priority: 0,
      createdAt: draft.updatedAt,
      title:
        draft.replacesVersion === null
          ? t('pelago.workflows.home.newTitle', 'New workflow to check: {{name}}', { name: draft.name })
          : t('pelago.workflows.home.changeTitle', 'Changed workflow to check: {{name}}', {
              name: draft.name
            }),
      subtitle: [maker, workflowWhenWords(draft.plan.schedule, { t, intlLocale }), steps]
        .filter(Boolean)
        .join(' · '),
      draft
    })
  }

  for (const ask of orgState?.pendingExternalCliAsks ?? []) {
    const actor = ask.botName || (ask.agent ? ask.agent.toUpperCase() : 'CLI')
    const detailSnippet = (ask.command || ask.detail || ask.toolName).replace(/\s+/g, ' ').slice(0, 140)
    out.push({
      id: `cli-ask:${ask.askId}`,
      kind: 'external-cli-ask',
      tier: 'attention',
      priority: 0,
      createdAt: ask.createdAt,
      title: ask.title,
      subtitle: `${actor} · ${detailSnippet}`,
      screenAskId: ask.screenAskId,
      ask
    })
  }

  for (const record of orgState?.automationNeedsOwner ?? []) {
    const botName =
      record.botName || (record.botId ? botNameById.get(record.botId) : null) || null
    const needsText = record.fromExternalTrigger
      ? t(
          'automations.outcome.externalRelayedNeeds',
          'Employee relayed from external content: {{needs}}',
          { needs: record.needs }
        )
      : record.needs
    out.push({
      id: `automation-needs-owner:${record.automationId}:${record.dayKey}`,
      kind: 'automation-needs-owner',
      tier: 'attention',
      priority: 1,
      createdAt: record.createdAt,
      title: record.automationName,
      subtitle: botName ? `${botName} · ${needsText}` : needsText,
      record
    })
  }

  out.push(...buildDelegationQuestionInboxItems(orgState?.pendingDelegationQuestions, botNameById, t))

  const waiting =
    waitingDelegations ??
    (orgState?.delegations ?? []).filter((del) => delegationNeedsOwner(del, now))
  for (const del of waiting) {
    const assignee = botNameById.get(del.assigneeBotId) ?? del.assigneeBotId
    const detail =
      (del.lastError ? formatLocalizedDelegationNote(t, del.lastError) : '') ||
      formatLocalizedDelegationNote(t, del.summary) ||
      labelDelegationStatus(del.status, t)
    const isSubmitted = del.status === 'submitted'
    const quiet = isSubmitted && isQuietHeartbeatText(del.summary ?? del.title)
    const gist = tidyAttentionGist(del.summary ? formatLocalizedDelegationNote(t, del.summary) : detail, del.title)
    out.push({
      id: `delegation:${del.delegationId}`,
      kind: 'delegation',
      tier: quiet ? 'quiet' : isSubmitted ? 'items' : 'attention',
      priority: delegationPriority(del.status),
      createdAt: del.updatedAt,
      title: del.title,
      subtitle: [assignee, isSubmitted ? correctedLabel(del, t) : null, gist || detail].filter(Boolean).join(' · '),
      ...(gist ? { tidyGist: gist } : {}),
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
      tier: 'attention',
      priority: 3,
      createdAt: request.createdAt,
      title: requester,
      subtitle: `${botName} · ${request.source}${request.workspaceName ? ` · ${request.workspaceName}` : ''}`,
      request
    })
  }

  for (const { bot, item } of botNeedsYou) {
    const liveBot = liveBotById.get(bot.id)
    if (!liveBot || liveBot.paused || isBotItemSnoozed(item, now)) {
      continue
    }
    const rawQuestion = item.question?.gist || item.question?.text || ''
    const quiet = isQuietHeartbeatText(rawQuestion || item.title)
    const hasExplicitDecision = Boolean(item.question?.decisions && item.question.decisions.length > 0)
    const gist = tidyAttentionGist(rawQuestion, item.title)
    out.push({
      id: `bot-item:${liveBot.id}:${item.uid}`,
      kind: 'bot-item',
      tier: quiet ? 'quiet' : hasExplicitDecision ? 'attention' : 'items',
      priority: 4,
      createdAt: item.lastActivityAt,
      title: item.title,
      subtitle: gist ? `${liveBot.name} · #${item.number} · ${gist}` : `${liveBot.name} · #${item.number}`,
      ...(gist ? { tidyGist: gist } : {}),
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
    const rawDetail = card.askSummary || card.lastAgentMessage || `${card.repoName} · ${card.worktreeName}`
    const quiet = isQuietHeartbeatText(card.askSummary || card.lastAgentMessage)
    const gist = tidyAttentionGist(rawDetail, title)
    out.push({
      id: `agent:${card.paneKey}`,
      kind: 'agent-session',
      tier: quiet ? 'quiet' : 'attention',
      priority: 5,
      createdAt: card.stateChangedAt || card.startedAt,
      title,
      subtitle: gist || rawDetail,
      ...(gist ? { tidyGist: gist } : {}),
      card
    })
  }

  return out.toSorted((a, b) => a.priority - b.priority || b.createdAt - a.createdAt)
}

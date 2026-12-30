// Types and 3-tier / category filtering for PelagoNeedsYouInbox.
import type { HostAccessRequest } from '@/lib/bot-access-requests'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { PelagoAttentionTier } from '../../../../shared/ztc-bots/pelago-attention-triage'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationQuestionRecord } from '../../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoWorkflowDraft } from '../../../../shared/ztc-bots/pelago-workflow-plan'
import type { PelagoRestartCheckFinding } from '../../../../shared/ztc-bots/pelago-restart-check-contract'
import type { PelagoAutomationNeedsOwnerRecord } from '../../../../shared/automations/history/automation-run-outcome'
import type { UnifiedApprovalAsk } from '../../../../shared/approvals/unified-approval-ask'

type NeedsYouBase = {
  id: string
  tier?: PelagoAttentionTier
  priority: number
  createdAt: number
  title: string
  subtitle: string
  tidyGist?: string
}

export type PelagoNeedsYouItem =
  | (NeedsYouBase & {
      kind: 'approval'
      screenAskId?: string
      proposal: PelagoGovernanceProposalRecord
    })
  | (NeedsYouBase & {
      kind: 'external-cli-ask'
      screenAskId: string
      ask: UnifiedApprovalAsk
    })
  | (NeedsYouBase & {
      kind: 'delegation'
      delegation: PelagoDelegationRecord
    })
  | (NeedsYouBase & {
      kind: 'delegation-question'
      question: PelagoDelegationQuestionRecord
    })
  | (NeedsYouBase & {
      kind: 'access-request'
      request: HostAccessRequest
    })
  | (NeedsYouBase & {
      kind: 'bot-item'
      bot: Bot
      item: BotItem
    })
  | (NeedsYouBase & {
      kind: 'workflow-draft'
      draft: PelagoWorkflowDraft
    })
  | (NeedsYouBase & {
      kind: 'restart-check'
      findings: readonly PelagoRestartCheckFinding[]
    })
  | (NeedsYouBase & {
      kind: 'automation-needs-owner'
      record: PelagoAutomationNeedsOwnerRecord
    })
  | (NeedsYouBase & {
      kind: 'agent-session'
      card: DashboardCard
    })

export type BotNeedsYouEntry = { bot: Bot; item: BotItem }

export type PelagoNeedsYouFilter =
  | 'all'
  | 'attention'
  | 'items'
  | 'governance'
  | 'bot'
  | 'agent'

const GOVERNANCE_KINDS: ReadonlySet<PelagoNeedsYouItem['kind']> = new Set([
  'approval',
  'delegation',
  'delegation-question',
  'external-cli-ask',
  'workflow-draft'
])

export function filterPelagoNeedsYouItems(
  items: readonly PelagoNeedsYouItem[],
  filter: PelagoNeedsYouFilter
): {
  attentionCount: number
  itemsCount: number
  govCount: number
  botCount: number
  agentCount: number
  effectiveFilter: PelagoNeedsYouFilter
  filtered: PelagoNeedsYouItem[]
} {
  const attentionCount = items.filter((i) => (i.tier ?? 'attention') === 'attention').length
  const itemsCount = items.filter((i) => i.tier === 'items').length
  const govCount = items.filter((i) => GOVERNANCE_KINDS.has(i.kind)).length
  const botCount = items.filter(
    (i) => i.kind === 'bot-item' || i.kind === 'access-request' || i.kind === 'automation-needs-owner'
  ).length
  const agentCount = items.filter((i) => i.kind === 'agent-session').length
  const effectiveFilter: PelagoNeedsYouFilter =
    (filter === 'attention' && attentionCount === 0) ||
    (filter === 'items' && itemsCount === 0) ||
    (filter === 'governance' && govCount === 0) ||
    (filter === 'bot' && botCount === 0) ||
    (filter === 'agent' && agentCount === 0)
      ? 'all'
      : filter
  const filtered = items.filter((item) => {
    if (effectiveFilter === 'all') {
      return true
    }
    if (effectiveFilter === 'attention') {
      return (item.tier ?? 'attention') === 'attention'
    }
    if (effectiveFilter === 'items') {
      return item.tier === 'items'
    }
    if (effectiveFilter === 'governance') {
      return GOVERNANCE_KINDS.has(item.kind)
    }
    if (effectiveFilter === 'bot') {
      return (
        item.kind === 'bot-item' ||
        item.kind === 'access-request' ||
        item.kind === 'automation-needs-owner'
      )
    }
    return item.kind === 'agent-session'
  })
  return { attentionCount, itemsCount, govCount, botCount, agentCount, effectiveFilter, filtered }
}

export function buildDelegationQuestionInboxItems(
  questions: readonly PelagoDelegationQuestionRecord[] | undefined,
  botNameById: ReadonlyMap<string, string>,
  t: (key: string, defaultValue: string, options?: Record<string, unknown>) => string
): PelagoNeedsYouItem[] {
  const out: PelagoNeedsYouItem[] = []
  for (const q of questions ?? []) {
    if (q.status !== 'open' || q.currentTargetBotId !== null) {
      continue
    }
    const asker =
      (q.askerBotId ? botNameById.get(q.askerBotId) : null) ??
      q.askerBotId ??
      t('pelago.org.delegation.question.employeeFallback', 'Employee')
    out.push({
      id: `delegation-question:${q.questionId}`,
      kind: 'delegation-question',
      tier: 'attention',
      priority: 0,
      createdAt: q.createdAt,
      title:
        q.taskTitle ||
        t('pelago.org.delegation.question.askedBy', '{{name}} asks', { name: asker }),
      subtitle: `${asker} · ${q.questionText}`,
      question: q
    })
  }
  return out
}

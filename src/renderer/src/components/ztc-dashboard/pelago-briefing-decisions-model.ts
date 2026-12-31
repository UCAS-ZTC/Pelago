// Pure categorization, longest-waiting-first sorting, and concise metadata for the Home "Needs your decision" card.
import type { Translate } from '@/i18n/use-translate'
import { proposalActorWords } from '@/lib/pelago-memory-source'
import { workflowGateAsk } from '../pelago-org/pelago-workflow-gate-ask'
import type { PelagoNeedsYouItem } from './pelago-needs-you-inbox-items'

export type BriefingDecisionCategory = 'stuck' | 'reply' | 'approve'
export type BriefingDecisionFilter = 'all' | BriefingDecisionCategory

export type BriefingDecisionEntry = {
  item: PelagoNeedsYouItem
  category: BriefingDecisionCategory
  categoryLabel: string
  who: string
  ago: string
  primaryActionLabel: string
}

export type BriefingDecisionCounts = {
  all: number
  stuck: number
  reply: number
  approve: number
}

const CATEGORY_RANK: Record<BriefingDecisionCategory, number> = {
  stuck: 0,
  reply: 1,
  approve: 2
}

/**
 * Exhaustively maps every existing Needs-You item source into one of the three owner-facing categories
 * so no source can ever be silently dropped.
 */
export function classifyBriefingDecision(
  item: PelagoNeedsYouItem,
  t: Translate
): BriefingDecisionCategory {
  switch (item.kind) {
    case 'restart-check':
    case 'automation-needs-owner':
    case 'agent-session':
      return 'stuck'
    case 'delegation':
      return item.delegation.status === 'failed' ||
        item.delegation.status === 'escalated' ||
        item.delegation.status === 'stalled'
        ? 'stuck'
        : 'approve'
    case 'approval': {
      const gate = workflowGateAsk(item.proposal, t)
      if (gate && (gate.kind === 'failedCheck' || gate.kind === 'toolNotUsed')) {
        return 'stuck'
      }
      return 'approve'
    }
    case 'delegation-question':
    case 'bot-item':
      return 'reply'
    case 'external-cli-ask':
    case 'workflow-draft':
    case 'access-request':
      return 'approve'
  }
}

export function resolveBriefingCategoryLabel(
  category: BriefingDecisionCategory,
  t: Translate
): string {
  switch (category) {
    case 'stuck':
      return t('pelago.briefing.decisions.category.stuck', 'Stuck')
    case 'reply':
      return t('pelago.briefing.decisions.category.reply', 'Waiting for reply')
    case 'approve':
      return t('pelago.briefing.decisions.category.approve', 'Needs approval')
  }
}

export function resolveDecisionActor(
  item: PelagoNeedsYouItem,
  botNameById: ReadonlyMap<string, string>,
  t: Translate
): string {
  switch (item.kind) {
    case 'restart-check':
      return t('pelago.briefing.decisions.actor.system', 'Pelago')
    case 'approval':
      return (
        proposalActorWords(item.proposal.actorBotName) ||
        botNameById.get(item.proposal.actorBotId) ||
        item.proposal.actorBotId
      )
    case 'external-cli-ask':
      return item.ask.botName || (item.ask.agent ? item.ask.agent.toUpperCase() : 'CLI')
    case 'delegation':
      return botNameById.get(item.delegation.assigneeBotId) ?? item.delegation.assigneeBotId
    case 'delegation-question':
      return (
        (item.question.askerBotId ? botNameById.get(item.question.askerBotId) : null) ??
        item.question.askerBotId ??
        t('pelago.org.delegation.question.employeeFallback', 'Employee')
      )
    case 'automation-needs-owner':
      return (
        item.record.botName ||
        (item.record.botId ? botNameById.get(item.record.botId) : null) ||
        t('pelago.briefing.decisions.actor.schedule', 'Scheduled task')
      )
    case 'workflow-draft':
      return (
        botNameById.get(item.draft.createdByBotId) ||
        t('pelago.org.delegation.question.employeeFallback', 'Employee')
      )
    case 'access-request':
      return botNameById.get(item.request.botId) ?? item.request.botId
    case 'bot-item':
      return item.bot.name
    case 'agent-session':
      return item.card.repoName || item.card.worktreeName || t('pelago.briefing.decisions.actor.agent', 'Coding session')
  }
}

export function formatDecisionWaitAgo(createdAt: number, now: number, t: Translate): string {
  if (!Number.isFinite(createdAt) || createdAt <= 0) {
    return t('pelago.briefing.decisions.ago.justNow', 'Just now')
  }
  const diffMin = Math.max(0, Math.floor((now - createdAt) / 60_000))
  if (diffMin < 1) {
    return t('pelago.briefing.decisions.ago.justNow', 'Just now')
  }
  if (diffMin < 60) {
    return t('pelago.briefing.decisions.ago.minutes', '{{count}} min ago', { count: diffMin })
  }
  const diffHours = Math.floor(diffMin / 60)
  if (diffHours < 24) {
    return t('pelago.briefing.decisions.ago.hours', '{{count}} hr ago', { count: diffHours })
  }
  const diffDays = Math.floor(diffHours / 24)
  return t('pelago.briefing.decisions.ago.days', '{{count}} d ago', { count: diffDays })
}

export function resolveDecisionActionLabel(
  item: PelagoNeedsYouItem,
  paused: boolean,
  t: Translate
): string {
  if (paused) {
    return t('pelago.briefing.decisions.action.view', 'View')
  }
  switch (item.kind) {
    case 'restart-check':
    case 'automation-needs-owner':
      return t('pelago.briefing.decisions.action.details', 'View details')
    case 'delegation-question':
    case 'bot-item':
      return t('pelago.briefing.decisions.action.reply', 'Reply')
    case 'workflow-draft':
      return t('pelago.briefing.decisions.action.reviewPlan', 'Review plan')
    case 'approval':
    case 'external-cli-ask':
    case 'access-request':
      return t('pelago.briefing.decisions.action.reviewRequest', 'Review request')
    case 'delegation':
      return item.delegation.status === 'submitted'
        ? t('pelago.briefing.decisions.action.reviewResult', 'Review result')
        : t('pelago.briefing.decisions.action.details', 'View details')
    case 'agent-session':
      return t('pelago.briefing.decisions.action.openSession', 'Open session')
  }
}

/**
 * Orders entries by category priority (`stuck`, `reply`, `approve`) and longest-waiting first
 * (`createdAt` ascending) within the same category.
 */
export function buildBriefingDecisionEntries({
  items,
  botNameById,
  now,
  paused = false,
  t
}: {
  items: readonly PelagoNeedsYouItem[]
  botNameById: ReadonlyMap<string, string>
  now: number
  paused?: boolean
  t: Translate
}): {
  entries: BriefingDecisionEntry[]
  counts: BriefingDecisionCounts
} {
  const counts: BriefingDecisionCounts = { all: 0, stuck: 0, reply: 0, approve: 0 }
  const mapped: BriefingDecisionEntry[] = items.map((item) => {
    const category = classifyBriefingDecision(item, t)
    counts.all += 1
    counts[category] += 1
    return {
      item,
      category,
      categoryLabel: resolveBriefingCategoryLabel(category, t),
      who: resolveDecisionActor(item, botNameById, t),
      ago: formatDecisionWaitAgo(item.createdAt, now, t),
      primaryActionLabel: resolveDecisionActionLabel(item, paused, t)
    }
  })

  mapped.sort(
    (a, b) =>
      CATEGORY_RANK[a.category] - CATEGORY_RANK[b.category] ||
      a.item.createdAt - b.item.createdAt ||
      a.item.id.localeCompare(b.item.id)
  )

  return { entries: mapped, counts }
}

export function filterBriefingDecisionEntries(
  entries: readonly BriefingDecisionEntry[],
  filter: BriefingDecisionFilter
): BriefingDecisionEntry[] {
  if (filter === 'all') {
    return [...entries]
  }
  return entries.filter((entry) => entry.category === filter)
}

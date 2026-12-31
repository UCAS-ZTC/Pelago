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
  /** Null when no employee stands behind it. */
  who: string | null
  ago: string
  primaryActionLabel: string
}

export type BriefingDecisionCounts = {
  all: number
  stuck: number
  reply: number
  approve: number
}

/** Matters the host counted that are not in the window. */
export type BriefingDecisionsLeft = {
  stuck: number
  results: number
  /** Matters of employees whose list could not be read. */
  replies: number
}

export const NO_DECISIONS_LEFT: BriefingDecisionsLeft = { stuck: 0, results: 0, replies: 0 }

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
): string | null {
  switch (item.kind) {
    case 'restart-check':
      return t('pelago.briefing.decisions.actor.system', 'Pelago')
    case 'approval':
      // Its actor's name is the workflow's own, which the title already says.
      if (workflowGateAsk(item.proposal, t)) {
        return botNameById.get(item.proposal.actorBotId) ?? null
      }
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
  t: Translate
): string {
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
      if (workflowGateAsk(item.proposal, t)) {
        return t('pelago.briefing.decisions.action.view', 'View')
      }
      return t('pelago.briefing.decisions.action.reviewRequest', 'Review request')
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

function isHandedInResult(item: PelagoNeedsYouItem): boolean {
  return item.kind === 'delegation' && item.delegation.status === 'submitted'
}

/** Requests before results. Someone waits for a request, so the longest wait comes first; of results, the newest. */
function compareEntries(a: BriefingDecisionEntry, b: BriefingDecisionEntry): number {
  const aResult = isHandedInResult(a.item)
  const byCategory = CATEGORY_RANK[a.category] - CATEGORY_RANK[b.category]
  if (byCategory !== 0 || aResult !== isHandedInResult(b.item)) {
    return byCategory || (aResult ? 1 : -1)
  }
  const byTime = a.item.createdAt - b.item.createdAt
  return (aResult ? -byTime : byTime) || a.item.id.localeCompare(b.item.id)
}

/** `counts` say how many wait in all; `entries` are those that can be shown in order so far. */
export function buildBriefingDecisionEntries({
  items,
  botNameById,
  now,
  t,
  left = NO_DECISIONS_LEFT
}: {
  items: readonly PelagoNeedsYouItem[]
  botNameById: ReadonlyMap<string, string>
  now: number
  t: Translate
  left?: BriefingDecisionsLeft
}): {
  entries: BriefingDecisionEntry[]
  counts: BriefingDecisionCounts
} {
  const counts: BriefingDecisionCounts = {
    all: left.stuck + left.results + left.replies,
    stuck: left.stuck,
    reply: left.replies,
    approve: left.results
  }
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
      primaryActionLabel: resolveDecisionActionLabel(item, t)
    }
  })
  mapped.sort(compareEntries)
  if (left.stuck === 0) {
    return { entries: mapped, counts }
  }
  // Unread stuck tasks belong between here and what comes later, so nothing later is shown before them.
  const lastRead = mapped.findLastIndex(
    (entry) => entry.category === 'stuck' && entry.item.kind === 'delegation'
  )
  return {
    entries: mapped.filter((entry, index) => entry.category !== 'stuck' || index <= lastRead),
    counts
  }
}

export function filterBriefingDecisionEntries(
  entries: readonly BriefingDecisionEntry[],
  filter: BriefingDecisionFilter,
  left: BriefingDecisionsLeft = NO_DECISIONS_LEFT
): BriefingDecisionEntry[] {
  if (filter === 'all') {
    return left.stuck > 0 ? entries.filter((entry) => entry.category === 'stuck') : [...entries]
  }
  return entries.filter((entry) => entry.category === filter)
}

/** Which of the host's lists goes on where the shown one ends. */
export function decisionListToContinue(
  filter: BriefingDecisionFilter,
  left: BriefingDecisionsLeft
): 'stuck' | 'results' | null {
  if (left.stuck > 0 && (filter === 'all' || filter === 'stuck')) {
    return 'stuck'
  }
  return left.results > 0 && (filter === 'all' || filter === 'approve') ? 'results' : null
}

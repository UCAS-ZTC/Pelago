// Low-level sample decision & daily spend builders shared by pelago-briefing-home-fixture-data.ts.
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoModelFinopsDailySummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import type { PelagoNeedsYouItem } from './pelago-needs-you-inbox-items'

export const BRIEFING_FIXTURE_NOW = Date.UTC(2026, 11, 31, 10, 0, 0)
export const BRIEFING_FIXTURE_MIN = 60_000
export const BRIEFING_FIXTURE_HOUR = 60 * BRIEFING_FIXTURE_MIN

export const BRIEFING_FIXTURE_BOT_NAMES = new Map<string, string>([
  ['bot-chief', 'Lin Zhixia'],
  ['bot-ops', 'Zhou Ning'],
  ['bot-cs', 'He Xiaoman'],
  ['bot-shop', 'Song Yuan'],
  ['bot-fin', 'Tang Li'],
  ['bot-acc', 'Fang Zhou'],
  ['bot-pm', 'Jiang Cheng'],
  ['bot-des', 'Su He']
])

export function makeFixtureDelegationItem(
  id: string,
  title: string,
  botId: string,
  status: PelagoDelegationRecord['status'],
  minutesAgo: number
): PelagoNeedsYouItem {
  const createdAt = BRIEFING_FIXTURE_NOW - minutesAgo * BRIEFING_FIXTURE_MIN
  return {
    id: `delegation:${id}`,
    kind: 'delegation',
    tier: 'attention',
    priority: status === 'submitted' ? 3 : 1,
    createdAt,
    title,
    subtitle: `${BRIEFING_FIXTURE_BOT_NAMES.get(botId) ?? botId} · ${title}`,
    delegation: {
      delegationId: id,
      issuerBotId: 'bot-chief',
      assigneeBotId: botId,
      title,
      objective: title,
      status,
      createdAt,
      updatedAt: createdAt
    } as unknown as PelagoDelegationRecord
  }
}

export function makeFixtureProposalItem(
  id: string,
  title: string,
  botId: string,
  minutesAgo: number
): PelagoNeedsYouItem {
  const createdAt = BRIEFING_FIXTURE_NOW - minutesAgo * BRIEFING_FIXTURE_MIN
  const actorBotName = BRIEFING_FIXTURE_BOT_NAMES.get(botId) ?? botId
  return {
    id: `approval:${id}`,
    kind: 'approval',
    tier: 'attention',
    priority: 0,
    createdAt,
    title,
    subtitle: `${actorBotName} · ${title}`,
    proposal: {
      proposalId: id,
      actorBotId: botId,
      actorBotName,
      action: 'org.config.update',
      targetId: id,
      payloadJson: '{}',
      reason: title,
      status: 'pending',
      createdAt,
      updatedAt: createdAt
    } as unknown as PelagoGovernanceProposalRecord
  }
}

export function makeFixtureQuestionItem(
  id: string,
  title: string,
  botId: string,
  minutesAgo: number
): PelagoNeedsYouItem {
  const createdAt = BRIEFING_FIXTURE_NOW - minutesAgo * BRIEFING_FIXTURE_MIN
  const asker = BRIEFING_FIXTURE_BOT_NAMES.get(botId) ?? botId
  return {
    id: `delegation-question:${id}`,
    kind: 'delegation-question',
    tier: 'attention',
    priority: 0,
    createdAt,
    title,
    subtitle: `${asker} · ${title}`,
    question: {
      questionId: id,
      delegationId: `del-${id}`,
      askerBotId: botId,
      currentTargetBotId: null,
      taskTitle: title,
      questionText: title,
      options: ['Continue', 'Pause for today'],
      status: 'open',
      createdAt,
      updatedAt: createdAt
    } as unknown as Extract<PelagoNeedsYouItem, { kind: 'delegation-question' }>['question']
  }
}

export function buildFixtureDailySummary(clear: boolean): PelagoModelFinopsDailySummary {
  const lastWeek = [9.6, 11.4, 12.6, 10.8, 16.8, 7.8, 6.6]
  const thisWeek = clear ? [10.2, 12, 11.4, 8.4, 0, 0, 0] : [10.2, 12, 24, 8.4, 0, 0, 0]
  const days = [...lastWeek, ...thisWeek].map((usd, idx) => {
    const isThisWeekElapsed = idx >= 7 && idx <= 10
    return {
      dayKey: `2026-12-${String(21 + idx).padStart(2, '0')}`,
      startMs: BRIEFING_FIXTURE_NOW - (10 - idx) * 24 * BRIEFING_FIXTURE_HOUR,
      endMs: BRIEFING_FIXTURE_NOW - (9 - idx) * 24 * BRIEFING_FIXTURE_HOUR,
      measuredCostUsd: usd,
      estimatedCostUsd: 0,
      measuredCalls: usd > 0 ? 12 : 0,
      estimatedCalls: 0,
      unpricedCalls: 0,
      unmeteredCalls: isThisWeekElapsed ? (idx === 10 ? 6 : 4) : 0,
      localFreeCalls: 0,
      totalCalls: (usd > 0 ? 12 : 0) + (isThisWeekElapsed ? (idx === 10 ? 6 : 4) : 0)
    }
  })
  return { days, budgetAlerts: [], generatedAt: BRIEFING_FIXTURE_NOW }
}

// Scenario data assembly for PelagoBriefingHome.fixture.tsx (normal, busy 80, clear, error, empty, paused).
import type { Translate } from '@/i18n/use-translate'
import type { UnifiedRunFailingSchedule } from '../../../../shared/automations/unified-run-history'
import {
  buildBriefingDecisionEntries,
  type BriefingDecisionCounts,
  type BriefingDecisionEntry
} from './pelago-briefing-decisions-model'
import {
  BRIEFING_FIXTURE_BOT_NAMES,
  BRIEFING_FIXTURE_HOUR,
  BRIEFING_FIXTURE_MIN,
  BRIEFING_FIXTURE_NOW,
  buildFixtureDailySummary,
  makeFixtureDelegationItem,
  makeFixtureProposalItem,
  makeFixtureQuestionItem
} from './pelago-briefing-fixture-samples'
import type { BriefingRecentResultRow } from './pelago-briefing-recent-results-model'
import {
  buildBriefingSpendViewModel,
  type BriefingSpendViewModel
} from './pelago-briefing-spend-model'
import type { PelagoNeedsYouItem } from './pelago-needs-you-inbox-items'

export type BriefingFixtureScene = 'normal' | 'busy' | 'clear' | 'error' | 'empty' | 'paused'

export function buildBriefingFixtureData(
  scene: BriefingFixtureScene,
  t: Translate
): {
  decisionEntries: BriefingDecisionEntry[]
  decisionCounts: BriefingDecisionCounts
  resultsRows: BriefingRecentResultRow[]
  doneCount: number
  failedCount: number
  spendViewModel: BriefingSpendViewModel
} {
  const empty = scene === 'empty'
  const error = scene === 'error'
  const busy = scene === 'busy'
  const clear = scene === 'clear' || empty

  const rawItems: PelagoNeedsYouItem[] =
    empty || error
      ? []
      : [
          clear
            ? makeFixtureQuestionItem('q-0', 'Which day should the weekly store sync run?', 'bot-shop', 120)
            : makeFixtureDelegationItem(
                'd-1',
                'Store order import paused — resume?',
                'bot-shop',
                'stalled',
                120
              ),
          makeFixtureQuestionItem(
            'q-1',
            clear
              ? 'When should we schedule new customer follow-ups?'
              : 'Customer list cleanup cost spiked — continue?',
            'bot-cs',
            48
          ),
          makeFixtureProposalItem('p-1', 'Approve New Year discount plan', 'bot-ops', 36),
          makeFixtureProposalItem('p-2', 'Allow Finance to read last month sales details?', 'bot-fin', 12)
        ]

  if (busy) {
    const regions = ['North', 'East', 'Central', 'South', 'Southwest', 'Northwest', 'Northeast', 'Overseas']
    const topics = [
      'refund list',
      'year-end settlement',
      'inventory audit',
      'delivery shift',
      'member follow-up',
      'quarterly budget',
      'restock plan',
      'promo pricing',
      'channel reconciliation',
      'price update'
    ]
    const botPool = ['bot-ops', 'bot-fin', 'bot-pm']
    for (let i = 0; i < 76; i += 1) {
      const label = `${regions[Math.floor(i / 10)]} ${topics[i % 10]}`
      const botId = botPool[i % botPool.length]!
      const ago = 11 - (i % 11)
      if (i < 5) {
        rawItems.push(makeFixtureDelegationItem(`busy-s-${i}`, `${label} paused — continue?`, botId, 'stalled', ago))
      } else if (i < 28) {
        rawItems.push(makeFixtureQuestionItem(`busy-q-${i}`, `Who should own ${label}?`, botId, ago))
      } else {
        rawItems.push(makeFixtureProposalItem(`busy-p-${i}`, `Confirm ${label}`, botId, ago))
      }
    }
  }

  const { entries: decisionEntries, counts: decisionCounts } = buildBriefingDecisionEntries({
    items: rawItems,
    botNameById: BRIEFING_FIXTURE_BOT_NAMES,
    now: BRIEFING_FIXTURE_NOW,
    paused: scene === 'paused',
    t
  })

  const baseResults: BriefingRecentResultRow[] =
    empty || error
      ? []
      : [
          {
            id: 'r-1',
            source: 'unified_run',
            title: 'Summarize store sales',
            who: 'Tang Li',
            occurredAt: BRIEFING_FIXTURE_NOW - 50 * BRIEFING_FIXTURE_MIN,
            timeText: t('pelago.briefing.results.timeToday', 'Today {{time}}', { time: '09:10' }),
            outcome: 'done',
            deliverable: { name: 'store-sales-daily.xlsx', path: '/tmp/store-sales-daily.xlsx' }
          },
          {
            id: 'r-2',
            source: 'unified_run',
            title: 'Organize customer follow-up notes',
            who: 'He Xiaoman',
            occurredAt: BRIEFING_FIXTURE_NOW - 75 * BRIEFING_FIXTURE_MIN,
            timeText: t('pelago.briefing.results.timeToday', 'Today {{time}}', { time: '08:45' }),
            outcome: 'done',
            deliverable: { name: 'customer-followups.docx', path: '/tmp/customer-followups.docx' }
          },
          {
            id: 'r-3',
            source: 'unified_run',
            title: 'Update product hero images',
            who: 'Su He',
            occurredAt: BRIEFING_FIXTURE_NOW - 100 * BRIEFING_FIXTURE_MIN,
            timeText: t('pelago.briefing.results.timeToday', 'Today {{time}}', { time: '08:20' }),
            outcome: clear ? 'done' : 'failed',
            deliverable: clear ? { name: 'product-hero.png', path: '/tmp/product-hero.png' } : null
          },
          {
            id: 'r-4',
            source: 'unified_run',
            title: 'Reconcile supplier invoices',
            who: 'Fang Zhou',
            occurredAt: BRIEFING_FIXTURE_NOW - 14 * BRIEFING_FIXTURE_HOUR,
            timeText: t('pelago.briefing.results.timeYesterday', 'Yesterday {{time}}', { time: '19:30' }),
            outcome: 'done',
            deliverable: { name: 'supplier-reconciliation.xlsx', path: '/tmp/supplier-reconciliation.xlsx' }
          },
          {
            id: 'r-5',
            source: 'unified_run',
            title: 'Compile product review notes',
            who: 'Jiang Cheng',
            occurredAt: BRIEFING_FIXTURE_NOW - 16 * BRIEFING_FIXTURE_HOUR,
            timeText: t('pelago.briefing.results.timeYesterday', 'Yesterday {{time}}', { time: '17:50' }),
            outcome: 'done',
            deliverable: { name: 'product-review.pdf', path: '/tmp/product-review.pdf' }
          },
          {
            id: 'r-6',
            source: 'daily_briefing',
            title: 'Daily Briefing',
            who: 'Lin Zhixia',
            occurredAt: BRIEFING_FIXTURE_NOW - 18 * BRIEFING_FIXTURE_HOUR,
            timeText: t('pelago.briefing.results.timeYesterday', 'Yesterday {{time}}', { time: '16:15' }),
            outcome: 'done',
            deliverable: null
          }
        ]

  const doneCount = empty || error ? 0 : busy ? 30 : baseResults.filter((r) => r.outcome === 'done').length
  const failedCount = empty || error ? 0 : busy ? 3 : baseResults.filter((r) => r.outcome === 'failed').length

  const failingSchedules: UnifiedRunFailingSchedule[] = clear || error
    ? []
    : [
        {
          automationId: 'auto-inventory',
          automationName: 'Inventory sync',
          botId: 'bot-ops',
          botName: 'Zhou Ning',
          consecutiveFailures: 3,
          latestRunId: 'run-99',
          latestOccurredAt: BRIEFING_FIXTURE_NOW - 30 * BRIEFING_FIXTURE_MIN
        }
      ]

  const spendViewModel = buildBriefingSpendViewModel({
    dailyData: empty || error ? null : buildFixtureDailySummary(clear),
    fallbackSummary: null,
    todayWeekdayIndex: 3,
    failingSchedules,
    t
  })

  return {
    decisionEntries,
    decisionCounts,
    resultsRows: baseResults,
    doneCount,
    failedCount,
    spendViewModel
  }
}

import { describe, expect, it } from 'vitest'
import { ZtcCardUpsertParams } from '../ztc-cards/ztc-card-schema'
import type { PelagoModelFinopsSummary } from './pelago-model-finops-types'
import {
  PELAGO_DIGEST_CARD_IDS,
  buildPelagoOperatingDigest,
  isPelagoDigestCardId
} from './pelago-operating-digest'

const HOUR = 60 * 60 * 1000
const NOW = Date.UTC(2026, 5, 10, 9, 0, 0)

function makeFinops(overrides: Partial<PelagoModelFinopsSummary> = {}): PelagoModelFinopsSummary {
  return {
    windowDays: 7,
    generatedAt: NOW,
    totalCalls: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCacheReadTokens: 0,
    measuredCostUsd: 0,
    estimatedCostUsd: 0,
    totalQuotaUnits: 0,
    frontierBaselineUsd: 0,
    estimatedSavingsUsd: 0,
    estimatedSavingsPercent: 0,
    frontierBaselineQuotaUnits: 0,
    savedQuotaUnits: 0,
    failoverCalls: 0,
    byTier: [],
    byAgent: [],
    byBot: [],
    budgetAlerts: [],
    ...overrides
  }
}

describe('pelago-operating-digest', () => {
  it('produces an honest neutral zero-activity digest that passes strict card upsert schema', () => {
    const result = buildPelagoOperatingDigest({
      period: 'daily',
      now: NOW,
      bots: [{ id: 'b1', name: 'Chief', paused: false }],
      delegations: [],
      pendingProposalCount: 0,
      events: [],
      rules: [],
      finops: null
    })

    expect(result.hasActivity).toBe(false)
    expect(result.cardPayload.cardId).toBe(PELAGO_DIGEST_CARD_IDS.daily)
    expect(result.cardPayload.status).toBe('neutral')
    expect(
      result.cardPayload.blocks.some((b) => b.type === 'markdown' && b.id === 'digest-empty')
    ).toBe(true)
    expect(ZtcCardUpsertParams.safeParse(result.cardPayload).success).toBe(true)
    expect(isPelagoDigestCardId('pelago-digest-daily')).toBe('daily')
    expect(isPelagoDigestCardId('pelago-digest-weekly')).toBe('weekly')
    expect(isPelagoDigestCardId('other-card')).toBeNull()
  })

  it('filters strictly by [now - window, now], caps anomalies at top 3 newest, and separates cost bases', () => {
    const result = buildPelagoOperatingDigest({
      period: 'daily',
      now: NOW,
      pinned: true,
      bots: [
        { id: 'b1', name: 'Chief', paused: false },
        { id: 'b2', name: 'Writer', paused: true }
      ],
      delegations: [
        {
          delegationId: 'd-in',
          status: 'accepted',
          createdAt: NOW - 40 * HOUR,
          updatedAt: NOW - 2 * HOUR,
          settledAt: NOW - 2 * HOUR
        },
        {
          delegationId: 'd-old',
          status: 'accepted',
          createdAt: NOW - 48 * HOUR,
          updatedAt: NOW - 25 * HOUR,
          settledAt: NOW - 25 * HOUR
        },
        {
          delegationId: 'd-stalled',
          status: 'stalled',
          createdAt: NOW - 10 * HOUR,
          updatedAt: NOW - 1 * HOUR,
          settledAt: null
        }
      ],
      pendingProposalCount: 2,
      events: [
        {
          eventId: 'e-old',
          type: 'worker.failed',
          occurredAt: NOW - 24 * HOUR - 1,
          subject: 'stale',
          result: {}
        },
        {
          eventId: 'e-future',
          type: 'worker.failed',
          occurredAt: NOW + 1,
          subject: 'skew',
          result: {}
        },
        {
          eventId: 'e-1',
          type: 'worker.failed',
          occurredAt: NOW - 4 * HOUR,
          subject: 'first',
          result: {}
        },
        {
          eventId: 'e-2',
          type: 'bot.custom',
          occurredAt: NOW - 3 * HOUR,
          subject: 'err-flag',
          result: { ok: false }
        },
        {
          eventId: 'e-3',
          type: 'delegation.escalated',
          occurredAt: NOW - 2 * HOUR,
          subject: 'third',
          result: {}
        },
        {
          eventId: 'e-4',
          type: 'automation.failed',
          occurredAt: NOW - 1 * HOUR,
          subject: 'newest',
          result: {}
        },
        {
          eventId: 'e-ok',
          type: 'worker.done',
          occurredAt: NOW - 30 * 60 * 1000,
          subject: 'good',
          result: { ok: true }
        }
      ],
      rules: [
        { enabled: true, circuitBroken: false },
        { enabled: true, circuitBroken: true }
      ],
      finops: makeFinops({
        windowDays: 1,
        totalCalls: 10,
        measuredCostUsd: 1.25,
        estimatedCostUsd: 0.4,
        totalQuotaUnits: 12,
        failoverCalls: 1,
        byTier: [
          {
            tier: 'economy',
            calls: 2,
            inputTokens: 1000,
            outputTokens: 200,
            cacheReadTokens: 0,
            measuredCostUsd: 0.05,
            estimatedCostUsd: 0,
            quotaUnits: 0
          },
          {
            tier: 'frontier',
            calls: 8,
            inputTokens: 8000,
            outputTokens: 2000,
            cacheReadTokens: 0,
            measuredCostUsd: 1.2,
            estimatedCostUsd: 0.4,
            quotaUnits: 12
          }
        ]
      })
    })

    expect(result.hasActivity).toBe(true)
    expect(result.cardPayload.status).toBe('error')
    expect(result.cardPayload.pinned).toBe(true)
    expect(result.stats).toMatchObject({
      totalBots: 2,
      activeBots: 1,
      pausedBots: 1,
      completedDelegations: 1,
      activeDelegations: 1,
      stalledDelegations: 1,
      pendingProposals: 2,
      totalEvents: 5,
      failureEvents: 4,
      activeRules: 1,
      circuitBrokenRules: 1,
      finopsCalls: 10,
      finopsMeasuredUsd: 1.25,
      finopsEstimatedUsd: 0.4,
      finopsQuotaUnits: 12
    })

    const tableBlock = result.cardPayload.blocks.find((b) => b.type === 'table')
    expect(tableBlock?.type).toBe('table')
    if (tableBlock?.type === 'table') {
      expect(tableBlock.rows.map((r) => r.id)).toEqual(['e-4', 'e-3', 'e-2'])
    }
    const costNote = result.cardPayload.blocks.find((b) => b.id === 'digest-finops-note')
    expect(costNote?.type).toBe('markdown')
    if (costNote?.type === 'markdown') {
      expect(costNote.content).toContain('Measured: $1.25')
      expect(costNote.content).toContain('Estimated: ~$0.40')
      expect(costNote.content).toContain('Quota units: 12')
    }
    expect(ZtcCardUpsertParams.safeParse(result.cardPayload).success).toBe(true)
  })

  it('marks truncated 200-event captures, preserves span when requested, and clips oversized labels', () => {
    const events = Array.from({ length: 5 }, (_, idx) => ({
      eventId: idx === 0 ? '' : `ev-${idx}`,
      type: 'worker.failed',
      occurredAt: NOW - (idx + 1) * 60_000,
      subject: 'x'.repeat(200),
      result: {}
    }))
    const result = buildPelagoOperatingDigest({
      period: 'weekly',
      now: NOW,
      preserveSpan: true,
      eventsTruncated: true,
      eventFetchLimit: 5,
      bots: [],
      delegations: [],
      pendingProposalCount: 0,
      events,
      rules: [],
      labels: {
        weeklyTitle: '   ',
        failuresTableTitle: 'F'.repeat(200),
        colEventType: 'E'.repeat(120),
        colSubject: 'S'.repeat(120),
        colTime: 'T'.repeat(120)
      }
    })

    expect(result.cardPayload.span).toBeUndefined()
    expect(result.cardPayload.title).toBe('Weekly Operating Review')
    expect(result.cardPayload.blocks.some((b) => b.id === 'digest-truncated')).toBe(true)
    const kpiBlock = result.cardPayload.blocks.find((b) => b.id === 'digest-kpis')
    expect(kpiBlock?.type).toBe('metrics')
    if (kpiBlock?.type === 'metrics') {
      expect(kpiBlock.items[3]?.value).toBe('5+')
    }
    expect(ZtcCardUpsertParams.safeParse(result.cardPayload).success).toBe(true)
  })

  it('[C-05] localizes failed delegation count in markdown summary via labels.metricDelegationsFailed', () => {
    const result = buildPelagoOperatingDigest({
      period: 'daily',
      now: NOW,
      bots: [{ id: 'b1', name: 'Chief', paused: false }],
      delegations: [],
      pendingProposalCount: 0,
      events: [],
      rules: [],
      labels: {
        metricDelegations: '已完成委派',
        metricDelegationsDelta: (active) => `${active} 进行中`,
        metricDelegationsFailed: (failed) => `${failed} 失败`
      }
    })
    expect(result.summaryText).toContain('0 失败')
    expect(result.summaryText).not.toContain('0 failed')
  })
})

import { describe, expect, it } from 'vitest'
import type { PelagoModelBotUsageRow, PelagoModelFinopsSummary } from './pelago-model-finops-types'
import type { PelagoModelPolicy, PelagoRoutableTier } from './pelago-model-registry-schema'
import { analyzePelagoFinopsRoi, mergePelagoRoiPolicyPatch } from './pelago-finops-roi'

function makeSummary(byBot: PelagoModelBotUsageRow[]): PelagoModelFinopsSummary {
  return {
    windowDays: 7,
    generatedAt: 1_700_000_000_000,
    totalCalls: byBot.reduce((sum, r) => sum + r.calls, 0),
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
    failoverCalls: byBot.reduce((sum, r) => sum + r.failoverCalls, 0),
    byTier: [],
    byAgent: [],
    byBot,
    budgetAlerts: []
  }
}

describe('pelago-finops-roi', () => {
  it('ignores employees below the 5-call minimum sample threshold', () => {
    const report = analyzePelagoFinopsRoi(
      makeSummary([
        {
          botId: 'tiny',
          calls: 4,
          measuredCostUsd: 2,
          estimatedCostUsd: 0,
          quotaUnits: 0,
          failoverCalls: 4,
          tierCalls: { frontier: 4 },
          tierMeasuredCostUsd: { frontier: 2 }
        }
      ])
    )
    expect(report.legacyHostMissingBreakdown).toBe(false)
    expect(report.recommendations).toEqual([])
  })

  it('flags frontier overload (>=70%) and high failover (>=25%) while keeping cost bases separate', () => {
    const effectiveMax = new Map<string, PelagoRoutableTier | undefined>([
      ['already-capped', 'balanced'],
      ['heavy-frontier', 'frontier']
    ])

    const report = analyzePelagoFinopsRoi(
      makeSummary([
        {
          botId: 'already-capped',
          calls: 10,
          measuredCostUsd: 5,
          estimatedCostUsd: 0,
          quotaUnits: 0,
          failoverCalls: 0,
          tierCalls: { frontier: 9, balanced: 1 }
        },
        {
          botId: 'heavy-frontier',
          calls: 10,
          measuredCostUsd: 3.25,
          estimatedCostUsd: 1.5,
          quotaUnits: 20,
          failoverCalls: 3,
          tierCalls: { frontier: 7, balanced: 3 },
          tierMeasuredCostUsd: { frontier: 3.1 },
          tierEstimatedCostUsd: { frontier: 1.4 },
          tierQuotaUnits: { frontier: 15 }
        },
        {
          botId: 'healthy',
          calls: 10,
          measuredCostUsd: 1,
          estimatedCostUsd: 0,
          quotaUnits: 0,
          failoverCalls: 2,
          tierCalls: { frontier: 6, balanced: 4 }
        }
      ]),
      effectiveMax
    )

    expect(report.legacyHostMissingBreakdown).toBe(false)
    expect(report.recommendations).toEqual([
      {
        kind: 'frontier_overload',
        botId: 'heavy-frontier',
        totalCalls: 10,
        frontierCalls: 7,
        frontierSharePct: 70,
        frontierMeasuredUsd: 3.1,
        frontierEstimatedUsd: 1.4,
        frontierQuotaUnits: 15,
        suggestedPatch: { routingMode: 'policy', maxTier: 'balanced' }
      },
      {
        kind: 'high_failover',
        botId: 'heavy-frontier',
        totalCalls: 10,
        failoverCalls: 3,
        failoverRatePct: 30
      }
    ])
  })

  it('suppresses false-positive frontier recommendations when inherited company cap is already balanced', () => {
    const report = analyzePelagoFinopsRoi(
      makeSummary([
        {
          botId: 'inherited-bot',
          calls: 10,
          measuredCostUsd: 2,
          estimatedCostUsd: 0,
          quotaUnits: 0,
          failoverCalls: 0,
          tierCalls: { frontier: 9 }
        }
      ]),
      undefined,
      'balanced'
    )
    expect(report.recommendations).toEqual([])
  })

  it('flags legacyHostMissingBreakdown when older remote hosts omit tierCalls', () => {
    const report = analyzePelagoFinopsRoi(
      makeSummary([
        {
          botId: 'remote-bot',
          calls: 8,
          measuredCostUsd: 1,
          estimatedCostUsd: 0,
          quotaUnits: 0,
          failoverCalls: 0
        }
      ])
    )
    expect(report.legacyHostMissingBreakdown).toBe(true)
    expect(report.recommendations).toEqual([])
  })

  it('filters out pseudo-bot IDs like __direct__ from ROI policy recommendations', () => {
    const report = analyzePelagoFinopsRoi(
      makeSummary([
        {
          botId: '__direct__',
          calls: 25,
          measuredCostUsd: 12,
          estimatedCostUsd: 0,
          quotaUnits: 25,
          failoverCalls: 10,
          tierCalls: { frontier: 24, balanced: 1 },
          tierMeasuredCostUsd: { frontier: 11.8 }
        },
        {
          botId: 'real-bot',
          calls: 10,
          measuredCostUsd: 4,
          estimatedCostUsd: 0,
          quotaUnits: 10,
          failoverCalls: 0,
          tierCalls: { frontier: 8, balanced: 2 },
          tierMeasuredCostUsd: { frontier: 3.5 }
        }
      ])
    )
    expect(report.recommendations.map((r) => r.botId)).toEqual(['real-bot'])
  })

  it('merges ROI patch without dropping budgets and refuses widening a stricter economy cap', () => {
    const existing: PelagoModelPolicy = {
      routingMode: 'fixed',
      quotaFailover: true,
      budget: { dailyHardUsd: 12 }
    }
    expect(
      mergePelagoRoiPolicyPatch(existing, { routingMode: 'policy', maxTier: 'balanced' })
    ).toEqual({
      routingMode: 'policy',
      maxTier: 'balanced',
      quotaFailover: true,
      budget: { dailyHardUsd: 12 }
    })

    const lockedEconomy: PelagoModelPolicy = {
      routingMode: 'fixed',
      maxTier: 'economy'
    }
    expect(
      mergePelagoRoiPolicyPatch(lockedEconomy, { routingMode: 'policy', maxTier: 'balanced' })
    ).toBeNull()
  })
})

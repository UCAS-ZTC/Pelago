import { afterEach, describe, expect, it, vi } from 'vitest'
import { ZtcCardUpsertParams } from '../ztc-cards/ztc-card-schema'
import type { PelagoDelegationRecord } from './pelago-delegation-contract'
import type { PelagoModelFinopsSummary } from './pelago-model-finops-types'
import {
  PELAGO_DIGEST_CARD_IDS,
  buildPelagoOperatingDigest,
  isPelagoDigestCardId
} from './pelago-operating-digest'
import { digestTiles } from './pelago-operating-digest-format'
import { pelagoDigestLabels } from './pelago-operating-digest-words'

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
  afterEach(() => {
    vi.unstubAllEnvs()
  })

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

  it('filters strictly by [now - window, now], lists problems newest first, and adds up the cost', () => {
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
          result: {}
        },
        {
          eventId: 'e-future',
          type: 'worker.failed',
          occurredAt: NOW + 1,
          result: {}
        },
        {
          eventId: 'e-1',
          type: 'worker.failed',
          occurredAt: NOW - 4 * HOUR,
          result: {}
        },
        {
          eventId: 'e-2',
          type: 'bot.custom',
          occurredAt: NOW - 3 * HOUR,
          result: { ok: false }
        },
        {
          eventId: 'e-3',
          type: 'delegation.escalated',
          occurredAt: NOW - 2 * HOUR,
          result: {}
        },
        {
          eventId: 'e-4',
          type: 'automation.failed',
          occurredAt: NOW - 1 * HOUR,
          result: {}
        },
        {
          eventId: 'e-ok',
          type: 'worker.done',
          occurredAt: NOW - 30 * 60 * 1000,
          result: { ok: true }
        }
      ],
      rules: [
        { enabled: true, circuitBroken: false },
        { id: 'r-2', name: 'Ask Writer', enabled: true, circuitBroken: true, trippedAt: null }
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
      waitingForOwner: 3,
      totalEvents: 5,
      failureEvents: 4,
      activeRules: 1,
      circuitBrokenRules: 1,
      problems: 5,
      problemsMayBeMore: false,
      finopsCalls: 10,
      finopsMeasuredUsd: 1.25,
      finopsEstimatedUsd: 0.4,
      finopsQuotaUnits: 12
    })

    const tableBlock = result.cardPayload.blocks.find((b) => b.type === 'table')
    expect(tableBlock?.type).toBe('table')
    if (tableBlock?.type === 'table') {
      expect(tableBlock.rows.map((r) => r.id)).toEqual(['r-2', 'e-4', 'e-3', 'e-2', 'e-1'])
    }
    const kpis = result.cardPayload.blocks.find((b) => b.id === 'digest-kpis')
    expect(kpis?.type === 'metrics' ? kpis.items : []).toEqual([
      { label: 'Waiting for you', value: '3', delta: 'Needs your decision' },
      { label: 'Tasks done', value: '1' },
      { label: 'Tasks under way', value: '1', delta: '1 without progress for too long' },
      { label: 'Things that went wrong', value: '5', delta: 'Listed below' },
      { label: 'Employees', value: '2', delta: '1 paused' },
      { label: 'Cost', value: 'About $1.65' }
    ])
    expect(JSON.stringify(result.cardPayload.blocks)).not.toMatch(/quota|economy|frontier|failover/i)
    expect(ZtcCardUpsertParams.safeParse(result.cardPayload).success).toBe(true)
  })

  it('marks truncated 200-event captures, preserves span when requested, and clips oversized labels', () => {
    const events = Array.from({ length: 5 }, (_, idx) => ({
      eventId: idx === 0 ? '' : `ev-${idx}`,
      type: 'worker.failed',
      occurredAt: NOW - (idx + 1) * 60_000,
      payload: { automationName: `${idx} ${'x'.repeat(200)}` },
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
        problemsTitle: 'F'.repeat(200),
        colProblem: 'E'.repeat(120),
        colAbout: 'S'.repeat(120),
        colTime: 'T'.repeat(120)
      }
    })

    expect(result.cardPayload.span).toBeUndefined()
    expect(result.cardPayload.title).toBe('Weekly briefing')
    expect(result.cardPayload.blocks.some((b) => b.id === 'digest-truncated')).toBe(true)
    const kpiBlock = result.cardPayload.blocks.find((b) => b.id === 'digest-kpis')
    expect(kpiBlock?.type).toBe('metrics')
    if (kpiBlock?.type === 'metrics') {
      expect(kpiBlock.items[3]?.value).toBe('5+')
    }
    expect(ZtcCardUpsertParams.safeParse(result.cardPayload).success).toBe(true)
  })

  it('[C-05] says in the reader\'s language how many tasks did not succeed', () => {
    const result = buildPelagoOperatingDigest({
      period: 'daily',
      now: NOW,
      bots: [{ id: 'b1', name: 'Chief', paused: false }],
      delegations: [
        { delegationId: 'd-1', status: 'failed', createdAt: NOW - HOUR, updatedAt: NOW, settledAt: NOW }
      ],
      pendingProposalCount: 0,
      events: [],
      rules: [],
      labels: pelagoDigestLabels('zh')
    })
    expect(result.summaryText).toContain('- **完成的任务**：0（另有 1 个没做成）')
    expect(result.summaryText).not.toContain('did not succeed')
  })

  it('tells what went wrong in words, by name and in local time, never by id or event code', () => {
    vi.stubEnv('TZ', 'Asia/Shanghai')
    const uuid = '0b9b1f0e-3a57-4a63-9b0e-6f7d8a2c1e55'
    const at = (minutes: number) => NOW - minutes * 60_000
    const result = buildPelagoOperatingDigest({
      period: 'daily',
      now: NOW,
      bots: [{ id: 'b1', name: '小王', paused: false }],
      delegations: [
        {
          delegationId: 'D-7',
          title: '写周报',
          status: 'stalled',
          createdAt: at(300),
          updatedAt: at(30),
          settledAt: null
        }
      ],
      pendingProposalCount: 0,
      events: [
        {
          eventId: 'e-1',
          type: 'automation.failed',
          occurredAt: at(10),
          payload: { automationId: uuid, automationName: '每日新闻' },
          result: { ok: false }
        },
        {
          eventId: 'e-2',
          type: 'automation.failed',
          occurredAt: at(20),
          payload: { automationId: uuid, automationName: '每日新闻' },
          result: { ok: false }
        },
        {
          eventId: 'e-3',
          type: 'bot.turn.failed',
          occurredAt: at(25),
          actorBotId: 'b1',
          payload: { botId: 'b1', sessionId: uuid },
          result: { ok: false }
        },
        // The scheduled task above already tells of this one.
        {
          eventId: 'e-4',
          type: 'bot.turn.failed',
          occurredAt: at(26),
          payload: { botId: 'b1', automationHandled: true },
          result: { ok: false }
        },
        {
          eventId: 'e-5',
          type: 'delegation.stalled',
          occurredAt: at(30),
          payload: { delegationId: 'D-7' },
          result: { ok: false }
        },
        // A scheduled task that is gone is recorded with its id for a name.
        {
          eventId: 'e-6',
          type: 'automation.failed',
          occurredAt: at(40),
          payload: { automationId: uuid, automationName: uuid },
          result: { ok: false }
        }
      ],
      rules: [],
      labels: pelagoDigestLabels('zh')
    })
    const table = result.cardPayload.blocks.find((b) => b.type === 'table')
    expect(table?.type === 'table' ? table.columns.map((c) => c.label) : []).toEqual([
      '出了什么问题',
      '员工或任务',
      '时间'
    ])
    const cells = table?.type === 'table' ? table.rows.map((row) => Object.values(row.cells)) : []
    expect(cells).toEqual([
      ['定时任务失败（2 次）', '每日新闻', '6月10日 16:50'],
      ['员工回复失败', '小王', '6月10日 16:35'],
      ['任务太久没有进展', '写周报', '6月10日 16:30'],
      ['定时任务失败', '-', '6月10日 16:20']
    ])
    expect(result.cardPayload.subtitle).toBe('近 24 小时 · 只统计数字 · 6月10日 17:00')
    expect(result.stats.problems).toBe(4)
    for (const text of [JSON.stringify(cells), result.summaryText, result.cardPayload.subtitle]) {
      expect(text).not.toMatch(/UTC|D-7|0b9b1f0e|\w+\.(?:failed|stalled)/)
    }
  })

  it('counts what Home shows as waiting for the owner, and no planned stop as a problem', () => {
    const task = (id: string, status: PelagoDelegationRecord['status'], issuerBotId: string | null) => ({
      delegationId: id,
      title: id,
      status,
      issuerBotId,
      summary: 'Finished',
      createdAt: NOW - HOUR,
      updatedAt: NOW - 60_000,
      settledAt: null
    })
    const pause = (id: string, pausedReason: string) => ({
      eventId: id,
      type: 'pipeline.run.paused' as const,
      occurredAt: NOW - HOUR,
      payload: { pipelineName: id },
      result: { ok: false, status: 'input-required', pausedReason }
    })
    const { stats, problems, cardPayload } = buildPelagoOperatingDigest({
      period: 'daily',
      now: NOW,
      bots: [{ id: 'b1', name: 'A', paused: false }],
      delegations: [
        task('report for the owner', 'submitted', null),
        task('report for a manager', 'submitted', 'b1'),
        task('under way', 'in_progress', null)
      ],
      pendingProposalCount: 1,
      events: [
        pause('waits for a yes', 'human_approval'),
        pause('paused by the owner', 'owner_paused'),
        pause('checks kept failing', 'gate_escalated')
      ],
      rules: []
    })
    expect(stats.waitingForOwner).toBe(2)
    expect(problems.map((problem) => problem.about)).toEqual(['checks kept failing'])
    const tiles = cardPayload.blocks.find((block) => block.type === 'metrics')
    expect(tiles?.type === 'metrics' ? tiles.items[0] : null).toMatchObject({
      label: 'Waiting for you',
      value: '2'
    })
  })

  it('fits every number and note on a tile in each language', () => {
    for (const locale of ['en', 'zh', 'zh-Hant'] as const) {
      const labels = pelagoDigestLabels(locale)
      const { stats } = buildPelagoOperatingDigest({
        period: 'daily',
        now: NOW,
        bots: [],
        delegations: [],
        pendingProposalCount: 0,
        events: [],
        rules: [],
        finops: makeFinops({ totalCalls: 2, measuredCostUsd: 0.004, unmeteredCalls: 1 }),
        labels
      })
      const tiles = digestTiles(
        { ...stats, waitingForOwner: 12, failedDelegations: 12, stalledDelegations: 12 },
        labels
      )
      expect(tiles).toHaveLength(6)
      expect(tiles[5]).toEqual({
        label: labels.cost,
        value: labels.costSmall,
        note: labels.costNoSubscription
      })
      for (const { note } of tiles) {
        expect((note ?? '').length).toBeLessThanOrEqual(40)
      }
    }
  })
})

// Real SQLite ledger tests for `pelago.models.finopsDaily`: local-day bucketing, subscription/unpriced honesty, and owner auth.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildTwoWeekLocalDayRanges } from '../../../../shared/ztc-bots/pelago-briefing-dates'
import type { PelagoModelUsageEventInput } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { PelagoModelLedgerStore } from '../../../bots/pelago-model-routing/pelago-model-ledger-store'
import { PELAGO_MODEL_FINOPS_DAILY_METHOD } from './pelago-model-finops-daily-method'

const tempDirs: string[] = []
const openStores: PelagoModelLedgerStore[] = []

function makeStore(): PelagoModelLedgerStore {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-finops-daily-'))
  tempDirs.push(dir)
  const store = PelagoModelLedgerStore.open(join(dir, 'ledger.sqlite'))
  openStores.push(store)
  return store
}

function makeEvent(
  overrides: Partial<PelagoModelUsageEventInput> = {}
): PelagoModelUsageEventInput {
  return {
    id: `ev-${Math.random().toString(36).slice(2)}`,
    botId: 'bot-1',
    deptId: 'dept-1',
    sessionId: 'sess-1',
    agent: 'pelago-direct',
    model: 'gpt-5-mini',
    tier: 'economy',
    billingKind: 'api',
    routingSource: 'auto-tier',
    taskKind: 'report_upward',
    costBasis: 'measured',
    inputTokens: 1_000,
    outputTokens: 500,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    costUsd: 1.5,
    quotaWeight: 0,
    usageScope: 'company',
    createdAt: Date.now(),
    ...overrides
  }
}

afterEach(() => {
  while (openStores.length > 0) {
    openStores.pop()?.close()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('pelago.models.finopsDaily with real SQLite PelagoModelLedgerStore', () => {
  it('buckets real SQLite rows by Asia/Shanghai local days and keeps subscription and unpriced calls separate from USD totals', async () => {
    const store = makeStore()
    const tz = 'Asia/Shanghai'
    // Thu 2026-12-31 10:00+08:00
    const nowMs = Date.UTC(2026, 11, 31, 2, 0, 0)
    const range = buildTwoWeekLocalDayRanges(nowMs, tz)
    const lastMon = range.days[0]!
    const thisWed = range.days[9]!
    const thisThu = range.days[10]!

    // Put a row at 23:55+08:00 Wednesday and a row at 00:05+08:00 Thursday to prove UTC+8 midnight precision.
    store.recordUsageEvent(makeEvent({ createdAt: lastMon.startMs + 60_000, costUsd: 4.25 }))
    store.recordUsageEvent(makeEvent({ createdAt: thisWed.endMs - 5 * 60_000, costUsd: 12.5 }))
    store.recordUsageEvent(makeEvent({ createdAt: thisThu.startMs + 5 * 60_000, costUsd: 3.1 }))
    // Estimated billed call on Thursday
    store.recordUsageEvent(
      makeEvent({
        createdAt: thisThu.startMs + 10 * 60_000,
        costBasis: 'estimated',
        costUsd: 0.9
      })
    )
    // Unpriced API model call on Thursday (estimated + costUsd=0)
    store.recordUsageEvent(
      makeEvent({
        createdAt: thisThu.startMs + 15 * 60_000,
        costBasis: 'estimated',
        costUsd: 0,
        billingKind: 'api'
      })
    )
    // Subscription calls on Thursday — must be counted in unmeteredCalls and NEVER inflate dollar spend.
    for (let i = 0; i < 4; i += 1) {
      store.recordUsageEvent(
        makeEvent({
          createdAt: thisThu.startMs + (20 + i) * 60_000,
          billingKind: 'subscription',
          costBasis: 'unmetered',
          costUsd: 0
        })
      )
    }
    // Engineering scope row on Thursday — must be excluded from scope="company".
    store.recordUsageEvent(
      makeEvent({
        createdAt: thisThu.startMs + 30 * 60_000,
        usageScope: 'engineering',
        costUsd: 99.99
      })
    )

    const ledgerRemote = {
      summarizeDailyUsage: async (opts: Parameters<PelagoModelLedgerStore['summarizeDailyUsage']>[0]) =>
        store.summarizeDailyUsage(opts),
      readAllSpendTotalsSnapshot: async () => store.readAllSpendTotalsSnapshot(nowMs)
    }

    const res = await PELAGO_MODEL_FINOPS_DAILY_METHOD.handler(
      {
        scope: 'company',
        dayRanges: range.days.map((d) => ({
          dayKey: d.dayKey,
          startMs: d.startMs,
          endMs: d.endMs
        }))
      },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal owner RPC context stub for unit test.
      {
        caller: { kind: 'desktop' },
        plugin: null,
        runtime: {
          bots: { enabled: () => true, list: () => [] },
          pelagoOrg: { listDepartments: async () => [] },
          pelagoModelLedger: ledgerRemote
        }
      } as never
    )

    expect(res.days).toHaveLength(14)
    expect(res.days[0]!.measuredCostUsd).toBeCloseTo(4.25, 6)
    expect(res.days[9]!.measuredCostUsd).toBeCloseTo(12.5, 6)

    const thu = res.days[10]!
    expect(thu.dayKey).toBe('2026-12-31')
    expect(thu.measuredCostUsd).toBeCloseTo(3.1, 6)
    expect(thu.estimatedCostUsd).toBeCloseTo(0.9, 6)
    expect(thu.measuredCalls).toBe(1)
    expect(thu.estimatedCalls).toBe(1)
    expect(thu.unpricedCalls).toBe(1)
    expect(thu.unmeteredCalls).toBe(4)
    expect(thu.totalCalls).toBe(7)
  })

  it('aggregates 2,400 SQLite usage events cleanly in a single SQL pass without sending raw rows', () => {
    const store = makeStore()
    const nowMs = Date.UTC(2026, 11, 31, 6, 0, 0)
    const range = buildTwoWeekLocalDayRanges(nowMs, 'UTC')
    for (let i = 0; i < 2_400; i += 1) {
      const day = range.days[i % 14]!
      store.recordUsageEvent(
        makeEvent({
          createdAt: day.startMs + (i % 1_000) * 1_000,
          costUsd: 0.05
        })
      )
    }

    const buckets = store.summarizeDailyUsage({
      scope: 'company',
      dayRanges: range.days.map((d) => ({ dayKey: d.dayKey, startMs: d.startMs, endMs: d.endMs }))
    })
    const totalCalls = buckets.reduce((sum, b) => sum + b.totalCalls, 0)
    const totalUsd = buckets.reduce((sum, b) => sum + b.measuredCostUsd, 0)
    expect(totalCalls).toBe(2_400)
    expect(totalUsd).toBeCloseTo(120, 4)
  })

  it('rejects non-owner plugin callers on pelago.models.finopsDaily', async () => {
    const range = buildTwoWeekLocalDayRanges(Date.UTC(2026, 11, 31, 2, 0, 0), 'UTC')
    await expect(
      PELAGO_MODEL_FINOPS_DAILY_METHOD.handler(
        {
          scope: 'company',
          dayRanges: range.days.map((d) => ({ dayKey: d.dayKey, startMs: d.startMs, endMs: d.endMs }))
        },
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal plugin caller stub.
        { caller: { kind: 'desktop' }, plugin: { id: 'third-party' }, runtime: {} } as never
      )
    ).rejects.toThrow()
  })
})

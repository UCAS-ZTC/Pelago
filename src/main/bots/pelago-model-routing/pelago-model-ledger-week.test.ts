// Costs of this week are one sum: what the small cards, the cost tab and the statistics ask for, and what Home adds up
// day by day, from the same real ledger.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { buildTwoWeekLocalDayRanges } from '../../../shared/ztc-bots/pelago-briefing-dates'
import { finopsPeriodOf, startOfLocalWeekMs } from '../../../shared/ztc-bots/pelago-finops-period'
import type { PelagoModelUsageEventInput } from '../../../shared/ztc-bots/pelago-model-finops-types'
import { PelagoModelFinopsSummaryParams } from '../../../shared/ztc-bots/pelago-model-routing-rpc-params'
import { PelagoModelLedgerStore } from './pelago-model-ledger-store'

const ZONE = 'Asia/Shanghai'
/** A Friday afternoon. */
const NOW = Date.UTC(2027, 0, 1, 7)
const HOUR = 60 * 60_000
const MONDAY = startOfLocalWeekMs(NOW, ZONE)

let dir: string
let ledger: PelagoModelLedgerStore

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-ledger-week-'))
  ledger = PelagoModelLedgerStore.open(join(dir, 'pelago-model-ledger.sqlite'))
})
afterEach(() => {
  ledger.close()
  rmSync(dir, { recursive: true, force: true })
})

function spend(
  costUsd: number,
  createdAt: number,
  more: Partial<PelagoModelUsageEventInput> = {}
): void {
  ledger.recordUsageEvent({
    id: `ev-${createdAt}-${costUsd}`,
    botId: 'ada',
    sessionId: 's',
    agent: 'pelago-direct',
    model: 'm',
    tier: 'economy',
    billingKind: 'api',
    routingSource: 'auto-tier',
    costBasis: 'measured',
    inputTokens: 1,
    outputTokens: 1,
    costUsd,
    quotaWeight: 0,
    usageScope: 'company',
    createdAt,
    ...more
  })
}

it('starts the week on Monday at midnight where the owner is', () => {
  expect(new Date(MONDAY).toISOString()).toBe('2026-12-27T16:00:00.000Z')
})

it('is the same sum for the whole week and day by day, and not the last seven days', () => {
  spend(6.1, MONDAY - HOUR)
  spend(4, MONDAY + 1)
  spend(2, NOW - 30 * HOUR, { costBasis: 'estimated' })
  spend(10, NOW - HOUR)
  spend(50, NOW - 2 * HOUR, { usageScope: 'engineering' })

  const week = ledger.summarizeUsage({ sinceMs: MONDAY, scope: 'company', now: NOW })
  const home = ledger
    .summarizeDailyUsage({ dayRanges: buildTwoWeekLocalDayRanges(NOW, ZONE).days, scope: 'company' })
    .slice(7)
    .reduce((sum, day) => sum + day.measuredCostUsd + day.estimatedCostUsd, 0)
  expect(week.measuredCostUsd + week.estimatedCostUsd).toBeCloseTo(16)
  expect(home).toBeCloseTo(16)
  expect(finopsPeriodOf({ ...week, sinceMs: week.sinceMs })).toBe('week')

  const sevenDays = ledger.summarizeUsage({ windowDays: 7, scope: 'company', now: NOW })
  expect(sevenDays.measuredCostUsd + sevenDays.estimatedCostUsd).toBeCloseTo(22.1)
  expect(finopsPeriodOf(sevenDays)).toBe(7)
})

it('takes a start from the window and never looks back more than 90 days', () => {
  expect(PelagoModelFinopsSummaryParams.parse({ sinceMs: MONDAY, scope: 'company' })).toMatchObject({
    sinceMs: MONDAY
  })
  expect(ledger.summarizeUsage({ sinceMs: 0, now: NOW })).toMatchObject({
    windowDays: 90,
    sinceMs: NOW - 90 * 24 * HOUR
  })
})

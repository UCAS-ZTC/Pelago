// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UnifiedRunFailingSchedule } from '../../../../shared/automations/unified-run-history'
import type {
  PelagoBotBudgetStatus,
  PelagoModelDailySpendBucket,
  PelagoModelFinopsDailySummary
} from '../../../../shared/ztc-bots/pelago-model-finops-types'
import {
  PelagoBriefingSpendCard,
  PelagoBriefingSpendCardView
} from './PelagoBriefingSpendCard'
import { computeNiceCurrencyScale } from './ZtcChartGeometry'
import { buildBriefingSpendViewModel } from './pelago-briefing-spend-model'
import { usePelagoBriefingSpend } from './use-pelago-briefing-spend'

const T_PASSTHROUGH = (
  _key: string,
  fallback: string,
  params?: Record<string, string | number>
): string => {
  if (!params) {
    return fallback
  }
  return fallback.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(params[k] ?? ''))
}

const originalApi = window.api

afterEach(() => {
  cleanup()
  window.api = originalApi
  vi.restoreAllMocks()
})

function makeBuckets(
  lastWeekUsd: readonly number[],
  thisWeekUsd: readonly number[],
  overrides: Partial<Record<number, Partial<PelagoModelDailySpendBucket>>> = {}
): PelagoModelDailySpendBucket[] {
  return [...lastWeekUsd, ...thisWeekUsd].map((usd, idx) => ({
    dayKey: `2026-12-${String(14 + idx).padStart(2, '0')}`,
    startMs: idx * 86_400_000,
    endMs: (idx + 1) * 86_400_000,
    measuredCostUsd: usd,
    estimatedCostUsd: 0,
    measuredCalls: usd > 0 ? 5 : 0,
    estimatedCalls: 0,
    unpricedCalls: 0,
    unmeteredCalls: 0,
    localFreeCalls: 0,
    totalCalls: usd > 0 ? 5 : 0,
    ...overrides[idx]
  }))
}

describe('Briefing Home Spend & Anomalies card', () => {
  it('compares Monday ONLY against last Monday, keeps subscription calls off $0.00, and annotates unpriced calls honestly', () => {
    // Today is Monday (todayWeekdayIndex = 0): last Mon was $10, last Tue-Sun were $100 each (must NOT be included in delta!).
    const days = makeBuckets(
      [10, 100, 100, 100, 100, 100, 100],
      [14, 0, 0, 0, 0, 0, 0],
      {
        7: { unmeteredCalls: 18, unpricedCalls: 2, totalCalls: 25 }
      }
    )
    const dailyData: PelagoModelFinopsDailySummary = {
      days,
      budgetAlerts: [],
      generatedAt: Date.now()
    }

    const vm = buildBriefingSpendViewModel({
      dailyData,
      fallbackSummary: null,
      todayWeekdayIndex: 0,
      failingSchedules: [],
      t: T_PASSTHROUGH as never
    })

    expect(vm.todayUsd).toBe(14)
    expect(vm.thisWeekUsd).toBe(14)
    expect(vm.lastWeekSameElapsedUsd).toBe(10)
    expect(vm.deltaUsd).toBe(4)
    expect(vm.thisWeekUnmeteredCalls).toBe(18)
    expect(vm.thisWeekUnpricedCalls).toBe(2)

    const { container } = render(
      <PelagoBriefingSpendCard
        hostId="local"
        viewModel={vm}
        loading={false}
        error={null}
        onRetry={vi.fn()}
        onOpenModelRegistry={vi.fn()}
      />
    )

    expect(container.querySelector('[data-pelago-spend-today]')?.textContent).toBe('$14.00')
    expect(container.querySelector('[data-pelago-spend-week]')?.textContent).toBe('$14.00')
    expect(container.querySelector('[data-pelago-spend-delta]')?.textContent).toContain('$4.00 more')
    expect(container.querySelector('[data-pelago-spend-subscription-line]')?.textContent).toContain(
      '18 subscription calls'
    )
    expect(container.querySelector('[data-pelago-spend-unpriced-note]')?.textContent).toContain(
      '2 calls had no model price set'
    )

    // Chart bars must expose accessible screen-reader labels and hover <title> tooltips.
    const rects = container.querySelectorAll('svg rect[role="button"]')
    expect(rects.length).toBeGreaterThanOrEqual(8) // 7 last week + 1 this Monday
    for (const rect of rects) {
      expect(rect.getAttribute('aria-label')).toBeTruthy()
      expect(rect.querySelector('title')?.textContent).toBeTruthy()
    }

    // Opening "Daily breakdown" renders the Mon-Sun breakdown dialog.
    fireEvent.click(container.querySelector('[data-pelago-spend-daily-btn]')!)
    expect(document.querySelector('[data-pelago-briefing-daily-spend-dialog]')).not.toBeNull()
  })

  it('keeps the drawing out of the height it is fitted to, so the page does not grow without end', () => {
    const viewModel = buildBriefingSpendViewModel({
      dailyData: { days: makeBuckets([1, 1, 1, 1, 1, 1, 1], [1, 2, 3, 0, 0, 0, 0]), budgetAlerts: [], generatedAt: 0 },
      fallbackSummary: null,
      todayWeekdayIndex: 2,
      failingSchedules: [],
      t: T_PASSTHROUGH as never
    })
    const { container } = render(
      <PelagoBriefingSpendCardView
        viewModel={viewModel}
        loading={false}
        error={null}
        onOpenDailyDetails={() => {}}
        onClickAnomaly={() => {}}
        onRetry={() => {}}
      />
    )
    const frame = container.querySelector('[data-pelago-spend-chart] svg[role="img"]')?.parentElement
    expect(frame?.className).toContain('absolute')
    expect(frame?.parentElement?.className).toContain('relative')
  })

  it('never displays subscription-only usage as $0.00', () => {
    const days = makeBuckets([0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0], {
      8: { unmeteredCalls: 9, totalCalls: 9 }
    })
    const vm = buildBriefingSpendViewModel({
      dailyData: { days, budgetAlerts: [], generatedAt: Date.now() },
      fallbackSummary: null,
      todayWeekdayIndex: 1,
      failingSchedules: [],
      t: T_PASSTHROUGH as never
    })

    expect(vm.hasAnyUsage).toBe(true)
    expect(vm.subscriptionOnly).toBe(true)

    const { container } = render(
      <PelagoBriefingSpendCardView
        viewModel={vm}
        loading={false}
        error={null}
        onOpenDailyDetails={vi.fn()}
        onClickAnomaly={vi.fn()}
        onRetry={vi.fn()}
      />
    )
    expect(container.querySelector('[data-pelago-spend-today]')?.textContent).toBe('—')
    expect(container.querySelector('[data-pelago-spend-week]')?.textContent).toBe('—')
    expect(container.querySelector('[data-pelago-spend-subscription-line]')?.textContent).toContain(
      '9 subscription calls'
    )
  })

  it('shows at most 2 grounded anomalies, flags spend spikes honestly without guessing a task, and shows No anomalies when clear', () => {
    // Thursday (index 3): yesterday (Wed=index 9) $24 vs day-before (Tue=index 8) $12 => +$12 (2x) spike!
    const days = makeBuckets([9, 10, 11, 10, 12, 8, 7], [10, 12, 24, 8, 0, 0, 0])
    const failingSchedules: UnifiedRunFailingSchedule[] = [
      {
        automationId: 'auto-inv',
        automationName: 'Inventory sync',
        botId: 'bot-1',
        botName: 'Zhou Ning',
        consecutiveFailures: 3,
        latestRunId: 'run-3',
        latestOccurredAt: Date.now()
      }
    ]
    const budgetAlerts: PelagoBotBudgetStatus[] = [
      {
        botId: 'company',
        botName: 'Company',
        level: 'soft_warn',
        hardLocked: false,
        dailyUsd: 45,
        weeklyUsd: 90,
        dailyHardUsd: 50,
        dailyQuotaUnits: 0,
        reasons: ['daily_soft']
      }
    ]

    // With 3 candidates (schedule failure + budget alert + spend spike), strictly capped at 2.
    const capped = buildBriefingSpendViewModel({
      dailyData: { days, budgetAlerts, generatedAt: Date.now() },
      fallbackSummary: null,
      todayWeekdayIndex: 3,
      failingSchedules,
      t: T_PASSTHROUGH as never
    })
    expect(capped.anomalies).toHaveLength(2)
    expect(capped.anomalies.map((a) => a.kind)).toEqual(['failing_schedule', 'budget_alert'])

    // Without budget alert, spend spike is included with honest daily-totals-only wording.
    const withSpike = buildBriefingSpendViewModel({
      dailyData: { days, budgetAlerts: [], generatedAt: Date.now() },
      fallbackSummary: null,
      todayWeekdayIndex: 3,
      failingSchedules: [],
      t: T_PASSTHROUGH as never
    })
    expect(withSpike.anomalies).toHaveLength(1)
    expect(withSpike.anomalies[0]!.kind).toBe('spend_spike')
    expect(withSpike.anomalies[0]!.meta).toContain('cannot tell which task')

    // Small increase ($13 vs $12 = +$1) does NOT trigger spike -> "No anomalies".
    const calmDays = makeBuckets([9, 10, 11, 10, 12, 8, 7], [10, 12, 13, 8, 0, 0, 0])
    const calm = buildBriefingSpendViewModel({
      dailyData: { days: calmDays, budgetAlerts: [], generatedAt: Date.now() },
      fallbackSummary: null,
      todayWeekdayIndex: 3,
      failingSchedules: [],
      t: T_PASSTHROUGH as never
    })
    expect(calm.anomalies).toHaveLength(0)
  })

  it('uses real usePelagoBriefingSpend hook to fall back gracefully to finopsSummary on older hosts and separates loading/error/empty', async () => {
    window.api = {
      ...originalApi,
      runtime: {
        call: vi.fn(async (req: { method: string }) => {
          if (req.method === 'pelago.models.finopsDaily') {
            return { ok: false, error: { code: 'METHOD_NOT_FOUND', message: 'Unknown method' } }
          }
          if (req.method === 'pelago.models.finopsSummary') {
            return {
              ok: true,
              result: {
                windowDays: 7,
                totalCalls: 14,
                measuredCostUsd: 21.5,
                estimatedCostUsd: 0,
                unmeteredCalls: 3,
                localFreeCalls: 0,
                totalQuotaUnits: 0,
                failoverCalls: 0,
                escalationCalls: 0,
                estimatedSavingsPercent: 0,
                estimatedSavingsUsd: 0,
                byTier: [],
                byModel: [],
                budgetAlerts: []
              }
            }
          }
          return { ok: true, result: {} }
        })
      }
    } as never

    function HookHarness(): React.JSX.Element {
      const spend = usePelagoBriefingSpend({
        hostId: 'local',
        target: { kind: 'local' },
        offline: false,
        refreshSeq: 0
      })
      const vm = buildBriefingSpendViewModel({
        dailyData: spend.dailyData,
        fallbackSummary: spend.fallbackSummary,
        todayWeekdayIndex: spend.todayWeekdayIndex,
        failingSchedules: [],
        t: T_PASSTHROUGH as never
      })
      return (
        <PelagoBriefingSpendCardView
          viewModel={vm}
          loading={spend.loading}
          error={spend.error}
          onOpenDailyDetails={vi.fn()}
          onClickAnomaly={vi.fn()}
          onRetry={() => void spend.refresh()}
        />
      )
    }

    const { container, unmount } = render(<HookHarness />)
    await waitFor(() =>
      expect(container.querySelector('[data-pelago-spend-week]')?.textContent).toBe('$21.50')
    )
    expect(container.querySelector('[data-pelago-spend-subscription-line]')?.textContent).toContain(
      '3 subscription calls'
    )
    unmount()

    // Explicit 3-state separation: loading, error with Retry (never empty), and empty.
    const emptyVm = buildBriefingSpendViewModel({
      dailyData: null,
      fallbackSummary: null,
      todayWeekdayIndex: 3,
      failingSchedules: [],
      t: T_PASSTHROUGH as never
    })
    const onRetry = vi.fn()
    const states = render(
      <PelagoBriefingSpendCardView
        viewModel={emptyVm}
        loading
        error={null}
        onOpenDailyDetails={vi.fn()}
        onClickAnomaly={vi.fn()}
        onRetry={onRetry}
      />
    )
    expect(states.container.querySelector('[data-pelago-briefing-card-state="loading"]')).not.toBeNull()
    expect(screen.queryByText('No spend recorded yet')).toBeNull()

    states.rerender(
      <PelagoBriefingSpendCardView
        viewModel={emptyVm}
        loading={false}
        error="FinOps ledger unavailable"
        onOpenDailyDetails={vi.fn()}
        onClickAnomaly={vi.fn()}
        onRetry={onRetry}
      />
    )
    expect(states.container.querySelector('[data-pelago-briefing-card-state="error"]')).not.toBeNull()
    expect(screen.getByText('Could not load spend and anomalies')).toBeTruthy()
    expect(screen.queryByText('No spend recorded yet')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)

    states.rerender(
      <PelagoBriefingSpendCardView
        viewModel={emptyVm}
        loading={false}
        error={null}
        onOpenDailyDetails={vi.fn()}
        onClickAnomaly={vi.fn()}
        onRetry={onRetry}
      />
    )
    expect(states.container.querySelector('[data-pelago-briefing-card-state="empty"]')).not.toBeNull()
    expect(screen.getByText('No spend recorded yet')).toBeTruthy()
  })

  it('shows "—" for Today (and Daily Breakdown) when Today is subscription-only while earlier days had USD spend, and shows $0.00 only when truly unused', () => {
    // Mon-Wed had billed USD ($10, $12, $24); Today (Thu=index 10) had 6 subscription calls ONLY (zero billed/local calls).
    const daysSubToday = makeBuckets([9, 10, 11, 10, 12, 8, 7], [10, 12, 24, 0, 0, 0, 0], {
      10: { unmeteredCalls: 6, totalCalls: 6, measuredCalls: 0, measuredCostUsd: 0 }
    })
    const vmSubToday = buildBriefingSpendViewModel({
      dailyData: { days: daysSubToday, budgetAlerts: [], generatedAt: Date.now() },
      fallbackSummary: null,
      todayWeekdayIndex: 3,
      failingSchedules: [],
      t: T_PASSTHROUGH as never
    })
    expect(vmSubToday.subscriptionOnly).toBe(false)
    expect(vmSubToday.todaySubscriptionOnly).toBe(true)

    const view = render(
      <PelagoBriefingSpendCard
        hostId="local"
        viewModel={vmSubToday}
        loading={false}
        error={null}
        onRetry={vi.fn()}
        onOpenModelRegistry={vi.fn()}
      />
    )
    expect(view.container.querySelector('[data-pelago-spend-today]')?.textContent).toBe('—')
    expect(view.container.querySelector('[data-pelago-spend-week]')?.textContent).toBe('$46.00')
    fireEvent.click(view.container.querySelector('[data-pelago-spend-daily-btn]')!)
    const todayRow = Array.from(document.querySelectorAll('[data-pelago-briefing-daily-spend-dialog] tbody tr'))[3]
    expect(todayRow?.querySelectorAll('td')[2]?.textContent).toBe('—')
    view.unmount()

    // When Today truly had ZERO usage (totalCalls = 0), Today displays $0.00.
    const daysUnusedToday = makeBuckets([9, 10, 11, 10, 12, 8, 7], [10, 12, 24, 0, 0, 0, 0])
    const vmUnused = buildBriefingSpendViewModel({
      dailyData: { days: daysUnusedToday, budgetAlerts: [], generatedAt: Date.now() },
      fallbackSummary: null,
      todayWeekdayIndex: 3,
      failingSchedules: [],
      t: T_PASSTHROUGH as never
    })
    expect(vmUnused.todaySubscriptionOnly).toBe(false)
    const unusedView = render(
      <PelagoBriefingSpendCardView
        viewModel={vmUnused}
        loading={false}
        error={null}
        onOpenDailyDetails={vi.fn()}
        onClickAnomaly={vi.fn()}
        onRetry={vi.fn()}
      />
    )
    expect(unusedView.container.querySelector('[data-pelago-spend-today]')?.textContent).toBe('$0.00')
    unusedView.unmount()

    // Nice currency ticks match design4 ($0 / $10 / $20 / $30 for max $24).
    expect(computeNiceCurrencyScale([9.6, 11.4, 24, 8.4])).toEqual({
      min: 0,
      max: 30,
      ticks: [0, 10, 20, 30]
    })
  })

  it('does not treat prose "not found" errors as unsupported, and handles offline no-data vs offline cached states', async () => {
    window.api = {
      ...originalApi,
      runtime: {
        call: vi.fn(async () => ({
          ok: false,
          error: { code: 'internal_error', message: 'FinOps database file not found' }
        }))
      }
    } as never

    function ErrorHarness(): React.JSX.Element {
      const spend = usePelagoBriefingSpend({
        hostId: 'local',
        target: { kind: 'local' },
        offline: false,
        refreshSeq: 0
      })
      const vm = buildBriefingSpendViewModel({
        dailyData: spend.dailyData,
        fallbackSummary: spend.fallbackSummary,
        todayWeekdayIndex: spend.todayWeekdayIndex,
        failingSchedules: [],
        t: T_PASSTHROUGH as never
      })
      return (
        <PelagoBriefingSpendCardView
          viewModel={vm}
          hasLoaded={spend.hasLoaded}
          loading={spend.loading}
          error={spend.error}
          onOpenDailyDetails={vi.fn()}
          onClickAnomaly={vi.fn()}
          onRetry={() => void spend.refresh()}
        />
      )
    }

    const errView = render(<ErrorHarness />)
    await waitFor(() =>
      expect(errView.container.querySelector('[data-pelago-briefing-card-state="error"]')).not.toBeNull()
    )
    expect(screen.queryByText('No spend recorded yet')).toBeNull()
    errView.unmount()

    // Offline without cached data -> shows offline message (never empty).
    const emptyVm = buildBriefingSpendViewModel({
      dailyData: null,
      fallbackSummary: null,
      todayWeekdayIndex: 3,
      failingSchedules: [],
      t: T_PASSTHROUGH as never
    })
    const offView = render(
      <PelagoBriefingSpendCardView
        viewModel={emptyVm}
        offline
        hasLoaded={false}
        loading={false}
        error={null}
        onOpenDailyDetails={vi.fn()}
        onClickAnomaly={vi.fn()}
        onRetry={vi.fn()}
      />
    )
    expect(offView.container.querySelector('[data-pelago-briefing-card-state="offline"]')).not.toBeNull()
    expect(screen.getByText('Offline — will appear when reconnected')).toBeTruthy()
    expect(screen.queryByText('No spend recorded yet')).toBeNull()

    // Offline with cached data -> keeps showing cached spend + offline notice.
    const cachedVm = buildBriefingSpendViewModel({
      dailyData: {
        days: makeBuckets([9, 10, 11, 10, 12, 8, 7], [10, 12, 24, 8, 0, 0, 0]),
        budgetAlerts: [],
        generatedAt: Date.now()
      },
      fallbackSummary: null,
      todayWeekdayIndex: 3,
      failingSchedules: [],
      t: T_PASSTHROUGH as never
    })
    offView.rerender(
      <PelagoBriefingSpendCardView
        viewModel={cachedVm}
        offline
        hasLoaded
        loading={false}
        error={null}
        onOpenDailyDetails={vi.fn()}
        onClickAnomaly={vi.fn()}
        onRetry={vi.fn()}
      />
    )
    expect(offView.container.querySelector('[data-pelago-briefing-offline-cached]')).not.toBeNull()
    expect(offView.container.querySelector('[data-pelago-spend-today]')?.textContent).toBe('$8.00')
  })
})

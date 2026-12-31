// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import type {
  ProviderRateLimits,
  RateLimitWindow
} from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import {
  buildPelagoQuotaCardModel,
  buildPelagoQuotaRow,
  formatPelagoQuotaResetTime,
  selectPelagoQuotaWindow
} from './pelago-quota-card-model'

const mockT: Translate = ((
  _key: string,
  defaultValue?: string | Record<string, unknown>,
  options?: Record<string, unknown>
) => {
  const template = typeof defaultValue === 'string' ? defaultValue : _key
  const params = (typeof defaultValue === 'object' ? defaultValue : options) ?? {}
  return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) =>
    params[name] === undefined ? '' : String(params[name])
  )
}) as Translate

function win(
  usedPercent: number,
  windowMinutes: number,
  resetsAt: number | null = null
): RateLimitWindow {
  return { usedPercent, windowMinutes, resetsAt, resetDescription: null }
}

function makeProvider(
  provider: ProviderRateLimits['provider'],
  overrides: Partial<ProviderRateLimits> = {}
): ProviderRateLimits {
  return {
    provider,
    session: null,
    weekly: null,
    updatedAt: 1_700_000_000_000,
    error: null,
    status: 'ok',
    ...overrides
  }
}

describe('pelago-quota-card-model window selection & reset formatting', () => {
  const now = new Date(2026, 4, 10, 14, 0, 0).getTime() // Sunday 14:00 local

  it('picks whichever window has lower remaining percentage (5h vs weekly)', () => {
    const fiveHrReset = new Date(2026, 4, 10, 18, 30, 0).getTime()
    const weeklyReset = new Date(2026, 4, 13, 9, 0, 0).getTime()

    // Weekly tighter (15% left) than 5h (80% left) -> picks weekly & its reset time.
    const weeklyTighter = makeProvider('claude', {
      session: win(20, 300, fiveHrReset),
      weekly: win(85, 10_080, weeklyReset)
    })
    const chosenWeekly = selectPelagoQuotaWindow(weeklyTighter, mockT)
    expect(chosenWeekly?.window.usedPercent).toBe(85)
    expect(chosenWeekly?.window.resetsAt).toBe(weeklyReset)

    // 5h tighter (10% left) than weekly (60% left) -> picks 5h & its reset time.
    const fiveHrTighter = makeProvider('codex', {
      session: win(90, 300, fiveHrReset),
      weekly: win(40, 10_080, weeklyReset)
    })
    const chosenFiveHr = selectPelagoQuotaWindow(fiveHrTighter, mockT)
    expect(chosenFiveHr?.window.usedPercent).toBe(90)
    expect(chosenFiveHr?.window.resetsAt).toBe(fiveHrReset)
  })

  it('picks the later reset time when both 5h and weekly windows are exhausted (0% remaining)', () => {
    const fiveHrReset = new Date(2026, 4, 10, 18, 0, 0).getTime()
    const weeklyReset = new Date(2026, 4, 14, 9, 0, 0).getTime()
    const bothExhausted = makeProvider('claude', {
      session: win(100, 300, fiveHrReset),
      weekly: win(100, 10_080, weeklyReset)
    })
    const chosen = selectPelagoQuotaWindow(bothExhausted, mockT)
    expect(chosen?.window.usedPercent).toBe(100)
    expect(chosen?.window.resetsAt).toBe(weeklyReset)
  })

  it('formats same-day reset as local HH:mm and cross-day reset with weekday + HH:mm', () => {
    const sameDay = new Date(2026, 4, 10, 18, 5, 0).getTime()
    const sameDayText = formatPelagoQuotaResetTime(sameDay, now, 'en-US', mockT)
    expect(sameDayText?.short).toBe('Resets 18:05')

    const nextDay = new Date(2026, 4, 11, 9, 0, 0).getTime()
    const nextDayText = formatPelagoQuotaResetTime(nextDay, now, 'en-US', mockT)
    expect(nextDayText?.short).toContain('09:00')
    expect(nextDayText?.short).not.toBe('Resets 09:00')

    const past = now - 5_000
    expect(formatPelagoQuotaResetTime(past, now, 'en-US', mockT)?.short).toBe('Resets now')
  })
})

describe('pelago-quota-card-model 8 states, display mode & urgency sorting', () => {
  const now = new Date(2026, 4, 10, 14, 0, 0).getTime()
  const resetToday = new Date(2026, 4, 10, 18, 0, 0).getTime()
  const resetLater = new Date(2026, 4, 12, 9, 0, 0).getTime()

  it('maps all 8 states accurately with real product names and never fabricates 0% or spend', () => {
    // 1. Normal (>= 20% remaining)
    const normal = buildPelagoQuotaRow(
      makeProvider('codex', { session: win(28, 300, resetToday) }),
      { display: 'remaining', now, intlLocale: 'en-US', t: mockT }
    )
    expect(normal.name).toBe('Codex')
    expect(normal.kind).toBe('normal')
    expect(normal.remainingPercent).toBe(72)
    expect(normal.displayedPercent).toBe(72)
    expect(normal.resetShort).toBe('Resets 18:00')

    // 2. Low (> 0% and < 20% remaining)
    const low = buildPelagoQuotaRow(
      makeProvider('antigravity', { session: win(88, 300, resetToday) }),
      { display: 'remaining', now, intlLocale: 'en-US', t: mockT }
    )
    expect(low.name).toBe('Antigravity')
    expect(low.kind).toBe('low')
    expect(low.remainingPercent).toBe(12)
    expect(low.displayedPercent).toBe(12)

    // 3. Exhausted (0% remaining)
    const exhausted = buildPelagoQuotaRow(
      makeProvider('claude', { session: win(100, 300, resetToday), weekly: win(100, 10_080, resetLater) }),
      { display: 'remaining', now, intlLocale: 'en-US', t: mockT }
    )
    expect(exhausted.name).toBe('Claude')
    expect(exhausted.kind).toBe('exhausted')
    expect(exhausted.remainingPercent).toBe(0)
    expect(exhausted.resetAt).toBe(resetLater)

    // 4. Loading
    const loading = buildPelagoQuotaRow(
      makeProvider('claude', { status: 'fetching', updatedAt: undefined }),
      { display: 'remaining', now, intlLocale: 'en-US', t: mockT }
    )
    expect(loading.kind).toBe('loading')
    expect(loading.displayedPercent).toBeNull()
    expect(loading.statusText).toBe('Loading…')

    // 5. Error / unavailable — real reason + Retry, NEVER 0%
    const err = buildPelagoQuotaRow(
      makeProvider('codex', { status: 'error', error: 'Network timeout', updatedAt: undefined }),
      { display: 'remaining', now, intlLocale: 'en-US', t: mockT }
    )
    expect(err.kind).toBe('error')
    expect(err.displayedPercent).toBeNull()
    expect(err.remainingPercent).toBeNull()
    expect(err.statusText).toContain('Network timeout')
    expect(err.canRetry).toBe(true)

    // 6. Signed out
    const signedOut = buildPelagoQuotaRow(
      makeProvider('codex', {
        status: 'error',
        error: 'Not signed in. Run codex login.',
        usageMetadata: { failureKind: 'missing-credentials' }
      }),
      { display: 'remaining', now, intlLocale: 'en-US', t: mockT }
    )
    expect(signedOut.kind).toBe('sign-in')
    expect(signedOut.statusText).toBe('Signed out')

    // 7a. Pay-as-you-go with real prepaid balance
    const paygBalance = buildPelagoQuotaRow(
      makeProvider('deepseek', {
        prepaidBalance: {
          available: true,
          entries: [{ currencyCode: 'USD', total: 14.5, granted: 0, toppedUp: 14.5 }]
        }
      }),
      { display: 'remaining', now, intlLocale: 'en-US', t: mockT }
    )
    expect(paygBalance.kind).toBe('payg')
    expect(paygBalance.balanceText).toMatch(/\$14\.50/)
    expect(paygBalance.statusText).toBe('Balance')

    // 7b. Pay-as-you-go without numeric balance — NEVER fabricates "spent today"
    const paygOnly = buildPelagoQuotaRow(
      makeProvider('claude', {
        extraUsage: {
          enabled: true,
          disabledReason: null,
          resetsAt: null,
          unit: 'currency',
          balance: null,
          currencyCode: 'USD',
          spent: null,
          spendLimit: null,
          spentPercent: null
        }
      }),
      { display: 'remaining', now, intlLocale: 'en-US', t: mockT }
    )
    expect(paygOnly.kind).toBe('payg')
    expect(paygOnly.balanceText).toBeNull()
    expect(paygOnly.statusText).toBe('Pay as you go')

    // 8. Empty (0 providers)
    const emptyModel = buildPelagoQuotaCardModel([], {
      display: 'remaining',
      now,
      intlLocale: 'en-US',
      t: mockT
    })
    expect(emptyModel.headingKind).toBe('empty')
    expect(emptyModel.visibleRows).toEqual([])
    expect(emptyModel.hiddenCount).toBe(0)
    expect(emptyModel.alertRow).toBeNull()
  })

  it('follows display="used" while keeping low/exhausted thresholds based on remaining quota', () => {
    const model = buildPelagoQuotaCardModel(
      [
        makeProvider('codex', { session: win(28, 300, resetToday) }),
        makeProvider('claude', { session: win(88, 300, resetToday) })
      ],
      { display: 'used', now, intlLocale: 'en-US', t: mockT }
    )
    expect(model.headingKind).toBe('used')
    // Tightest (claude: 12% remaining -> 88% used) sorts first and stays marked 'low'.
    expect(model.visibleRows[0]?.provider).toBe('claude')
    expect(model.visibleRows[0]?.kind).toBe('low')
    expect(model.visibleRows[0]?.displayedPercent).toBe(88)
    expect(model.visibleRows[0]?.barPercent).toBe(88)
    expect(model.visibleRows[1]?.provider).toBe('codex')
    expect(model.visibleRows[1]?.kind).toBe('normal')
    expect(model.visibleRows[1]?.displayedPercent).toBe(28)
  })

  it('sorts 3+ providers by urgency and computes hiddenCount for normal (max 3) and short window (max 1)', () => {
    const providers: ProviderRateLimits[] = [
      makeProvider('deepseek', {
        prepaidBalance: {
          available: true,
          entries: [{ currencyCode: 'USD', total: 9, granted: 0, toppedUp: 9 }]
        }
      }),
      makeProvider('kimi', { session: win(20, 300, resetToday) }),
      makeProvider('codex', { session: win(85, 300, resetToday) }),
      makeProvider('claude', { session: win(100, 300, resetToday) }),
      makeProvider('antigravity', { status: 'error', error: 'HTTP 503', updatedAt: undefined })
    ]

    const fullModel = buildPelagoQuotaCardModel(providers, {
      display: 'remaining',
      now,
      intlLocale: 'en-US',
      t: mockT,
      maxVisible: 3
    })
    expect(fullModel.visibleRows.map((r) => r.provider)).toEqual(['claude', 'codex', 'kimi'])
    expect(fullModel.hiddenCount).toBe(2)
    expect(fullModel.alertRow?.provider).toBe('claude')

    const shortWindowModel = buildPelagoQuotaCardModel(providers, {
      display: 'remaining',
      now,
      intlLocale: 'en-US',
      t: mockT,
      maxVisible: 1
    })
    expect(shortWindowModel.visibleRows.map((r) => r.provider)).toEqual(['claude'])
    expect(shortWindowModel.hiddenCount).toBe(4)
  })
})

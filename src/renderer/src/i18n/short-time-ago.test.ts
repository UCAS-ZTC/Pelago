import { describe, expect, it } from 'vitest'
import enOverlay from '../../../shared/i18n/pelago-en.json'
import zhHantOverlay from '../../../shared/i18n/pelago-zh-Hant.json'
import zhOverlay from '../../../shared/i18n/pelago-zh.json'
import { formatShortTimeAgo } from '../../../shared/time-format/short-time-ago'
import { formatUiShortTimeAgo } from './short-time-ago'

function makeTranslator(overlay: Record<string, unknown>) {
  return (key: string, defaultValueOrOptions?: unknown, maybeVars?: Record<string, unknown>) => {
    const vars =
      typeof defaultValueOrOptions === 'object' && defaultValueOrOptions !== null
        ? (defaultValueOrOptions as Record<string, unknown>)
        : maybeVars
    const fallback = typeof defaultValueOrOptions === 'string' ? defaultValueOrOptions : key
    let cursor: unknown = overlay
    for (const part of key.split('.')) {
      cursor =
        cursor && typeof cursor === 'object' && part in cursor
          ? (cursor as Record<string, unknown>)[part]
          : undefined
    }
    const template = typeof cursor === 'string' ? cursor : fallback
    if (!vars) {
      return template
    }
    return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) =>
      vars[name] === undefined ? '' : String(vars[name])
    )
  }
}

describe('formatUiShortTimeAgo', () => {
  const NOW = Date.parse('2026-12-29T12:00:00Z')
  const MIN = 60_000
  const HOUR = 60 * MIN
  const DAY = 24 * HOUR

  it('keeps English compact labels identical to shared formatShortTimeAgo', () => {
    const t = makeTranslator(enOverlay) as never
    expect(formatUiShortTimeAgo(NOW - 10_000, NOW, t)).toBe('now')
    expect(formatUiShortTimeAgo(NOW - 5 * MIN, NOW, t)).toBe('5m')
    expect(formatUiShortTimeAgo(NOW - 3 * HOUR, NOW, t)).toBe('3h')
    expect(formatUiShortTimeAgo(NOW - 2 * DAY, NOW, t)).toBe('2d')

    // Shared helper for mobile remains unchanged in English.
    expect(formatShortTimeAgo(NOW - 10_000, NOW)).toBe('now')
    expect(formatShortTimeAgo(NOW - 5 * MIN, NOW)).toBe('5m')
    expect(formatShortTimeAgo(NOW - 3 * HOUR, NOW)).toBe('3h')
    expect(formatShortTimeAgo(NOW - 2 * DAY, NOW)).toBe('2d')
  })

  it('formats Simplified Chinese compact ages', () => {
    const t = makeTranslator(zhOverlay) as never
    expect(formatUiShortTimeAgo(NOW - 10_000, NOW, t)).toBe('刚刚')
    expect(formatUiShortTimeAgo(NOW - 5 * MIN, NOW, t)).toBe('5分钟')
    expect(formatUiShortTimeAgo(NOW - 3 * HOUR, NOW, t)).toBe('3小时')
    expect(formatUiShortTimeAgo(NOW - 2 * DAY, NOW, t)).toBe('2天')
  })

  it('formats Traditional Chinese compact ages', () => {
    const t = makeTranslator(zhHantOverlay) as never
    expect(formatUiShortTimeAgo(NOW - 10_000, NOW, t)).toBe('剛剛')
    expect(formatUiShortTimeAgo(NOW - 5 * MIN, NOW, t)).toBe('5分鐘')
    expect(formatUiShortTimeAgo(NOW - 3 * HOUR, NOW, t)).toBe('3小時')
    expect(formatUiShortTimeAgo(NOW - 2 * DAY, NOW, t)).toBe('2天')
  })
})

import { describe, expect, it } from 'vitest'
import {
  formatAutomationDateTimeWithRelative,
  formatAutomationPastTime,
  formatAutomationRelativeTime
} from './automation-page-parts'

describe('formatAutomationRelativeTime', () => {
  it('moves to the next unit when rounding reaches it', () => {
    const now = Date.UTC(2026, 0, 15, 12)
    expect(formatAutomationRelativeTime(now + 3_585_000, now, undefined, 'en')).toBe('in 1h')
    expect(formatAutomationRelativeTime(now - 85_500_000, now, undefined, 'en')).toBe('1d ago')
  })

  it('never says that a run which already happened is still to come', () => {
    const pageOpened = Date.UTC(2026, 0, 15, 12)
    const ranLater = pageOpened + 80_000
    expect(formatAutomationPastTime(ranLater, pageOpened, undefined, 'en')).toBe('now')
    expect(formatAutomationPastTime(ranLater, ranLater + 120_000, undefined, 'en')).toBe('2m ago')
    expect(formatAutomationPastTime(null, pageOpened, undefined, 'en')).toBeNull()
    expect(formatAutomationDateTimeWithRelative(ranLater, pageOpened, undefined, 'en')).toMatch(
      /\(now\)$/
    )
  })
})

import { describe, expect, it } from 'vitest'
import {
  buildTwoWeekLocalDayRanges,
  formatBriefingLocalDayKey,
  getLocalDayStartMs,
  getLocalIsoWeekdayIndex
} from './pelago-briefing-dates'

const HOUR_MS = 60 * 60 * 1_000

describe('pelago-briefing-dates local midnight and DST boundaries', () => {
  it('separates yesterday 23:59:59 from today 00:00:00 cleanly in Asia/Shanghai (UTC+8)', () => {
    const tz = 'Asia/Shanghai'
    // 2026-12-31 00:00:00+08:00 == 2026-12-30T16:00:00Z
    const todayMidnightUtc = Date.UTC(2026, 11, 30, 16, 0, 0)
    const oneSecBefore = todayMidnightUtc - 1_000
    const middayToday = Date.UTC(2026, 11, 31, 4, 30, 0) // 12:30+08:00

    expect(formatBriefingLocalDayKey(oneSecBefore, tz)).toBe('2026-12-30')
    expect(formatBriefingLocalDayKey(todayMidnightUtc, tz)).toBe('2026-12-31')
    expect(getLocalDayStartMs(middayToday, 0, tz)).toBe(todayMidnightUtc)
    expect(getLocalDayStartMs(middayToday, -1, tz)).toBe(todayMidnightUtc - 24 * HOUR_MS)
  })

  it('handles DST spring-forward 23-hour day in America/New_York without skipping or overlapping days', () => {
    const tz = 'America/New_York'
    // US spring-forward 2026 is Sunday 2026-03-08 (23 hours long).
    const monAfterDst = Date.UTC(2026, 2, 9, 15, 0, 0) // Mon 2026-03-09 11:00 EDT
    const range = buildTwoWeekLocalDayRanges(monAfterDst, tz)

    expect(range.todayIndex).toBe(0) // Monday
    expect(range.days).toHaveLength(14)

    const springDay = range.days.find((d) => d.dayKey === '2026-03-08')
    expect(springDay).toBeDefined()
    expect(springDay!.endMs - springDay!.startMs).toBe(23 * HOUR_MS)

    for (let i = 1; i < range.days.length; i += 1) {
      expect(range.days[i]!.startMs).toBe(range.days[i - 1]!.endMs)
    }
  })

  it('handles DST fall-back 25-hour day in America/New_York without duplicating or dropping hours', () => {
    const tz = 'America/New_York'
    // US fall-back 2026 is Sunday 2026-11-01 (25 hours long).
    const tueAfterDst = Date.UTC(2026, 10, 3, 16, 0, 0) // Tue 2026-11-03 11:00 EST
    const range = buildTwoWeekLocalDayRanges(tueAfterDst, tz)

    expect(range.todayIndex).toBe(1) // Tuesday
    const fallBackDay = range.days.find((d) => d.dayKey === '2026-11-01')
    expect(fallBackDay).toBeDefined()
    expect(fallBackDay!.endMs - fallBackDay!.startMs).toBe(25 * HOUR_MS)

    for (let i = 1; i < range.days.length; i += 1) {
      expect(range.days[i]!.startMs).toBe(range.days[i - 1]!.endMs)
    }
  })

  it('maps Monday=0 through Sunday=6 and aligns last Monday at index 0 and this Monday at index 7', () => {
    const tz = 'Asia/Shanghai'
    const mondayMorning = Date.UTC(2026, 11, 28, 1, 0, 0) // Mon 2026-12-28 09:00+08:00
    expect(getLocalIsoWeekdayIndex(mondayMorning, tz)).toBe(0)

    const range = buildTwoWeekLocalDayRanges(mondayMorning, tz)
    expect(range.todayIndex).toBe(0)
    expect(range.days[0]!.dayKey).toBe('2026-12-21') // last Monday
    expect(range.days[6]!.dayKey).toBe('2026-12-27') // last Sunday
    expect(range.days[7]!.dayKey).toBe('2026-12-28') // this Monday (today)
    expect(range.days[13]!.dayKey).toBe('2027-01-03') // this Sunday
  })
})

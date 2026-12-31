// Regression tests for D048:
// Multi-trigger CLI parsing must reject incompatible --time / --day modifiers instead of
// silently discarding them on hourly, custom cron, or non-weekly triggers.
import { describe, expect, it } from 'vitest'
import { REPEATED_FLAG_SEPARATOR } from '../arguments/args'
import { getScheduleFlag } from './automation-schedule-flags'

function flagsOf(entries: Record<string, string | string[] | boolean>): Map<string, string | boolean> {
  const map = new Map<string, string | boolean>()
  for (const [key, value] of Object.entries(entries)) {
    map.set(key, Array.isArray(value) ? value.join(REPEATED_FLAG_SEPARATOR) : value)
  }
  return map
}

describe('multi-trigger schedule flag modifier validation (D048)', () => {
  it('rejects --time when paired with hourly in a multi-trigger list instead of ignoring it', () => {
    expect(() =>
      getScheduleFlag(
        flagsOf({
          trigger: ['hourly', 'daily'],
          time: ['08:30', '18:00']
        })
      )
    ).toThrow(/--time.*hourly/i)
  })

  it('rejects --time when paired with a custom cron trigger in a multi-trigger list', () => {
    expect(() =>
      getScheduleFlag(
        flagsOf({
          trigger: ['0 9 * * *', 'daily'],
          time: ['08:30', '18:00']
        })
      )
    ).toThrow(/--time.*preset/i)
  })

  it('rejects --day when no weekly trigger exists in a multi-trigger list', () => {
    expect(() =>
      getScheduleFlag(
        flagsOf({
          trigger: ['daily', 'weekdays'],
          day: '3'
        })
      )
    ).toThrow(/--day.*weekly/i)
  })

  it('rejects repeated --day when a non-weekly trigger is present in the multi-trigger list', () => {
    expect(() =>
      getScheduleFlag(
        flagsOf({
          trigger: ['weekly', 'daily'],
          day: ['1', '3']
        })
      )
    ).toThrow(/--day.*weekly/i)
  })

  it('continues accepting valid multi-trigger combinations where every modifier applies', () => {
    const weeklyAndDaily = getScheduleFlag(
      flagsOf({
        trigger: ['weekly', 'daily'],
        day: '2',
        time: ['09:00', '18:30']
      })
    )
    expect(weeklyAndDaily?.rrule).toContain('30 18 * * *')
    expect(weeklyAndDaily?.rrule).toContain('0 9 * * 2')
  })
})

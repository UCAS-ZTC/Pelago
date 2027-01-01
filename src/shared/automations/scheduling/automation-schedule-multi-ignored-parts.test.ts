// Regression test for D103:
// withoutIgnoredRruleParts must strip legacy ignored RRULE parts (COUNT, UNTIL, DTSTART, RRULE:)
// from every segment of a multi-rule schedule before canonicalizing.
import { describe, expect, it } from 'vitest'
import {
  isValidAutomationSchedule,
  withoutIgnoredRruleParts
} from './automation-schedule-parsing'

describe('withoutIgnoredRruleParts handles multi-rule schedules (D103)', () => {
  it('strips ignored RRULE parts from every segment of a multi-rule schedule', () => {
    const legacyMulti =
      'FREQ=DAILY;BYHOUR=9;BYMINUTE=0;COUNT=5 | FREQ=DAILY;BYHOUR=18;BYMINUTE=30;UNTIL=20270101T000000Z'
    const cleaned = withoutIgnoredRruleParts(legacyMulti)
    expect(cleaned).toBe('0 9 * * * | 30 18 * * *')
    expect(isValidAutomationSchedule(cleaned)).toBe(true)
  })
})

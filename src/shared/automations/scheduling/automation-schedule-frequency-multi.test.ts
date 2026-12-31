import { describe, expect, it } from 'vitest'
import { exceedsMaxRunsPerHourFromInputs } from './automation-schedules'

describe('exceedsMaxRunsPerHourFromInputs enforces frequency limits across multiple triggers with times', () => {
  it('flags high-frequency cron combined with a preset trigger and times', () => {
    expect(
      exceedsMaxRunsPerHourFromInputs({
        triggers: ['* * * * *', 'daily'],
        times: ['09:00', '10:00']
      })
    ).toBe(true)

    expect(
      exceedsMaxRunsPerHourFromInputs({
        triggers: ['daily', '*/10 * * * *'],
        times: ['09:00', '10:00']
      })
    ).toBe(true)
  })

  it('flags combined multi-cron schedules that together exceed 4 runs per hour even when times are passed', () => {
    expect(
      exceedsMaxRunsPerHourFromInputs({
        triggers: ['*/15 * * * *', '7,22,37,52 * * * *'],
        times: ['09:00']
      })
    ).toBe(true)
  })

  it('allows low-frequency multi-preset schedules with paired times', () => {
    expect(
      exceedsMaxRunsPerHourFromInputs({
        triggers: ['daily', 'weekdays'],
        times: ['09:00', '18:00']
      })
    ).toBe(false)
  })
})

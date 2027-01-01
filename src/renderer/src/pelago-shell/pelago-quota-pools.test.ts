import { expect, it } from 'vitest'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { makeTestBot } from '../../../shared/bots/bot.test-fixture'
import { selectPelagoQuotaWindow } from './pelago-quota-card-window'
import { readingOfPoolsInUse } from './pelago-quota-pools'

const window = (usedPercent: number, windowMinutes: number) => ({
  usedPercent,
  windowMinutes,
  resetsAt: 1_798_866_717_000,
  resetDescription: null
})
/** As it came on 2026-12-31: Claude and GPT used up, Gemini not. */
const reading: ProviderRateLimits = {
  provider: 'antigravity',
  session: window(24, 300),
  weekly: window(100, 10_080),
  buckets: [
    { ...window(84, 10_080), name: 'Gemini Models \u00b7 Weekly', group: 'Gemini Models' },
    { ...window(24, 300), name: 'Gemini Models \u00b7 Five Hour', group: 'Gemini Models' },
    { ...window(100, 10_080), name: 'Claude and GPT models', group: 'Claude and GPT models' }
  ],
  updatedAt: 1,
  error: null,
  status: 'ok'
}
const usedOf = (...bots: Parameters<typeof readingOfPoolsInUse>[1]) =>
  selectPelagoQuotaWindow(readingOfPoolsInUse(reading, bots))?.window.usedPercent

it('shows the pool of the models the employees work with', () => {
  expect(usedOf(makeTestBot({ agent: 'antigravity' }))).toBe(84)
  expect(usedOf(makeTestBot({ agent: 'antigravity', launch: { model: 'gemini-4-neon' } }))).toBe(84)
  expect(usedOf(makeTestBot({ agent: 'antigravity', launch: { model: 'claude-opus' } }))).toBe(100)
  expect(
    usedOf(
      makeTestBot({ id: 'a', agent: 'antigravity' }),
      makeTestBot({ id: 'b', agent: 'antigravity', launch: { model: 'gpt-6' } })
    )
  ).toBe(100)
})

it('hides nothing when it cannot tell', () => {
  const paused = makeTestBot({ agent: 'antigravity', paused: true })
  const unknown = makeTestBot({ agent: 'antigravity', launch: { model: 'some-new-model' } })
  expect(readingOfPoolsInUse(reading, [])).toBe(reading)
  expect(readingOfPoolsInUse(reading, [paused])).toBe(reading)
  expect(readingOfPoolsInUse(reading, [unknown])).toBe(reading)
  expect(readingOfPoolsInUse({ ...reading, buckets: undefined }, [unknown]).weekly).toBe(reading.weekly)
})

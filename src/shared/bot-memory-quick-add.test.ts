import { describe, expect, it } from 'vitest'
import { quickAddBotMemoryChange } from './bot-memory-quick-add'

const line = (fact: string): string | undefined =>
  quickAddBotMemoryChange('# Memory\n', fact, '2026-12-28').change.added[0]?.line

describe('a fact written like a line of the file', () => {
  it('gets one bullet and one date', () => {
    for (const fact of [
      'Offers are valid for 15 days',
      '- 2026-12-28 Offers are valid for 15 days',
      '- [2026-12-28] Offers are valid for 15 days',
      '2026-12-28\uff1aOffers are valid for 15 days',
      '* 2026-12-28 - Offers are valid for 15 days'
    ]) {
      expect(line(fact)?.match(/2026-12-28/g)).toHaveLength(1)
      expect(line(fact)).toBe(line('Offers are valid for 15 days'))
    }
  })

  it('keeps the date of another day, which is part of the fact', () => {
    expect(line('2025-01-03 the contract was signed')).toContain('2025-01-03 the contract')
  })
})

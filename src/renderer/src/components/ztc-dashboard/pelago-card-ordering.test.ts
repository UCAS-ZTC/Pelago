import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PELAGO_CARD_SORT_ORDER,
  computeResetCardOrderUpdates,
  computeZoneReorderUpdates,
  hasCustomPelagoCardOrder,
  partitionPelagoCards,
  sortPelagoCards,
  type OrderablePelagoCard
} from './pelago-card-ordering'

function makeCard(
  cardId: string,
  overrides: Partial<OrderablePelagoCard> = {}
): OrderablePelagoCard {
  return {
    cardId,
    ownerBotId: 'shared',
    pinned: false,
    sortOrder: DEFAULT_PELAGO_CARD_SORT_ORDER,
    updatedAt: 1_000,
    ...overrides
  }
}

describe('pelago-card-ordering', () => {
  it('orders by pinned DESC, sortOrder ASC (unset last with tiebreakers), updatedAt DESC, cardId ASC, ownerBotId ASC', () => {
    const cards: OrderablePelagoCard[] = [
      makeCard('reg-unset-old', { sortOrder: undefined, updatedAt: 4_000 }),
      makeCard('reg-unset-nan', { sortOrder: Number.NaN, updatedAt: 9_999 }),
      makeCard('reg-unset-null', { sortOrder: null, updatedAt: 9_999 }),
      makeCard('reg-dup', { ownerBotId: 'bot-b', sortOrder: 100, updatedAt: 2_000 }),
      makeCard('reg-dup', { ownerBotId: 'bot-a', sortOrder: 100, updatedAt: 2_000 }),
      makeCard('reg-a', { sortOrder: 100, updatedAt: 2_000 }),
      makeCard('reg-newer', { sortOrder: 100, updatedAt: 5_000 }),
      makeCard('reg-custom', { sortOrder: 20, updatedAt: 100 }),
      makeCard('pin-late', { pinned: true, sortOrder: 30, updatedAt: 9_000 }),
      makeCard('pin-first', { pinned: true, sortOrder: 10, updatedAt: 100 })
    ]

    expect(sortPelagoCards(cards).map((c) => `${c.ownerBotId}:${c.cardId}`)).toEqual([
      'shared:pin-first',
      'shared:pin-late',
      'shared:reg-custom',
      'shared:reg-newer',
      'shared:reg-a',
      'bot-a:reg-dup',
      'bot-b:reg-dup',
      'shared:reg-unset-nan',
      'shared:reg-unset-null',
      'shared:reg-unset-old'
    ])

    const parts = partitionPelagoCards(cards)
    expect(parts.pinned.map((c) => c.cardId)).toEqual(['pin-first', 'pin-late'])
    expect(parts.regular.length).toBe(8)
  })

  it('assigns step-10 sortOrder updates strictly below DEFAULT (100) even with >= 10 cards', () => {
    const small = [
      makeCard('a', { sortOrder: 10 }),
      makeCard('b', { sortOrder: 20 }),
      makeCard('c', { sortOrder: 30 })
    ]
    expect(computeZoneReorderUpdates(small, 2, 1)).toEqual([
      { cardId: 'c', ownerBotId: 'shared', sortOrder: 20 },
      { cardId: 'b', ownerBotId: 'shared', sortOrder: 30 }
    ])
    expect(computeZoneReorderUpdates(small, 1, 1)).toEqual([])
    expect(computeZoneReorderUpdates(small, -1, 1)).toEqual([])
    expect(computeZoneReorderUpdates(small, 0, 3)).toEqual([])

    const twelve = Array.from({ length: 12 }, (_, idx) => makeCard(`c${idx}`))
    const updates = computeZoneReorderUpdates(twelve, 11, 0)
    expect(updates.every((u) => u.sortOrder < DEFAULT_PELAGO_CARD_SORT_ORDER)).toBe(true)
    expect(updates[0]).toEqual({ cardId: 'c11', ownerBotId: 'shared', sortOrder: -20 })
    expect(updates.at(-1)).toEqual({ cardId: 'c10', ownerBotId: 'shared', sortOrder: 90 })
  })

  it('refuses cross-zone reorder when pinned states are mixed', () => {
    const mixed = [
      makeCard('p', { pinned: true, sortOrder: 10 }),
      makeCard('r', { pinned: false, sortOrder: 20 })
    ]
    expect(computeZoneReorderUpdates(mixed, 0, 1)).toEqual([])
  })

  it('detects custom order and resets only non-default cards back to 100', () => {
    const defaultCards = [makeCard('a'), makeCard('b')]
    expect(hasCustomPelagoCardOrder(defaultCards)).toBe(false)
    expect(computeResetCardOrderUpdates(defaultCards)).toEqual([])

    const customCards = [
      makeCard('a', { sortOrder: 10 }),
      makeCard('b', { sortOrder: 100 }),
      makeCard('c', { sortOrder: 30, ownerBotId: 'bot-1' })
    ]
    expect(hasCustomPelagoCardOrder(customCards)).toBe(true)
    expect(computeResetCardOrderUpdates(customCards)).toEqual([
      { cardId: 'a', ownerBotId: 'shared', sortOrder: 100 },
      { cardId: 'c', ownerBotId: 'bot-1', sortOrder: 100 }
    ])
  })
})

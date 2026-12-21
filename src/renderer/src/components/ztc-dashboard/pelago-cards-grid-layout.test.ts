import { describe, expect, it } from 'vitest'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import { cardGridSpanClass } from './pelago-cards-grid-layout'

function makeCard(cardId: string, span: ZtcCardRecord['span']): ZtcCardRecord {
  return {
    cardId,
    ownerBotId: 'bot-1',
    title: cardId,
    subtitle: null,
    status: 'ok',
    span,
    tags: [],
    pinned: false,
    sortOrder: 0,
    blocks: [],
    actions: [],
    evidence: null,
    version: 1,
    createdAt: 1,
    updatedAt: 1,
    expiresAt: null,
    updatedByBotId: 'bot-1'
  }
}

describe('cardGridSpanClass dense packing', () => {
  it('lets a trailing span-1 card backfill an earlier 2-column gap instead of forcing col-span-2', () => {
    const cards = [makeCard('a', 1), makeCard('b', 2), makeCard('c', 1)]
    expect(cardGridSpanClass(cards[0]!, 0, cards)).toBe('')
    expect(cardGridSpanClass(cards[1]!, 1, cards)).toContain('@[46rem]/rail-page:col-span-2')
    // Card C must stay 1-col at 2-col breakpoint so CSS grid-flow-dense backfills beside Card A!
    expect(cardGridSpanClass(cards[2]!, 2, cards)).not.toContain('@[46rem]/rail-page:col-span-2')
    // At 3-col breakpoint, A(1)+B(2) fills Row 1, so C expands to full 3 cols on Row 2.
    expect(cardGridSpanClass(cards[2]!, 2, cards)).toContain('@[78rem]/rail-page:col-span-3')
  })

  it('expands an unfillable leading span-1 card when all later cards are wide', () => {
    const cards = [makeCard('a', 1), makeCard('b', 2), makeCard('c', 2)]
    expect(cardGridSpanClass(cards[0]!, 0, cards)).toContain('@[46rem]/rail-page:col-span-2')
  })

  it('expands the trailing card when 3 span-1 cards sit in a 2-column grid', () => {
    const cards = [makeCard('a', 1), makeCard('b', 1), makeCard('c', 1)]
    expect(cardGridSpanClass(cards[0]!, 0, cards)).toBe('')
    expect(cardGridSpanClass(cards[1]!, 1, cards)).toBe('')
    expect(cardGridSpanClass(cards[2]!, 2, cards)).toContain('@[46rem]/rail-page:col-span-2')
    expect(cardGridSpanClass(cards[2]!, 2, cards)).toContain('@[78rem]/rail-page:col-span-1')
  })
})

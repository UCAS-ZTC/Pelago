// @vitest-environment happy-dom
// R1-21 regression tests: per-card ErrorBoundary isolation (Retry & Remove) in PelagoCardsSection.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'

const cardHarness = vi.hoisted(() => ({
  throwForCardId: null as string | null,
  removeZtcCard: vi.fn().mockResolvedValue({ removed: true })
}))

vi.mock('./ZtcCardItem', () => ({
  ZtcCardItem: ({ card }: { card: ZtcCardRecord }) => {
    if (cardHarness.throwForCardId === card.cardId) {
      throw new Error('bad chart data')
    }
    return <article data-testid={`card-ok-${card.cardId}`}>{card.title}</article>
  }
}))

vi.mock('./ztc-cards-client', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    removeZtcCard: (...args: unknown[]) => cardHarness.removeZtcCard(...args)
  }
})

vi.mock('@/diagnostics/crash-reporting/react-error-boundary-reporting', () => ({
  reportReactErrorBoundaryCrash: vi.fn().mockResolvedValue(undefined)
}))

import { PelagoCardsSection } from './PelagoCardsSection'

function makeCard(id: string, title: string, version = 1): ZtcCardRecord {
  return {
    cardId: id,
    ownerBotId: 'bot-analyst',
    title,
    subtitle: null,
    status: 'ok',
    span: 1,
    pinned: false,
    sortOrder: 0,
    version,
    blocks: [],
    actions: [],
    tags: [],
    updatedByBotId: null,
    expiresAt: null,
    createdAt: 1,
    updatedAt: 1
  } as unknown as ZtcCardRecord
}

describe('R1-21 PelagoCardsSection per-card ErrorBoundary isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    cardHarness.throwForCardId = null
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('isolates a throwing card without taking down sibling cards and recovers on Retry', () => {
    const cards = [
      makeCard('card-1', 'Revenue Pulse'),
      makeCard('card-2', 'Corrupted Chart'),
      makeCard('card-3', 'Support Queue')
    ]
    cardHarness.throwForCardId = 'card-2'

    render(
      <PelagoCardsSection
        hostId="local"
        target={{ kind: 'local' }}
        botNameById={new Map([['bot-analyst', 'Analyst']])}
        ownerFilter="all"
        showOverview={false}
        cards={cards}
        filteredCards={cards}
        error={null}
        removingDemo={false}
        onRefreshCards={vi.fn(async () => {})}
        onRemoveDemoCards={vi.fn()}
        onSelectDrillDown={vi.fn()}
      />
    )

    // Cards 1 & 3 remain healthy while card 2 shows its in-place fallback!
    expect(screen.getByTestId('card-ok-card-1')).toBeTruthy()
    expect(screen.getByTestId('card-ok-card-3')).toBeTruthy()
    expect(screen.queryByTestId('card-ok-card-2')).toBeNull()
    const fallback = document.querySelector('[data-pelago-card-error-fallback]')
    expect(fallback).not.toBeNull()
    expect(fallback?.textContent).toContain('Corrupted Chart')

    // Fix the throwing data and click Retry -> card 2 recovers in place!
    cardHarness.throwForCardId = null
    fireEvent.click(screen.getByRole('button', { name: /retry/i }))
    expect(screen.getByTestId('card-ok-card-2')).toBeTruthy()
    expect(document.querySelector('[data-pelago-card-error-fallback]')).toBeNull()
  })

  it('allows removing a broken card directly from its fallback placeholder', async () => {
    const cards = [makeCard('card-bad', 'Broken Card')]
    const onRefreshCards = vi.fn(async () => {})
    cardHarness.throwForCardId = 'card-bad'

    render(
      <PelagoCardsSection
        hostId="local"
        target={{ kind: 'local' }}
        botNameById={new Map()}
        ownerFilter="all"
        showOverview={false}
        cards={cards}
        filteredCards={cards}
        error={null}
        removingDemo={false}
        onRefreshCards={onRefreshCards}
        onRemoveDemoCards={vi.fn()}
        onSelectDrillDown={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /remove/i }))
    await waitFor(() => expect(cardHarness.removeZtcCard).toHaveBeenCalledTimes(1))
    expect(cardHarness.removeZtcCard).toHaveBeenCalledWith(
      { cardId: 'card-bad', ownerBotId: 'bot-analyst' },
      { kind: 'local' }
    )
    expect(onRefreshCards).toHaveBeenCalledTimes(1)
  })

  it('shows a few cards at first and the rest on demand', () => {
    const cards = Array.from({ length: 40 }, (_, index) => makeCard(`c${index}`, `Card ${index}`))
    render(
      <PelagoCardsSection
        hostId="local"
        target={{ kind: 'local' }}
        botNameById={new Map()}
        ownerFilter="all"
        showOverview={false}
        cards={cards}
        filteredCards={cards}
        error={null}
        removingDemo={false}
        onRefreshCards={vi.fn(async () => {})}
        onRemoveDemoCards={vi.fn()}
        onSelectDrillDown={vi.fn()}
      />
    )
    expect(screen.getAllByTestId(/^card-ok-/)).toHaveLength(6)
    fireEvent.click(screen.getByRole('button', { name: 'Show more (34 left)' }))
    expect(screen.getAllByTestId(/^card-ok-/)).toHaveLength(12)
  })
})

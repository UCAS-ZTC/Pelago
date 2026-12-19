// Pure deterministic ordering, pinned/regular partitioning, and zone-local reorder updates for Briefing cards.
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'

/** Matches SQLite `bot_cards.sort_order DEFAULT 100`. */
export const DEFAULT_PELAGO_CARD_SORT_ORDER = 100
export const PELAGO_CARD_SORT_STEP = 10
export const PELAGO_CARD_MIN_SORT_ORDER = -1000
export const PELAGO_CARD_MAX_SORT_ORDER = 10_000
export const PELAGO_CARD_REORDER_BATCH_SIZE = 8

export function chunkPelagoCardOrderUpdates(
  updates: readonly PelagoCardOrderUpdate[],
  chunkSize = PELAGO_CARD_REORDER_BATCH_SIZE
): PelagoCardOrderUpdate[][] {
  if (updates.length === 0) {
    return []
  }
  const size = Math.max(1, Math.floor(chunkSize))
  const chunks: PelagoCardOrderUpdate[][] = []
  for (let i = 0; i < updates.length; i += size) {
    chunks.push(updates.slice(i, i + size))
  }
  return chunks
}

export type PelagoCardOrderUpdate = {
  cardId: string
  ownerBotId: string
  sortOrder: number
}

export type OrderablePelagoCard = Pick<
  ZtcCardRecord,
  'cardId' | 'ownerBotId' | 'pinned' | 'updatedAt'
> & {
  sortOrder?: number | null
}

export function pelagoCardKey(card: Pick<ZtcCardRecord, 'ownerBotId' | 'cardId'>): string {
  return `${card.ownerBotId}\u0000${card.cardId}`
}

function normalizedSortOrder(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : Number.POSITIVE_INFINITY
}

function normalizedUpdatedAt(value: number): number {
  return Number.isFinite(value) ? value : 0
}

function compareAscii(a: string, b: string): number {
  if (a === b) {
    return 0
  }
  return a < b ? -1 : 1
}

/** Deterministic comparator: pinned DESC -> sortOrder ASC (unset last) -> updatedAt DESC -> cardId ASC -> ownerBotId ASC. */
export function comparePelagoCards(a: OrderablePelagoCard, b: OrderablePelagoCard): number {
  if (a.pinned !== b.pinned) {
    return a.pinned ? -1 : 1
  }
  const aOrder = normalizedSortOrder(a.sortOrder)
  const bOrder = normalizedSortOrder(b.sortOrder)
  // Avoid subtraction because Infinity - Infinity produces NaN and skips tiebreakers.
  if (aOrder !== bOrder) {
    return aOrder < bOrder ? -1 : 1
  }
  const aUpdated = normalizedUpdatedAt(a.updatedAt)
  const bUpdated = normalizedUpdatedAt(b.updatedAt)
  if (aUpdated !== bUpdated) {
    return bUpdated > aUpdated ? 1 : -1
  }
  const idDiff = compareAscii(a.cardId, b.cardId)
  if (idDiff !== 0) {
    return idDiff
  }
  return compareAscii(a.ownerBotId, b.ownerBotId)
}

export function sortPelagoCards<T extends OrderablePelagoCard>(cards: readonly T[]): T[] {
  return [...cards].toSorted(comparePelagoCards)
}

export function partitionPelagoCards<T extends OrderablePelagoCard>(
  cards: readonly T[]
): { pinned: T[]; regular: T[] } {
  const pinned: T[] = []
  const regular: T[] = []
  for (const card of sortPelagoCards(cards)) {
    if (card.pinned) {
      pinned.push(card)
    } else {
      regular.push(card)
    }
  }
  return { pinned, regular }
}

export function hasCustomPelagoCardOrder(cards: readonly OrderablePelagoCard[]): boolean {
  return cards.some(
    (card) =>
      typeof card.sortOrder === 'number' &&
      Number.isFinite(card.sortOrder) &&
      card.sortOrder !== DEFAULT_PELAGO_CARD_SORT_ORDER
  )
}

/**
 * Keeps every custom-ordered slot strictly `< DEFAULT (100)` up to 1,100 cards so newly created
 * cards (`DEFAULT 100`) append naturally after custom-ordered cards in both SQLite and JS.
 */
function slotSortOrderForIndex(index: number, count: number): number {
  if (count <= 9) {
    return (index + 1) * PELAGO_CARD_SORT_STEP
  }
  if (count <= 110) {
    const start = DEFAULT_PELAGO_CARD_SORT_ORDER - count * PELAGO_CARD_SORT_STEP
    return start + index * PELAGO_CARD_SORT_STEP
  }
  if (count <= 1100) {
    const start = DEFAULT_PELAGO_CARD_SORT_ORDER - count
    return start + index
  }
  const candidate = PELAGO_CARD_MIN_SORT_ORDER + index
  const skippedDefault = candidate >= DEFAULT_PELAGO_CARD_SORT_ORDER ? candidate + 1 : candidate
  return Math.min(PELAGO_CARD_MAX_SORT_ORDER, skippedDefault)
}

/**
 * Reorders a single homogeneous zone (`pinned` or `regular`) using step-10 `sortOrder` values.
 * Returns only entries whose `sortOrder` actually changed; rejects mixed-pin zones and invalid indices.
 */
export function computeZoneReorderUpdates(
  zoneCards: readonly OrderablePelagoCard[],
  fromIndex: number,
  toIndex: number
): PelagoCardOrderUpdate[] {
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= zoneCards.length ||
    toIndex >= zoneCards.length ||
    fromIndex === toIndex
  ) {
    return []
  }
  const expectedPinned = zoneCards[0]?.pinned
  if (zoneCards.some((card) => card.pinned !== expectedPinned)) {
    return []
  }
  const next = [...zoneCards]
  const [moved] = next.splice(fromIndex, 1)
  if (!moved) {
    return []
  }
  next.splice(toIndex, 0, moved)

  const updates: PelagoCardOrderUpdate[] = []
  for (let i = 0; i < next.length; i += 1) {
    const card = next[i]!
    const targetOrder = slotSortOrderForIndex(i, next.length)
    if (card.sortOrder !== targetOrder) {
      updates.push({
        cardId: card.cardId,
        ownerBotId: card.ownerBotId,
        sortOrder: targetOrder
      })
    }
  }
  return updates
}

export function computeResetCardOrderUpdates(
  cards: readonly OrderablePelagoCard[]
): PelagoCardOrderUpdate[] {
  const updates: PelagoCardOrderUpdate[] = []
  for (const card of cards) {
    if (card.sortOrder !== DEFAULT_PELAGO_CARD_SORT_ORDER) {
      updates.push({
        cardId: card.cardId,
        ownerBotId: card.ownerBotId,
        sortOrder: DEFAULT_PELAGO_CARD_SORT_ORDER
      })
    }
  }
  return updates
}

export function applyOptimisticCardOrder<T extends ZtcCardRecord>(
  cards: readonly T[],
  overrides: ReadonlyMap<string, number>
): T[] {
  if (overrides.size === 0) {
    return sortPelagoCards(cards)
  }
  return sortPelagoCards(
    cards.map((card) => {
      const nextOrder = overrides.get(pelagoCardKey(card))
      return nextOrder === undefined || nextOrder === card.sortOrder
        ? card
        : { ...card, sortOrder: nextOrder }
    })
  )
}

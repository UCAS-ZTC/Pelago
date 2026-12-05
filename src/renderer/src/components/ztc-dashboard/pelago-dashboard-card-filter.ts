// Pure card filtering and live drill-down reconciliation for Pelago Home.
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import type { ActiveDrillDown } from './ZtcCardDrillDownView'

export function filterPelagoCards(
  cards: readonly ZtcCardRecord[],
  ownerFilter: string,
  tagFilter: string | null,
  search: string
): ZtcCardRecord[] {
  const q = search.trim().toLowerCase()
  return cards.filter((card) => {
    if (ownerFilter !== 'all' && card.ownerBotId !== ownerFilter) {
      return false
    }
    if (tagFilter && !card.tags.includes(tagFilter)) {
      return false
    }
    if (!q) {
      return true
    }
    return (
      card.title.toLowerCase().includes(q) ||
      (card.subtitle ?? '').toLowerCase().includes(q) ||
      card.cardId.toLowerCase().includes(q) ||
      card.tags.some((tag) => tag.toLowerCase().includes(q))
    )
  })
}

export function resolveLivePelagoDrillDown(
  activeDrillDown: ActiveDrillDown | null,
  cards: readonly ZtcCardRecord[]
): ActiveDrillDown | null {
  if (!activeDrillDown) {
    return null
  }
  if (
    activeDrillDown.card.cardId === 'live-tasks' ||
    activeDrillDown.card.cardId === 'pelago-system-pulse'
  ) {
    return activeDrillDown
  }
  const matching = cards.find(
    (entry) =>
      entry.ownerBotId === activeDrillDown.card.ownerBotId &&
      entry.cardId === activeDrillDown.card.cardId
  )
  return matching ? { card: matching, drillDown: activeDrillDown.drillDown } : null
}

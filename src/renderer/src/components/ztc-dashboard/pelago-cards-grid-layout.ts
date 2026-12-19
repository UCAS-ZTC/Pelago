// Adaptive responsive grid column and trailing-orphan span layout helpers for Briefing live cards.
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'

export function resolveAdaptiveCardsGridClass(
  cards: readonly ZtcCardRecord[],
  companionSlotActive: boolean
): string {
  if (cards.length <= 1) {
    return 'grid grid-cols-1 gap-3.5'
  }
  if (cards.length === 2) {
    const stackTwo =
      cards.some((c) => c.span === 'full') ||
      (companionSlotActive && cards.some((c) => c.span === 2))
    return stackTwo
      ? 'grid grid-cols-1 gap-3.5'
      : 'grid grid-cols-1 gap-3.5 @[46rem]/rail-page:grid-cols-2'
  }
  if (cards.length === 3) {
    return 'grid grid-flow-dense grid-cols-1 gap-3.5 @[46rem]/rail-page:grid-cols-2 @[78rem]/rail-page:grid-cols-3'
  }
  return 'grid grid-flow-dense grid-cols-1 gap-3.5 @[46rem]/rail-page:grid-cols-2 @[78rem]/rail-page:grid-cols-3 @[104rem]/rail-page:grid-cols-4'
}

/** Simulates grid-flow-dense remainder before the final card so trailing orphans fill dead tracks. */
function trailingCardSpanForCols(cards: readonly ZtcCardRecord[], cols: 2 | 3 | 4): 1 | 2 | 3 | 4 {
  let filled = 0
  for (let i = 0; i < cards.length - 1; i += 1) {
    const span = cards[i]!.span
    const width = span === 'full' ? cols : Math.min(cols, span)
    filled = width === cols ? 0 : (filled + width) % cols
  }
  const rem = cols - filled
  return rem === 4 ? 4 : rem === 3 ? 3 : rem === 2 ? 2 : 1
}

const SPAN_3 = [
  '',
  '@[78rem]/rail-page:col-span-1',
  '@[78rem]/rail-page:col-span-2',
  '@[78rem]/rail-page:col-span-3'
] as const
const SPAN_4 = [
  '',
  '@[104rem]/rail-page:col-span-1',
  '@[104rem]/rail-page:col-span-2',
  '@[104rem]/rail-page:col-span-3',
  '@[104rem]/rail-page:col-span-4'
] as const

export function cardGridSpanClass(
  card: ZtcCardRecord,
  index: number,
  cards: readonly ZtcCardRecord[]
): string {
  if (cards.length <= 1 || card.span === 'full') {
    return 'col-span-full'
  }
  if (cards.length === 2) {
    return ''
  }
  if (index !== cards.length - 1) {
    return card.span === 2 ? '@[46rem]/rail-page:col-span-2' : ''
  }
  const s2 = trailingCardSpanForCols(cards, 2)
  const s3 = Math.min(trailingCardSpanForCols(cards, 3), 3) as 1 | 2 | 3
  const s4 = cards.length >= 4 ? trailingCardSpanForCols(cards, 4) : 0
  return [
    s2 === 2 ? '@[46rem]/rail-page:col-span-2' : '',
    s3 > 1 ? SPAN_3[s3] : s2 === 2 ? SPAN_3[1] : '',
    s4 > 1 ? SPAN_4[s4] : s4 === 1 && s3 > 1 ? SPAN_4[1] : ''
  ]
    .filter(Boolean)
    .join(' ')
}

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

/**
 * Simulates CSS `grid-flow-dense` packing for `cards` across `cols` tracks and expands the last
 * card of any under-filled row so mixed `span: 1` / `span: 2` layouts never leave dead half-rows.
 */
function computeDenseRowSpans(cards: readonly ZtcCardRecord[], cols: 2 | 3 | 4): number[] {
  const spans = cards.map((card) =>
    card.span === 'full' ? cols : Math.min(cols, Math.max(1, card.span))
  )
  const rows: { used: number; lastIndex: number }[] = []
  for (let i = 0; i < spans.length; i += 1) {
    const w = spans[i]!
    const target = rows.find((row) => row.used + w <= cols)
    if (target) {
      target.used += w
      target.lastIndex = i
    } else {
      rows.push({ used: w, lastIndex: i })
    }
  }
  for (const row of rows) {
    if (row.used < cols) {
      spans[row.lastIndex] = spans[row.lastIndex]! + (cols - row.used)
    }
  }
  return spans
}

const SPAN_2 = ['', '@[46rem]/rail-page:col-span-1', '@[46rem]/rail-page:col-span-2'] as const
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
  const s2 = computeDenseRowSpans(cards, 2)[index] ?? 1
  const s3 = computeDenseRowSpans(cards, 3)[index] ?? 1
  const s4 = cards.length >= 4 ? (computeDenseRowSpans(cards, 4)[index] ?? 1) : 0
  return [
    s2 > 1 ? SPAN_2[s2] : '',
    s3 > 1 ? SPAN_3[s3] : s2 > 1 ? SPAN_3[1] : '',
    s4 > 1 ? SPAN_4[s4] : s4 === 1 && s3 > 1 ? SPAN_4[1] : ''
  ]
    .filter(Boolean)
    .join(' ')
}

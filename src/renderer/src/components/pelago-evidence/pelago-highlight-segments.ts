// Pure character-offset highlight segment builder for PelagoSourceHighlightViewer.
import type { PelagoGroundingSpan } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'

export type HighlightSegment = {
  key: string
  text: string
  spanId: string | null
  active: boolean
}

export function buildHighlightedSegments(
  sourceText: string,
  spans: readonly PelagoGroundingSpan[],
  activeSpanId: string | null
): HighlightSegment[] {
  const grounded = spans
    .filter(
      (s): s is PelagoGroundingSpan & { charStart: number; charEnd: number } =>
        s.alignmentStatus !== 'ungrounded' &&
        s.charStart !== null &&
        s.charEnd !== null &&
        s.charEnd > s.charStart &&
        s.charStart < sourceText.length
    )
    .toSorted((a, b) => a.charStart - b.charStart)

  if (grounded.length === 0) {
    return [{ key: 'plain-0', text: sourceText, spanId: null, active: false }]
  }

  const ordered = activeSpanId
    ? [
        ...grounded.filter((s) => s.spanId === activeSpanId),
        ...grounded.filter((s) => s.spanId !== activeSpanId)
      ]
    : grounded
  const chosen: (PelagoGroundingSpan & { charStart: number; charEnd: number })[] = []
  for (const cand of ordered) {
    const overlaps = chosen.some(
      (picked) => cand.charStart < picked.charEnd && cand.charEnd > picked.charStart
    )
    if (!overlaps) {
      chosen.push(cand)
    }
  }
  chosen.sort((a, b) => a.charStart - b.charStart)

  const segments: HighlightSegment[] = []
  let cursor = 0
  for (const span of chosen) {
    const start = Math.max(cursor, Math.min(sourceText.length, span.charStart))
    const end = Math.max(start, Math.min(sourceText.length, span.charEnd))
    if (start > cursor) {
      segments.push({
        key: `t-${cursor}`,
        text: sourceText.slice(cursor, start),
        spanId: null,
        active: false
      })
    }
    if (end > start) {
      segments.push({
        key: `s-${span.spanId}-${start}`,
        text: sourceText.slice(start, end),
        spanId: span.spanId,
        active: span.spanId === activeSpanId
      })
    }
    cursor = end
  }
  if (cursor < sourceText.length) {
    segments.push({
      key: `t-${cursor}`,
      text: sourceText.slice(cursor),
      spanId: null,
      active: false
    })
  }
  return segments
}

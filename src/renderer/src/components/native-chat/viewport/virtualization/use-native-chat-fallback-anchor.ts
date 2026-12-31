import { useLayoutEffect, useRef } from 'react'
import type { Virtualizer } from '@tanstack/react-virtual'
import { UNSEEN_SCROLL_PX } from './use-native-chat-scroll-margin'

type DrawnRow = Readonly<{ key: string; start: number }>

type DrawnRows = {
  keys: readonly string[]
  /** Previous layout positions so fast scrolls across unmounted rows still resolve the vanished anchor. */
  measurements: readonly DrawnRow[]
  offset: number | null
}

/** Matches TanStack Virtual's anchor lookup: last row at or above `offset`, else the first row
 *  (needed when `scrollMargin > 0` puts row 0 below `offset = 0`, as in bot chats with older history). */
function anchorRowAt(measurements: readonly DrawnRow[], offset: number): DrawnRow | undefined {
  return measurements.findLast((row) => row.start <= offset) ?? measurements[0]
}

/**
 * Where to scroll when a list change dropped the virtualizer's anchor. It anchors only on the row at
 * the top of the viewport, by key, so folding that row away (a turn settling once its prompt loads)
 * or merging a seam colleague reply into a newly prepended origin turn leaves the offset on unrelated
 * rows (often `scrollTop = 0`). Keep the next remaining row where the reader saw it; when it was
 * below the viewport, put the new row that opens it at the top.
 */
function fallbackAnchorOffset(
  previous: DrawnRows,
  keys: readonly string[],
  virtualizer: Virtualizer<HTMLDivElement, Element>,
  renderOffset: number,
  effectiveOffset: number,
  currentOffset: number,
  viewportHeight: number
): number | null {
  const top = anchorRowAt(previous.measurements, renderOffset)
  if (!top || keys.includes(top.key)) {
    return null
  }
  const listed = new Set(keys)
  const topIndex = previous.keys.indexOf(top.key)
  const survivor = previous.keys.find((key, index) => index > topIndex && listed.has(key))
  if (survivor === undefined) {
    return null
  }
  const survivorIndex = keys.indexOf(survivor)
  const drawnStart = previous.measurements.find((row) => row.key === survivor)?.start
  const viewportOffset = drawnStart === undefined ? viewportHeight : drawnStart - effectiveOffset
  // Materialize the new layout before reading its measurements.
  virtualizer.getTotalSize()
  if (viewportOffset < viewportHeight) {
    const item = virtualizer.measurementsCache[survivorIndex]
    return item ? Math.max(0, item.start - viewportOffset) : null
  }
  const above = keys[survivorIndex - 1]
  const opensSurvivor = above !== undefined && !previous.keys.includes(above)
  const item = virtualizer.measurementsCache[opensSurvivor ? survivorIndex - 1 : survivorIndex]
  // Already topping the viewport, as a row re-keyed in place does: leave the reader inside it.
  return item && !(item.start <= currentOffset && currentOffset < item.end) ? item.start : null
}

export function useNativeChatFallbackAnchor({
  itemKeys,
  scrollRef,
  virtualizer,
  isVisible,
  isAlignPending,
  endAlign
}: {
  itemKeys: readonly string[]
  scrollRef: React.RefObject<HTMLDivElement | null>
  virtualizer: Virtualizer<HTMLDivElement, Element>
  isVisible: boolean
  isAlignPending: () => boolean
  endAlign: () => void
}): void {
  const drawnRef = useRef<DrawnRows | null>(null)
  // Read after the virtualizer's render-time anchoring and before mounting rows compensate it.
  const renderOffset = virtualizer.scrollOffset
  useLayoutEffect(() => {
    const previous = drawnRef.current
    const container = scrollRef.current
    const currentOffset = virtualizer.scrollOffset
    // The virtualizer anchors only when the count or an edge key changes; skip jumps still settling.
    if (
      previous &&
      (previous.keys.length !== itemKeys.length ||
        previous.keys[0] !== itemKeys[0] ||
        previous.keys.at(-1) !== itemKeys.at(-1)) &&
      isVisible &&
      container &&
      renderOffset !== null &&
      currentOffset !== null &&
      container.clientHeight > 0 &&
      !isAlignPending()
    ) {
      const effectiveOffset =
        Math.abs(container.scrollTop - currentOffset) <= UNSEEN_SCROLL_PX
          ? renderOffset
          : container.scrollTop
      const target = fallbackAnchorOffset(
        previous,
        itemKeys,
        virtualizer,
        renderOffset,
        effectiveOffset,
        currentOffset,
        container.clientHeight
      )
      if (target !== null) {
        endAlign()
        virtualizer.scrollToOffset(target)
      }
    }
    const source =
      virtualizer.measurementsCache.length === itemKeys.length
        ? virtualizer.measurementsCache
        : virtualizer.getVirtualItems()
    drawnRef.current = {
      keys: itemKeys,
      measurements: source.map((item) => ({ key: String(item.key), start: item.start })),
      offset: virtualizer.scrollOffset
    }
  })
}

/** Pure placement math for a floating draggable surface; both axes share it. */
import type { CSSProperties } from 'react'
import type { FloatingPosition } from './floating-position-store'

/** Where the floating surface sits, and the sizes and inputs that placement was derived for. */
export type FloatingLayout = {
  boundsWidth: number
  boundsHeight: number
  paletteWidth: number
  paletteHeight: number
  left: number
  top: number
  /** The saved position, top limit, and extra bottom clearance this layout was derived for. */
  x: number
  y: number
  topMin: number
  bottomClearance?: number
}

export type FloatingVerticalAnchor = 'top' | 'bottom'

export function sameFloatingLayout(a: FloatingLayout, b: FloatingLayout): boolean {
  return (
    a.boundsWidth === b.boundsWidth &&
    a.boundsHeight === b.boundsHeight &&
    a.paletteWidth === b.paletteWidth &&
    a.paletteHeight === b.paletteHeight &&
    a.left === b.left &&
    a.top === b.top &&
    a.x === b.x &&
    a.y === b.y &&
    a.topMin === b.topMin &&
    (a.bottomClearance ?? 0) === (b.bottomClearance ?? 0)
  )
}

/** Gap kept between the floating surface and every edge of its container. */
export const FLOATING_EDGE_INSET_PX = 8
/** Gap under a bottom-docked surface at its default spot, so it floats clear of the bottom edge. */
export const FLOATING_BOTTOM_INSET_PX = 20
const FLOATING_HINT_GAP_PX = 8
export const FLOATING_TOOLTIP_OFFSET_PX = 6
/** Inner trigger inset (p-1 + border = 5px) plus ~5px tooltip arrow and breathing gap above the hint pill. */
const FLOATING_TOOLTIP_HINT_EXTRA_PX = 12
/** A one-line hint's height, until the rendered hint is measured. */
export const FLOATING_HINT_LINE_PX = 24
/** Releasing this close to the horizontal centre (as a fraction of travel) snaps back to centre. */
const FLOATING_CENTRE_SNAP = 0.04

/**
 * Offset in px along one axis for a 0–1 fraction of the free travel.
 * Both axes measure travel inset from both edges, so a saved fraction means the same spot in any pane size.
 * Travel starts at `min`: under an open top bar 0 is just below it, so top stays top when the bar closes.
 */
export function floatingOffsetForRatio(
  ratio: number,
  boundsSize: number,
  paletteSize: number,
  min: number = FLOATING_EDGE_INSET_PX,
  edgeInset: number = FLOATING_EDGE_INSET_PX
): number {
  const travel = Math.max(0, boundsSize - paletteSize - edgeInset - min)
  return min + travel * Math.min(1, Math.max(0, ratio))
}

/** Inverse of floatingOffsetForRatio; with no travel the fraction is meaningless, so keep `fallback`. */
export function floatingRatioForOffset(
  offset: number,
  boundsSize: number,
  paletteSize: number,
  fallback: number,
  min: number = FLOATING_EDGE_INSET_PX,
  edgeInset: number = FLOATING_EDGE_INSET_PX
): number {
  const travel = boundsSize - paletteSize - edgeInset - min
  if (travel <= 0) {
    return fallback
  }
  return Math.min(1, Math.max(0, (offset - min) / travel))
}

export function floatingCanMoveY(
  boundsHeight: number,
  paletteHeight: number,
  topMin: number,
  bottomClearance: number = 0,
  edgeInset: number = FLOATING_EDGE_INSET_PX
): boolean {
  return (
    boundsHeight - Math.max(0, bottomClearance) - paletteHeight - edgeInset - topMin > 0
  )
}

/**
 * Inverse of vertical placement: saves `1` only at a bottom-clearance ceiling, preserves `fallback`
 * when clearance leaves no vertical travel, and otherwise uses full `boundsHeight` so releasing above
 * the ceiling never jumps on the next layout pass.
 */
export function floatingVerticalRatioForTop(
  top: number,
  boundsHeight: number,
  paletteHeight: number,
  fallback: number,
  topMin: number,
  bottomClearance: number = 0,
  edgeInset: number = FLOATING_EDGE_INSET_PX
): number {
  if (!floatingCanMoveY(boundsHeight, paletteHeight, topMin, bottomClearance, edgeInset)) {
    return fallback
  }
  if (
    wasClampedAtBottomCeiling(top, boundsHeight, paletteHeight, topMin, bottomClearance, edgeInset)
  ) {
    return 1
  }
  return floatingRatioForOffset(top, boundsHeight, paletteHeight, fallback, topMin, edgeInset)
}

/** Fractions the surface shows at now, matching vertical clamping against any bottom clearance. */
export function floatingShownPosition(
  layout: FloatingLayout,
  edgeInset: number = FLOATING_EDGE_INSET_PX
): FloatingPosition {
  return {
    x: floatingRatioForOffset(
      layout.left,
      layout.boundsWidth,
      layout.paletteWidth,
      layout.x,
      edgeInset,
      edgeInset
    ),
    y: floatingVerticalRatioForTop(
      layout.top,
      layout.boundsHeight,
      layout.paletteHeight,
      layout.y,
      layout.topMin,
      layout.bottomClearance ?? 0,
      edgeInset
    )
  }
}

export function floatingMaxTop(
  boundsHeight: number,
  paletteHeight: number,
  topMin: number,
  bottomClearance: number = 0,
  edgeInset: number = FLOATING_EDGE_INSET_PX
): number {
  return Math.max(
    topMin,
    boundsHeight - paletteHeight - edgeInset - Math.max(0, bottomClearance)
  )
}

/**
 * Keeps the surface inside the bounds along one axis, never above `min`.
 * A surface larger than its bounds pins to `min`.
 */
export function clampFloatingOffset(
  offset: number,
  boundsSize: number,
  paletteSize: number,
  min: number = FLOATING_EDGE_INSET_PX,
  edgeInset: number = FLOATING_EDGE_INSET_PX
): number {
  const max = Math.max(min, boundsSize - paletteSize - edgeInset)
  return Math.min(max, Math.max(min, offset))
}

export function snapFloatingRatio(ratio: number): number {
  return Math.abs(ratio - 0.5) < FLOATING_CENTRE_SNAP ? 0.5 : ratio
}

/** Screen-reader value for one axis of the drag handle. */
export function floatingRatioPercent(ratio: number): number {
  return Math.round(Math.min(1, Math.max(0, ratio)) * 100)
}

/**
 * The hint sits under the surface, or above it near the container's bottom where there's no room below.
 * It centres under a centred surface and otherwise lines up with the saved side, never overflowing.
 */
export function floatingHintPlacement(
  layout: FloatingLayout,
  hintHeight: number = FLOATING_HINT_LINE_PX,
  edgeInset: number = FLOATING_EDGE_INSET_PX
): CSSProperties {
  const { left, top, paletteHeight, paletteWidth, boundsWidth } = layout
  const vertical =
    layout.boundsHeight - (layout.bottomClearance ?? 0) - top - paletteHeight <
    hintHeight + FLOATING_HINT_GAP_PX * 2
      ? { bottom: `calc(100% - ${top - FLOATING_HINT_GAP_PX}px)` }
      : { top: top + paletteHeight + FLOATING_HINT_GAP_PX }
  if (layout.x === 0.5) {
    const centre = left + paletteWidth / 2
    const half = Math.max(0, Math.min(centre, boundsWidth - centre) - edgeInset)
    return {
      ...vertical,
      left: centre,
      transform: 'translateX(-50%)',
      width: 'max-content',
      maxWidth: half * 2
    }
  }
  if (layout.x > 0.5) {
    const right = Math.max(0, boundsWidth - left - paletteWidth)
    return { ...vertical, right, maxWidth: `calc(100% - ${right + edgeInset}px)` }
  }
  return { ...vertical, left, maxWidth: `calc(100% - ${left + edgeInset}px)` }
}

/** Tooltip distance from the surface: past the hint and arrow when it sits on their side. */
export function floatingTooltipOffset(
  showHint: boolean,
  hintPlacement: CSSProperties,
  hintHeight: number,
  side: 'top' | 'bottom'
): number {
  const hintOnSide = showHint && 'bottom' in hintPlacement === (side === 'top')
  return (
    FLOATING_TOOLTIP_OFFSET_PX +
    (hintOnSide ? hintHeight + FLOATING_HINT_GAP_PX + FLOATING_TOOLTIP_HINT_EXTRA_PX : 0)
  )
}

function wasClampedAtBottomCeiling(
  top: number,
  boundsHeight: number,
  paletteHeight: number,
  topMin: number,
  bottomClearance: number,
  edgeInset: number
): boolean {
  if (bottomClearance <= 0) {
    return false
  }
  return top >= floatingMaxTop(boundsHeight, paletteHeight, topMin, bottomClearance, edgeInset) - 0.5
}

/**
 * The layout for a fresh measurement. A bounds resize, a new saved position or a new top limit re-derives that axis
 * from the saved fraction. When `verticalAnchor` is `'bottom'`, height changes grow upward from the current bottom
 * edge unless pinned at the very top (`y === 0`), while still clamping inside the bounds.
 */
export function floatingMeasuredLayout(
  prev: FloatingLayout | null,
  sizes: Pick<FloatingLayout, 'boundsWidth' | 'boundsHeight' | 'paletteWidth' | 'paletteHeight'>,
  saved: FloatingPosition,
  topMin: number,
  bottomClearance: number = 0,
  edgeInset: number = FLOATING_EDGE_INSET_PX,
  verticalAnchor: FloatingVerticalAnchor = 'top'
): FloatingLayout {
  const { boundsWidth, boundsHeight, paletteWidth, paletteHeight } = sizes
  const { x, y } = saved
  const keepLeft =
    prev !== null &&
    prev.boundsWidth === boundsWidth &&
    prev.x === x &&
    prev.boundsWidth - prev.paletteWidth - edgeInset * 2 > 0
  const left = clampFloatingOffset(
    keepLeft
      ? prev.left + Math.min(1, Math.max(0, x)) * (prev.paletteWidth - paletteWidth)
      : floatingOffsetForRatio(x, boundsWidth, paletteWidth, edgeInset, edgeInset),
    boundsWidth,
    paletteWidth,
    edgeInset,
    edgeInset
  )
  const prevClearance = prev?.bottomClearance ?? 0
  const clearanceDroppedWhileClamped =
    prev !== null &&
    bottomClearance < prevClearance &&
    wasClampedAtBottomCeiling(
      prev.top,
      prev.boundsHeight,
      prev.paletteHeight,
      prev.topMin,
      prevClearance,
      edgeInset
    )
  const keepTop =
    prev !== null &&
    prev.boundsHeight === boundsHeight &&
    prev.y === y &&
    prev.topMin === topMin &&
    !clearanceDroppedWhileClamped
  const anchoredTop =
    keepTop && prev !== null
      ? verticalAnchor === 'bottom' && y > 0
        ? prev.top + (prev.paletteHeight - paletteHeight)
        : prev.top
      : floatingOffsetForRatio(y, boundsHeight, paletteHeight, topMin, edgeInset)
  const top = clampFloatingOffset(
    anchoredTop,
    boundsHeight - bottomClearance,
    paletteHeight,
    topMin,
    edgeInset
  )
  const next: FloatingLayout = { ...sizes, left, top, x, y, topMin, bottomClearance }
  return prev && sameFloatingLayout(prev, next) ? prev : next
}

/** Re-places the surface at its saved position; `axis` limits it to the one a grip key moved. */
export function floatingReanchor(
  layout: FloatingLayout,
  saved: FloatingPosition,
  topMin: number,
  axis?: 'x' | 'y',
  edgeInset: number = FLOATING_EDGE_INSET_PX
): FloatingLayout {
  const { boundsWidth, boundsHeight, paletteWidth, paletteHeight } = layout
  const clearance = layout.bottomClearance ?? 0
  return {
    ...layout,
    left:
      axis === 'y'
        ? layout.left
        : floatingOffsetForRatio(saved.x, boundsWidth, paletteWidth, edgeInset, edgeInset),
    top:
      axis === 'x'
        ? layout.top
        : clampFloatingOffset(
            floatingOffsetForRatio(saved.y, boundsHeight, paletteHeight, topMin, edgeInset),
            boundsHeight - clearance,
            paletteHeight,
            topMin,
            edgeInset
          ),
    topMin
  }
}

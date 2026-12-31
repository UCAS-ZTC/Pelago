/** Pure drag-rest, key-move, and measurement math for a floating draggable surface. */
import type { FloatingPosition } from './floating-position-store'
import {
  FLOATING_BOTTOM_INSET_PX,
  FLOATING_EDGE_INSET_PX,
  clampFloatingOffset,
  floatingCanMoveY,
  floatingMaxTop,
  floatingOffsetForRatio,
  floatingRatioForOffset,
  floatingVerticalRatioForTop,
  snapFloatingRatio,
  type FloatingLayout
} from './floating-placement'

const KEY_STEP = 0.05
const KEY_STEP_LARGE = 0.25

export type FloatingSizes = Pick<
  FloatingLayout,
  'boundsWidth' | 'boundsHeight' | 'paletteWidth' | 'paletteHeight'
>

export function measureFloatingSizes(
  bounds: HTMLElement,
  surface: HTMLElement,
  defaultBottomInset: number = FLOATING_BOTTOM_INSET_PX,
  edgeInset: number = FLOATING_EDGE_INSET_PX
): FloatingSizes {
  return {
    boundsWidth: bounds.clientWidth,
    // Shortened so every vertical limit keeps the larger bottom gap at y=1.
    boundsHeight: Math.max(0, bounds.clientHeight - (defaultBottomInset - edgeInset)),
    paletteWidth: surface.offsetWidth,
    paletteHeight: surface.offsetHeight
  }
}

export function floatingBottomClearance(
  bottomInset: number,
  defaultBottomInset: number = FLOATING_BOTTOM_INSET_PX
): number {
  return Math.max(0, bottomInset - defaultBottomInset)
}

export function floatingBottomPx(
  layout: Pick<FloatingLayout, 'boundsHeight' | 'paletteHeight' | 'top'>,
  defaultBottomInset: number = FLOATING_BOTTOM_INSET_PX,
  edgeInset: number = FLOATING_EDGE_INSET_PX
): number {
  const rawBoundsHeight = layout.boundsHeight + (defaultBottomInset - edgeInset)
  return rawBoundsHeight - (layout.top + layout.paletteHeight)
}

export function sameFloatingSizes(a: FloatingSizes, b: FloatingSizes): boolean {
  return (
    a.boundsWidth === b.boundsWidth &&
    a.boundsHeight === b.boundsHeight &&
    a.paletteWidth === b.paletteWidth &&
    a.paletteHeight === b.paletteHeight
  )
}

/** The sizes a drag was measured against, where it started, and the saved position it started from. */
export type FloatingDragStart = {
  boundsWidth: number
  boundsHeight: number
  paletteWidth: number
  paletteHeight: number
  left: number
  top: number
  topMin: number
  bottomClearance?: number
  saved: FloatingPosition
}

/**
 * Where a drag comes to rest and what it saves. `released` is null for a cancelled drag; on each axis it holds the
 * pointer's unclamped end (null where the pointer didn't move), clamped here against the limits current at release.
 */
export function floatingDragRest(
  start: FloatingDragStart,
  released: { left: number | null; top: number | null } | null,
  topMin: number,
  bottomClearance: number = start.bottomClearance ?? 0,
  edgeInset: number = FLOATING_EDGE_INSET_PX
): { left: number; top: number; save: FloatingPosition | null; snapped: boolean } {
  const { boundsWidth, boundsHeight, paletteWidth, paletteHeight, saved } = start
  const effectiveHeight = boundsHeight - bottomClearance
  const canMoveX = boundsWidth - paletteWidth - edgeInset * 2 > 0
  const canMoveY = floatingCanMoveY(boundsHeight, paletteHeight, topMin, bottomClearance, edgeInset)
  const rawLeft = canMoveX ? (released?.left ?? null) : null
  const releasedLeft =
    rawLeft === null
      ? null
      : clampFloatingOffset(rawLeft, boundsWidth, paletteWidth, edgeInset, edgeInset)
  const releasedTop = canMoveY ? (released?.top ?? null) : null
  const rawX =
    releasedLeft === null
      ? saved.x
      : floatingRatioForOffset(releasedLeft, boundsWidth, paletteWidth, saved.x, edgeInset, edgeInset)
  const x = releasedLeft === null ? saved.x : snapFloatingRatio(rawX)
  const left =
    releasedLeft === null
      ? start.left
      : x === rawX
        ? releasedLeft
        : floatingOffsetForRatio(x, boundsWidth, paletteWidth, edgeInset, edgeInset)
  const startClearance = start.bottomClearance ?? 0
  const startMaxTop = floatingMaxTop(boundsHeight, paletteHeight, start.topMin, startClearance, edgeInset)
  const clearanceDroppedWhileClamped =
    startClearance > 0 && bottomClearance < startClearance && start.top >= startMaxTop - 0.5
  const top =
    releasedTop !== null
      ? clampFloatingOffset(releasedTop, effectiveHeight, paletteHeight, topMin, edgeInset)
      : topMin === start.topMin && !clearanceDroppedWhileClamped
        ? clampFloatingOffset(start.top, effectiveHeight, paletteHeight, topMin, edgeInset)
        : clampFloatingOffset(
            floatingOffsetForRatio(saved.y, boundsHeight, paletteHeight, topMin, edgeInset),
            effectiveHeight,
            paletteHeight,
            topMin,
            edgeInset
          )
  const y =
    releasedTop === null
      ? saved.y
      : floatingVerticalRatioForTop(
          top,
          boundsHeight,
          paletteHeight,
          saved.y,
          topMin,
          bottomClearance,
          edgeInset
        )
  const moved = releasedLeft !== null || releasedTop !== null
  return { left, top, save: moved ? { x, y } : null, snapped: x !== rawX }
}

/**
 * Where a grip key moves the surface: the moved axis steps from where it shows now, the other keeps its saved
 * value. `moves` is false for a key against the edge. Null for keys that don't move it that way.
 */
export function floatingKeyMove(
  key: string,
  large: boolean,
  shown: FloatingPosition,
  saved: FloatingPosition,
  canMoveX: boolean,
  canMoveY: boolean
): { next: FloatingPosition; axis: 'x' | 'y'; moves: boolean } | null {
  const step = large ? KEY_STEP_LARGE : KEY_STEP
  let next: FloatingPosition | null = null
  if (canMoveX && (key === 'ArrowLeft' || key === 'ArrowRight')) {
    next = { x: key === 'ArrowLeft' ? shown.x - step : shown.x + step, y: saved.y }
  } else if (canMoveY && (key === 'ArrowUp' || key === 'ArrowDown')) {
    next = { x: saved.x, y: key === 'ArrowUp' ? shown.y - step : shown.y + step }
  } else if (canMoveX && (key === 'Home' || key === 'End')) {
    next = { x: key === 'Home' ? 0 : 1, y: saved.y }
  }
  if (next === null) {
    return null
  }
  const axis = key === 'ArrowUp' || key === 'ArrowDown' ? 'y' : 'x'
  return { next, axis, moves: Math.min(1, Math.max(0, next[axis])) !== shown[axis] }
}
